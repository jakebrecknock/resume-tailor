// Resume Tailor API.
// - Accounts: sign-in with Google/GitHub, bearer sessions, export and delete.
// - Claude: streams answers for fixed tasks (prompts live in prompts.js), with per-user limits.
// - PDF: builds the .tex from resume JSON and compiles it.
// Nothing a visitor sends is logged. Resume and job text are never stored unless the user
// turns on "Save to my account", which keeps only their resume JSON and verified skills.
import { SYSTEM, TASKS } from "./prompts.js";
import { buildTex } from "../../docs/latex.js";
import { startLogin, finishLogin, exchangeCode, currentUser, logout, providers, isAdmin, emailLoginOn, emailStart, emailVerify } from "./auth.js";
import { count, clientEvent, adminApi } from "./admin.js";
import { servePublic, getSite, saveSite, refreshSnapshot, siteActive } from "./sites.js";

const MAX_BODY = 250_000;
const DAY = 24 * 3600 * 1000;
const int = (v, d) => (Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : d);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
    const cors = {
      "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0] || "null",
      "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin"
    };
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
    const path = url.pathname;

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    // Browser navigations for sign-in (no Origin header on these).
    if (path === "/auth/login" && request.method === "GET") return env.DB ? startLogin(env, url, allowed) : new Response("Accounts aren't set up yet.", { status: 503 });
    if (path === "/auth/callback" && request.method === "GET") return finishLogin(env, url);
    // Public personal sites (no Origin header; anyone can view).
    const sm = path.match(/^\/s\/([a-z0-9-]{1,60})\/?$/);
    if (sm && request.method === "GET") return env.DB ? servePublic(env, sm[1]) : new Response("Not found", { status: 404 });

    if (path === "/api/health") return json(200, {
      ok: true, claude: !!env.ANTHROPIC_API_KEY, accounts: !!env.DB,
      providers: Object.entries(providers(env)).map(([id, p]) => ({ id, label: p.label })), emailLogin: emailLoginOn(env),
      requireLogin: requireLogin(env), freeRuns: int(env.FREE_RUNS_PER_MONTH, 20)
    });
    if (!allowed.includes(origin)) return json(403, { error: "forbidden_origin" });

    const user = await currentUser(env, request);

    // Rate-limit the endpoints that cost money or do sign-in work; account reads are cheap.
    if (env.LIMITER && ["/api/claude", "/api/pdf", "/auth/exchange", "/api/event", "/auth/email/start", "/auth/email/verify"].includes(path)) {
      const key = (user ? "u:" + user.id : "ip:" + (request.headers.get("CF-Connecting-IP") || "local")) + ":" + path;
      const { success } = await env.LIMITER.limit({ key });
      if (!success) { await count(env, "error", "rate_limited"); return json(429, { error: "rate_limited" }); }
    }

    let body = {};
    if (["POST", "PUT", "PATCH"].includes(request.method)) {
      const raw = await request.text();
      if (raw.length > MAX_BODY) return json(413, { error: "too_large" });
      if (raw) { try { body = JSON.parse(raw); } catch { return json(400, { error: "bad_request" }); } }
    }

    // ----- anonymous error reports from the page and the admin API -----
    if (path === "/api/event" && request.method === "POST") { await clientEvent(env, body); return json(200, { ok: true }); }
    if (path.startsWith("/api/admin/")) return env.DB ? adminApi(env, user, path, request.method, body, url, json) : json(503, { error: "accounts_unavailable" });

    // ----- accounts -----
    if (path === "/auth/exchange" && request.method === "POST") {
      if (!env.DB) return json(503, { error: "accounts_unavailable" });
      const token = await exchangeCode(env, body.code);
      return token ? json(200, { token }) : json(400, { error: "bad_code" });
    }
    if (path === "/auth/email/start" && request.method === "POST") { const [st, b] = await emailStart(env, body); return json(st, b); }
    if (path === "/auth/email/verify" && request.method === "POST") { const [st, b] = await emailVerify(env, body); return json(st, b); }
    if (path.startsWith("/api/me") || path === "/auth/logout") {
      if (!user) return json(401, { error: "login_required" });
      if (path === "/auth/logout" && request.method === "POST") { await logout(env, user); return json(200, { ok: true }); }
      if (path === "/api/me" && request.method === "GET") return json(200, await describe(env, user));
      if (path === "/api/me" && request.method === "PATCH") {
        const on = body.cloudSave ? 1 : 0;
        await env.DB.prepare("UPDATE users SET cloud_save = ? WHERE id = ?").bind(on, user.id).run();
        // Without a saved record a live site can't be built, so turning this off also takes the site down.
        if (!on) { await env.DB.prepare("DELETE FROM user_data WHERE user_id = ?").bind(user.id).run(); await env.DB.prepare("DELETE FROM saved_resumes WHERE user_id = ?").bind(user.id).run(); await env.DB.prepare("UPDATE sites SET published = 0, frozen_html = '' WHERE user_id = ?").bind(user.id).run(); }
        return json(200, await describe(env, { ...user, cloud_save: on }));
      }
      if (path === "/api/me" && request.method === "DELETE") {
        for (const t of ["sites", "user_data", "saved_resumes", "usage", "sessions", "login_codes", "identities"]) await env.DB.prepare("DELETE FROM " + t + " WHERE user_id = ?").bind(user.id).run();
        await env.DB.prepare("DELETE FROM email_codes WHERE email = ?").bind((user.email || "").toLowerCase()).run();
        await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.id).run();
        return json(200, { ok: true });
      }
      if (path === "/api/me/data" && request.method === "GET") {
        const d = await env.DB.prepare("SELECT verified, resume, bank, facts, updated_at FROM user_data WHERE user_id = ?").bind(user.id).first();
        return json(200, d ? { verified: JSON.parse(d.verified), resume: JSON.parse(d.resume), bank: JSON.parse(d.bank), facts: JSON.parse(d.facts), updatedAt: d.updated_at } : { verified: [], resume: null, bank: [], facts: [], updatedAt: null });
      }
      if (path === "/api/me/data" && request.method === "PUT") {
        if (!user.cloud_save) return json(409, { error: "cloud_save_off" });
        const s = (v, n) => String(v ?? "").slice(0, n);
        const verified = JSON.stringify((Array.isArray(body.verified) ? body.verified.slice(0, 300) : []).map(v => ({ skill: s(v && v.skill, 80), where: s(v && v.where, 300) })));
        const resume = JSON.stringify(body.resume && typeof body.resume === "object" ? cleanResume(body.resume) : null);
        const bank = JSON.stringify((Array.isArray(body.bank) ? body.bank.slice(0, 40) : []).map(cleanEntry));
        const facts = JSON.stringify((Array.isArray(body.facts) ? body.facts.slice(0, 200) : []).map(f => ({ about: s(f && f.about, 200), fact: s(f && f.fact, 600) })));
        if (verified.length + resume.length + bank.length + facts.length > 200_000) return json(413, { error: "too_large" });
        const now = Date.now();
        await env.DB.prepare("INSERT INTO user_data (user_id, verified, resume, bank, facts, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET verified = excluded.verified, resume = excluded.resume, bank = excluded.bank, facts = excluded.facts, updated_at = excluded.updated_at")
          .bind(user.id, verified, resume, bank, facts, now).run();
        await refreshSnapshot(env, user);
        return json(200, { ok: true, updatedAt: now });
      }
      // ----- resumes the person has made (job postings are never stored) -----
      if (path === "/api/me/resumes" && request.method === "GET") {
        const r = await env.DB.prepare("SELECT data FROM saved_resumes WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?").bind(user.id, MAX_SAVED).all();
        return json(200, { items: (r.results || []).map(x => { try { return JSON.parse(x.data); } catch { return null; } }).filter(Boolean) });
      }
      const rm = path.match(/^\/api\/me\/resumes\/([A-Za-z0-9_-]{6,40})$/);
      if (rm && request.method === "PUT") {
        if (!user.cloud_save) return json(409, { error: "cloud_save_off" });
        const item = cleanSaved(body.item, rm[1]);
        if (!item) return json(400, { error: "bad_request" });
        const data = JSON.stringify(item);
        if (data.length > 120_000) return json(413, { error: "too_large" });
        const now = Date.now();
        await env.DB.prepare("INSERT INTO saved_resumes (user_id, id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at")
          .bind(user.id, rm[1], data, item.at || now, now).run();
        // Keep the newest ones only.
        await env.DB.prepare("DELETE FROM saved_resumes WHERE user_id = ? AND id NOT IN (SELECT id FROM saved_resumes WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?)").bind(user.id, user.id, MAX_SAVED).run();
        return json(200, { ok: true });
      }
      if (rm && request.method === "DELETE") {
        await env.DB.prepare("DELETE FROM saved_resumes WHERE user_id = ? AND id = ?").bind(user.id, rm[1]).run();
        return json(200, { ok: true });
      }
      if (path === "/api/me/site" && request.method === "GET") return json(200, await getSite(env, user, url.origin));
      if (path === "/api/me/site" && request.method === "PUT") { const r = await saveSite(env, user, body, url.origin); return json(r.status || 200, r); }
      if (path === "/api/me/export" && request.method === "GET") {
        const d = await env.DB.prepare("SELECT verified, resume, bank, facts, updated_at FROM user_data WHERE user_id = ?").bind(user.id).first();
        const u = await env.DB.prepare("SELECT task, created_at FROM usage WHERE user_id = ? ORDER BY created_at").bind(user.id).all();
        const site = await getSite(env, user, url.origin);
        const saved = await env.DB.prepare("SELECT data FROM saved_resumes WHERE user_id = ? ORDER BY updated_at DESC").bind(user.id).all();
        return json(200, {
          exportedAt: new Date().toISOString(),
          account: { provider: user.provider, email: user.email, name: user.name, plan: user.plan, rememberProfile: !!user.cloud_save, siteSubscriptionUntil: site.until, createdAt: new Date(user.created_at).toISOString() },
          website: site.site,
          profile: d ? { verified: JSON.parse(d.verified), resume: JSON.parse(d.resume), experienceBank: JSON.parse(d.bank), confirmedDetails: JSON.parse(d.facts), updatedAt: new Date(d.updated_at).toISOString() } : null,
          savedResumes: (saved.results || []).map(x => JSON.parse(x.data)),
          usage: (u.results || []).map(r => ({ task: r.task, at: new Date(r.created_at).toISOString() }))
        });
      }
      return json(404, { error: "not_found" });
    }

    // ----- Claude and PDF -----
    if (requireLogin(env) && !user) return json(401, { error: "login_required" });
    if (path === "/api/claude" && request.method === "POST") return claude(body, env, user, cors, json);
    if (path === "/api/pdf" && request.method === "POST") return pdf(body, env, cors, json);
    return json(404, { error: "not_found" });
  },

  // Daily cleanup of expired sign-in data and old usage rows.
  async scheduled(event, env) {
    if (!env.DB) return;
    const now = Date.now();
    await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now).run();
    await env.DB.prepare("DELETE FROM oauth_states WHERE created_at < ?").bind(now - 3600 * 1000).run();
    await env.DB.prepare("DELETE FROM login_codes WHERE expires_at < ?").bind(now).run();
    await env.DB.prepare("DELETE FROM email_codes WHERE window_start < ? AND expires_at < ?").bind(now - 3600 * 1000, now).run();
    await env.DB.prepare("DELETE FROM usage WHERE created_at < ?").bind(now - 400 * DAY).run();
    await env.DB.prepare("DELETE FROM events WHERE day < ?").bind(new Date(now - 400 * DAY).toISOString().slice(0, 10)).run();
  }
};

const requireLogin = env => !!env.DB && env.REQUIRE_LOGIN !== "false";
const countedTasks = env => (env.COUNTED_TASKS || "tailor").split(",").map(s => s.trim());
const monthStart = () => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };
const nextMonth = () => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };

async function usageOf(env, user) {
  const tasks = countedTasks(env);
  const q = "SELECT COUNT(*) AS n FROM usage WHERE user_id = ? AND created_at >= ? AND task IN (" + tasks.map(() => "?").join(",") + ")";
  const runs = (await env.DB.prepare(q).bind(user.id, monthStart(), ...tasks).first()).n;
  const today = (await env.DB.prepare("SELECT COUNT(*) AS n FROM usage WHERE user_id = ? AND created_at >= ?").bind(user.id, Date.now() - DAY).first()).n;
  return { runs, today };
}

async function describe(env, user) {
  const { runs } = await usageOf(env, user);
  const ids = await env.DB.prepare("SELECT provider FROM identities WHERE user_id = ? ORDER BY created_at").bind(user.id).all();
  const methods = [...new Set((ids.results || []).map(r => r.provider))];
  return {
    user: { email: user.email, name: user.name, provider: user.provider, methods: methods.length ? methods : [user.provider], plan: user.plan, cloudSave: !!user.cloud_save, siteActive: siteActive(user), admin: isAdmin(env, user.email) },
    sitePrice: env.SITE_PRICE || "$5 a year",
    usage: { used: runs, limit: user.plan === "unlimited" ? null : int(env.FREE_RUNS_PER_MONTH, 20), resetsAt: new Date(nextMonth()).toISOString() }
  };
}

async function claude(body, env, user, cors, json) {
  const task = TASKS[body && body.task];
  if (!task) return json(400, { error: "bad_task" });
  let prompt;
  try { prompt = task.build(body.data || {}); } catch (e) { return json(400, { error: "bad_request", message: String(e.message || e) }); }
  if (!env.ANTHROPIC_API_KEY) return json(503, { error: "not_configured" });

  let usageId = null;
  if (user && env.DB) {
    const { runs, today } = await usageOf(env, user);
    if (today >= int(env.DAILY_CALL_LIMIT, 60)) { await count(env, "error", "daily_limit"); return json(429, { error: "daily_limit" }); }
    if (user.plan !== "unlimited" && countedTasks(env).includes(body.task) && runs >= int(env.FREE_RUNS_PER_MONTH, 20)) {
      await count(env, "error", "quota_exceeded");
      return json(429, { error: "quota_exceeded", resetsAt: new Date(nextMonth()).toISOString() });
    }
    const r = await env.DB.prepare("INSERT INTO usage (user_id, task, created_at) VALUES (?, ?, ?)").bind(user.id, body.task, Date.now()).run();
    usageId = r.meta && r.meta.last_row_id;
  }
  const refund = () => usageId && env.DB.prepare("DELETE FROM usage WHERE id = ?").bind(usageId).run();

  let upstream;
  try {
    upstream = await fetch((env.ANTHROPIC_BASE_URL || "https://api.anthropic.com") + "/v1/messages", {
      method: "POST",
      headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: env.MODEL || "claude-sonnet-5-5", max_tokens: task.maxTokens, ...(task.effort ? { output_config: { effort: task.effort } } : {}), stream: true, system: SYSTEM, messages: [{ role: "user", content: prompt }] })
    });
  } catch { await refund(); await count(env, "error", "claude_unreachable"); return json(502, { error: "upstream_error" }); }
  if (!upstream.ok || !upstream.body) {
    await refund();
    const code = upstream.status === 401 || upstream.status === 403 ? "bad_key" : upstream.status === 429 || upstream.status === 529 ? "busy" : "upstream_error";
    await count(env, "error", "claude_" + code);
    return json(502, { error: code, status: upstream.status });
  }
  await count(env, "use", body.task);
  return new Response(upstream.body, { status: 200, headers: { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-store" } });
}

const cleanEntry = e => {
  const s = (v, n) => String(v ?? "").slice(0, n);
  return { kind: s(e && e.kind, 20), heading: s(e && e.heading, 160), subheading: s(e && e.subheading, 200), tools: s(e && e.tools, 200), date: s(e && e.date, 60), location: s(e && e.location, 80), bullets: (Array.isArray(e && e.bullets) ? e.bullets.slice(0, 12) : []).map(b => s(b, 600)) };
};

// A saved tailored resume: the resume itself plus the small summaries needed to show it again.
const MAX_SAVED = 30;
function cleanSaved(x, id) {
  if (!x || typeof x !== "object") return null;
  const s = (v, n) => String(v ?? "").slice(0, n);
  const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  const resume = cleanResume(x.resume);
  if (!resume) return null;
  const list = v => arr(v, 40).map(i => (typeof i === "string" ? s(i, 300) : i && typeof i === "object" ? Object.fromEntries(Object.entries(i).slice(0, 6).map(([k, val]) => [s(k, 30), typeof val === "number" || typeof val === "boolean" || val === null ? val : s(val, 600)])) : null)).filter(i => i !== null);
  const g = x.gap && typeof x.gap === "object" ? x.gap : {};
  return {
    id, at: Number.isFinite(+x.at) ? +x.at : Date.now(), role: s(x.role, 160), company: s(x.company, 160), resume,
    changes: list(x.changes), cut: list(x.cut), warnings: list(x.warnings), findings: list(x.findings), yes: list(x.yes), suggestions: list(x.suggestions), added: list(x.added),
    gap: { role: s(g.role, 160), company: s(g.company, 160), required: list(g.required), preferred: list(g.preferred), tools: list(g.tools), keywords: list(g.keywords), matched: list(g.matched), possibly_true: list(g.possibly_true), not_true: list(g.not_true), strengthen: list(g.strengthen) },
    answers: x.answers && typeof x.answers === "object" ? Object.fromEntries(Object.entries(x.answers).slice(0, 40).map(([k, v]) => [s(k, 160), { yes: v && v.yes === true ? true : v && v.yes === false ? false : null, ev: s(v && v.ev, 300) }])) : {}
  };
}

function cleanResume(r) {
  const s = (v, n) => String(v ?? "").slice(0, n);
  const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  if (!r || typeof r !== "object") return null;
  return {
    name: s(r.name, 120),
    contact: arr(r.contact, 8).map(c => ({ kind: s(c && c.kind, 20), text: s(c && c.text, 120), url: s(c && c.url, 300) })),
    sections: arr(r.sections, 12).map(x => ({
      kind: s(x && x.kind, 20), title: s(x && x.title, 80),
      rows: arr(x && x.rows, 10).map(w => ({ label: s(w && w.label, 80), items: arr(w && w.items, 60).map(i => s(i, 80)) })),
      entries: arr(x && x.entries, 20).map(e => ({ heading: s(e && e.heading, 160), subheading: s(e && e.subheading, 200), tools: s(e && e.tools, 200), date: s(e && e.date, 60), location: s(e && e.location, 80), bullets: arr(e && e.bullets, 12).map(b => s(b, 600)) }))
    }))
  };
}

async function pdf(body, env, cors, json) {
  const r = cleanResume(body && body.resume);
  if (!r) return json(400, { error: "bad_request" });
  // The .tex is built here from resume JSON, so this endpoint can't compile arbitrary LaTeX.
  const tex = buildTex(r);
  const form = new FormData();
  form.append("filename[]", "document.tex");
  form.append("filecontents[]", tex);
  form.append("engine", "pdflatex");
  form.append("return", "pdf");
  let res;
  try { res = await fetch(env.COMPILE_URL || "https://texlive.net/cgi-bin/latexcgi", { method: "POST", body: form }); }
  catch { await count(env, "error", "compile_unavailable"); return json(502, { error: "compile_unavailable" }); }
  const type = res.headers.get("Content-Type") || "";
  if (res.ok && type.includes("pdf")) { await count(env, "use", "pdf"); return new Response(res.body, { status: 200, headers: { ...cors, "Content-Type": "application/pdf", "Cache-Control": "no-store" } }); }
  await count(env, "error", "compile_failed");
  const log = (await res.text()).slice(-3000);
  return json(422, { error: "compile_failed", log });
}
