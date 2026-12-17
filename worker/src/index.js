// Resume Tailor API.
// - Accounts: sign-in by email code or with Google/GitHub, bearer sessions, export and delete.
// - Record and saved resumes: kept on the account while "Remember my profile" is on.
// - Claude: streams answers for fixed tasks (prompts live in prompts.js), with per-user limits.
// - PDF: builds the .tex from resume JSON and compiles it.
// Nothing a visitor sends is logged, and job postings are never stored.
import { cleanName } from "./names.js";
import { SYSTEM, TASKS } from "./prompts.js";
import { buildTex, TEMPLATES, buildLetterTex, FIT_LEVELS, countPages } from "../../docs/latex.js";
import { startLogin, finishLogin, exchangeCode, anonymousStart, currentUser, logout, providers, isAdmin, emailLoginOn, emailStart, emailVerify, deleteAccount } from "./auth.js";
import { clientEvent, adminApi } from "./admin.js";
import { botCheck, turnstileOn, report, alert, dailyCheck, count, countToday, DAY, monthStart, countedTasks } from "./ops.js";
import { capContact } from "../../docs/contact.js";
import { DETAILS, MIN_AGE, ageOn } from "../../docs/eligibility.js";

const MAX_BODY = 250_000;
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
      "Access-Control-Expose-Headers": "X-Pages, X-Fit",
      "Vary": "Origin"
    };
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
    const path = url.pathname;

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    // Browser navigations for sign-in (no Origin header on these). Each start writes a row, so it is rate-limited per IP.
    if (path === "/auth/login" && request.method === "GET") {
      if (!env.DB) return new Response("Accounts aren't set up yet.", { status: 503 });
      if (env.LIMITER && !(await env.LIMITER.limit({ key: "ip:" + (request.headers.get("CF-Connecting-IP") || "local") + ":/auth/login" })).success) {
        await count(env, "error", "rate_limited");
        return new Response("Too many sign-in attempts. Wait a minute and try again.", { status: 429 });
      }
      return startLogin(env, url, allowed);
    }
    if (path === "/auth/callback" && request.method === "GET") return finishLogin(env, url);

    if (path === "/api/health") return json(200, {
      ok: true, claude: !!env.ANTHROPIC_API_KEY, accounts: !!env.DB,
      providers: Object.entries(providers(env)).map(([id, p]) => ({ id, label: p.label })), emailLogin: emailLoginOn(env),
      requireLogin: requireLogin(env), freeRuns: int(env.FREE_RUNS_PER_MONTH, 20),
      turnstileSiteKey: turnstileOn(env) ? env.TURNSTILE_SITE_KEY : ""
    });
    if (!allowed.includes(origin)) return json(403, { error: "forbidden_origin" });

    const user = await currentUser(env, request);

    // Rate-limit the endpoints that cost money or do sign-in work; account reads are cheap.
    const limiter = path === "/api/pdf" ? env.PDF_LIMITER || env.LIMITER : env.LIMITER;
    if (limiter && ["/api/claude", "/api/pdf", "/auth/exchange", "/api/event", "/auth/email/start", "/auth/email/verify", "/api/report", "/auth/anonymous"].includes(path)) {
      const key = (user ? "u:" + user.id : "ip:" + (request.headers.get("CF-Connecting-IP") || "local")) + ":" + path;
      const { success } = await limiter.limit({ key });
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
    const ip = request.headers.get("CF-Connecting-IP") || "";
    if (path === "/auth/email/start" && request.method === "POST") {
      if (!(await botCheck(env, body.turnstile, ip))) return json(403, { error: "bot_check" });
      const [st, b] = await emailStart(env, body); return json(st, b);
    }
    if (path === "/auth/anonymous" && request.method === "POST") {
      if (!env.DB) return json(503, { error: "accounts_unavailable" });
      if (!(await botCheck(env, body.turnstile, ip))) return json(403, { error: "bot_check" });
      return json(200, { token: await anonymousStart(env) });
    }
    if (path === "/api/report" && request.method === "POST") { const [st, b] = await report(env, body, user, ip); return json(st, b); }
    if (path === "/auth/email/verify" && request.method === "POST") { const [st, b] = await emailVerify(env, body); return json(st, b); }
    if (path.startsWith("/api/me") || path === "/auth/logout") {
      if (!user) return json(401, { error: "login_required" });
      if (path === "/auth/logout" && request.method === "POST") { await logout(env, user); return json(200, { ok: true }); }
      if (path === "/api/me" && request.method === "GET") return json(200, await describe(env, user));
      if (path === "/api/me" && request.method === "PATCH" && body.name !== undefined) {
        const nm = cleanName(body.name);
        if (!nm.ok) return json(400, { error: nm.error });
        await env.DB.prepare("UPDATE users SET name = ? WHERE id = ?").bind(nm.name, user.id).run();
        return json(200, await describe(env, { ...user, name: nm.name }));
      }
      if (path === "/api/me" && request.method === "PATCH") {
        const on = body.cloudSave ? 1 : 0;
        await env.DB.prepare("UPDATE users SET cloud_save = ? WHERE id = ?").bind(on, user.id).run();
        if (!on) await clearData(env, user);
        return json(200, await describe(env, { ...user, cloud_save: on }));
      }
      if (path === "/api/me" && request.method === "DELETE") {
        await deleteAccount(env, user);
        return json(200, { ok: true });
      }
      // "Clear my saved data": the record and every saved resume go; the account stays.
      if (path === "/api/me/data" && request.method === "DELETE") {
        await clearData(env, user);
        return json(200, { ok: true });
      }
      if (path === "/api/me/data" && request.method === "GET") {
        const d = await env.DB.prepare("SELECT verified, resume, bank, facts, elig, updated_at FROM user_data WHERE user_id = ?").bind(user.id).first();
        return json(200, d ? { verified: JSON.parse(d.verified), resume: JSON.parse(d.resume), bank: JSON.parse(d.bank), facts: JSON.parse(d.facts), elig: JSON.parse(d.elig || "{}"), updatedAt: d.updated_at } : { verified: [], resume: null, bank: [], facts: [], elig: {}, updatedAt: null });
      }
      if (path === "/api/me/data" && request.method === "PUT") {
        if (!user.cloud_save) return json(409, { error: "cloud_save_off" });
        const s = (v, n) => String(v ?? "").slice(0, n);
        const verified = JSON.stringify((Array.isArray(body.verified) ? body.verified.slice(0, 300) : []).map(v => ({ skill: s(v && v.skill, 80), where: s(v && v.where, 300) })));
        const resume = JSON.stringify(body.resume && typeof body.resume === "object" ? cleanResume(body.resume) : null);
        const bank = JSON.stringify((Array.isArray(body.bank) ? body.bank.slice(0, 40) : []).map(cleanEntry));
        const facts = JSON.stringify((Array.isArray(body.facts) ? body.facts.slice(0, 200) : []).map(f => ({ about: s(f && f.about, 200), fact: s(f && f.fact, 600) })));
        // A page from before application details existed sends none: keep the saved ones (null keeps the column).
        const elig = body.elig === undefined ? null : JSON.stringify(cleanElig(body.elig));
        if (verified.length + resume.length + bank.length + facts.length > 200_000) return json(413, { error: "too_large" });
        // A page that hasn't seen the newest saved copy (another device saved since) must load it first,
        // so an old open tab can't overwrite newer work. "base" is the updatedAt the page last saw.
        const cur = await env.DB.prepare("SELECT updated_at FROM user_data WHERE user_id = ?").bind(user.id).first();
        if (cur && body.base !== undefined && Number(body.base) !== cur.updated_at) return json(409, { error: "stale", updatedAt: cur.updated_at });
        const now = Date.now();
        await env.DB.prepare("INSERT INTO user_data (user_id, verified, resume, bank, facts, elig, updated_at) VALUES (?, ?, ?, ?, ?, COALESCE(?, '{}'), ?) ON CONFLICT(user_id) DO UPDATE SET verified = excluded.verified, resume = excluded.resume, bank = excluded.bank, facts = excluded.facts, elig = CASE WHEN ? IS NULL THEN user_data.elig ELSE excluded.elig END, updated_at = excluded.updated_at")
          .bind(user.id, verified, resume, bank, facts, elig, now, elig).run();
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
      if (path === "/api/me/export" && request.method === "GET") {
        const d = await env.DB.prepare("SELECT verified, resume, bank, facts, elig, updated_at FROM user_data WHERE user_id = ?").bind(user.id).first();
        const u = await env.DB.prepare("SELECT task, created_at FROM usage WHERE user_id = ? ORDER BY created_at").bind(user.id).all();
        const saved = await env.DB.prepare("SELECT data FROM saved_resumes WHERE user_id = ? ORDER BY updated_at DESC").bind(user.id).all();
        const reps = await env.DB.prepare("SELECT created_at, message, details, reply_to, status FROM reports WHERE user_id = ? ORDER BY created_at").bind(user.id).all();
        return json(200, {
          exportedAt: new Date().toISOString(),
          account: { provider: user.provider, email: user.email, name: user.name, plan: user.plan, rememberProfile: !!user.cloud_save, createdAt: new Date(user.created_at).toISOString() },
          profile: d ? { verified: JSON.parse(d.verified), resume: JSON.parse(d.resume), experienceBank: JSON.parse(d.bank), confirmedDetails: JSON.parse(d.facts), applicationDetails: JSON.parse(d.elig || "{}"), updatedAt: new Date(d.updated_at).toISOString() } : null,
          savedResumes: (saved.results || []).map(x => JSON.parse(x.data)),
          problemReports: (reps.results || []).map(r => ({ at: new Date(r.created_at).toISOString(), message: r.message, details: r.details, replyTo: r.reply_to, status: r.status })),
          usage: (u.results || []).map(r => ({ task: r.task, at: new Date(r.created_at).toISOString() }))
        });
      }
      return json(404, { error: "not_found" });
    }

    // ----- Claude and PDF -----
    if (requireLogin(env) && !user) return json(401, { error: "login_required" });
    if (path === "/api/claude" && request.method === "POST" && user && !user.name) return json(403, { error: "name_required" });
    if (path === "/api/claude" && request.method === "POST") return claude(body, env, user, cors, json);
    if (path === "/api/pdf" && request.method === "POST") return pdf(body, env, cors, json);
    return json(404, { error: "not_found" });
  },

  // Daily cleanup of expired sign-in data and old usage rows.
  async scheduled(event, env) {
    if (!env.DB) return;
    const now = Date.now();
    await dailyCheck(env, now).catch(() => {});
    await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now).run();
    await env.DB.prepare("DELETE FROM oauth_states WHERE created_at < ?").bind(now - 3600 * 1000).run();
    await env.DB.prepare("DELETE FROM login_codes WHERE expires_at < ?").bind(now).run();
    await env.DB.prepare("DELETE FROM email_codes WHERE window_start < ? AND expires_at < ?").bind(now - 3600 * 1000, now).run();
    await env.DB.prepare("DELETE FROM usage WHERE created_at < ?").bind(now - 400 * DAY).run();
    await env.DB.prepare("DELETE FROM events WHERE day < ?").bind(new Date(now - 400 * DAY).toISOString().slice(0, 10)).run();
  }
};

// Application details: a real birthday of someone old enough for an account (the Terms' minimum)
// and the page's known yes/no answers set to true. Anything else is dropped.
export function cleanElig(e) {
  const o = {};
  if (!e || typeof e !== "object") return o;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e.birth || ""), real = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDate() === +m[3];
  if (real && ageOn(e.birth) >= MIN_AGE) o.birth = e.birth;
  for (const { key } of DETAILS) if (e[key] === true) o[key] = true;
  return o;
}
// The record and every saved resume go; the account stays. One transaction.
const clearData = (env, user) => env.DB.batch(["user_data", "saved_resumes"].map(t => env.DB.prepare("DELETE FROM " + t + " WHERE user_id = ?").bind(user.id)));

const requireLogin = env => !!env.DB && env.REQUIRE_LOGIN !== "false";
const nextMonth = () => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };

// upTo: count only rows up to this one, so calls made at once are ranked by the order they were recorded.
async function usageOf(env, user, upTo = Number.MAX_SAFE_INTEGER) {
  const tasks = countedTasks(env);
  const q = "SELECT COUNT(*) AS n FROM usage WHERE user_id = ? AND id <= ? AND created_at >= ? AND task IN (" + tasks.map(() => "?").join(",") + ")";
  const runs = (await env.DB.prepare(q).bind(user.id, upTo, monthStart(), ...tasks).first()).n;
  const today = (await env.DB.prepare("SELECT COUNT(*) AS n FROM usage WHERE user_id = ? AND id <= ? AND created_at >= ?").bind(user.id, upTo, Date.now() - DAY).first()).n;
  return { runs, today };
}

async function describe(env, user) {
  const { runs } = await usageOf(env, user);
  const ids = await env.DB.prepare("SELECT provider FROM identities WHERE user_id = ? ORDER BY created_at").bind(user.id).all();
  const methods = [...new Set((ids.results || []).map(r => r.provider))];
  return {
    user: { email: user.email, name: user.name, provider: user.provider, methods: methods.length ? methods : [user.provider], plan: user.plan, cloudSave: !!user.cloud_save, admin: isAdmin(env, user.email) },
    usage: { used: runs, limit: user.plan === "unlimited" ? null : int(env.FREE_RUNS_PER_MONTH, 20), resetsAt: new Date(nextMonth()).toISOString() }
  };
}

async function claude(body, env, user, cors, json) {
  const task = TASKS[body && body.task];
  if (!task) return json(400, { error: "bad_task" });
  let prompt;
  try { prompt = task.build(body.data || {}); } catch (e) { return json(400, { error: "bad_request", message: String(e.message || e) }); }
  if (!env.ANTHROPIC_API_KEY) return json(503, { error: "not_configured" });

  // The call is recorded first and the limits checked after, counting it and the calls recorded before it:
  // calls sent all at once can't each see room under the limit. A refused or failed call takes its row back out.
  let usageId = null;
  const refund = () => usageId && env.DB.prepare("DELETE FROM usage WHERE id = ?").bind(usageId).run();
  if (user && env.DB) {
    const r = await env.DB.prepare("INSERT INTO usage (user_id, task, created_at) VALUES (?, ?, ?)").bind(user.id, body.task, Date.now()).run();
    usageId = r.meta && r.meta.last_row_id;
    const { runs, today } = await usageOf(env, user, usageId);
    if (today > int(env.DAILY_CALL_LIMIT, 60)) { await refund(); await count(env, "error", "daily_limit"); return json(429, { error: "daily_limit" }); }
    if (user.plan !== "unlimited" && countedTasks(env).includes(body.task) && runs > int(env.FREE_RUNS_PER_MONTH, 20)) {
      await refund(); await count(env, "error", "quota_exceeded");
      return json(429, { error: "quota_exceeded", resetsAt: new Date(nextMonth()).toISOString() });
    }
  }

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
    const detail = await upstream.text().catch(() => "");
    // Out of credit or a rejected key: the developer gets an email; the visitor only hears "try again later".
    const outOfCredit = upstream.status === 400 && /credit balance/i.test(detail), badKey = upstream.status === 401 || upstream.status === 403;
    const code = outOfCredit ? "out_of_credit" : badKey ? "bad_key" : upstream.status === 429 || upstream.status === 529 ? "busy" : "upstream_error";
    await count(env, "error", "claude_" + code);
    if (outOfCredit) await alert(env, "claude_credit", "Claude credit ran out", "Claude answered that the account's credit balance is too low, so the site can't tailor resumes until credit is added in the Anthropic Console (auto-reload is off).");
    if (badKey) await alert(env, "claude_key", "Claude rejected the API key", "Claude answered " + upstream.status + " to the site's API key. Check ANTHROPIC_API_KEY in the Worker's secrets.");
    return json(502, { error: outOfCredit || badKey ? "unavailable" : code });
  }
  await count(env, "use", body.task);
  const out = usageId ? upstream.body.pipeThrough(meter(env, usageId)) : upstream.body;
  return new Response(out, { status: 200, headers: { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-store" } });
}

// Dollars per million tokens; thinking bills as output. Defaults are Claude Sonnet 5.5's list prices.
export const callCost = (env, u) => Math.round(((u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25) * (+env.PRICE_IN || 2) + (u.cache_read_input_tokens || 0) * (+env.PRICE_CACHE_READ || 0.1) + (u.output_tokens || 0) * (+env.PRICE_OUT || 10));
// Passes the stream through untouched, reading the usage in message_start and message_delta, and records it at the end.
// An answer that never reached message_stop (Claude failed partway) is taken back out, so it doesn't use up a run.
// shortcut: a stream the visitor stops is not recorded (no flush); upgrade with a cancel handler if stops become common.
function meter(env, usageId) {
  const dec = new TextDecoder(), u = {};
  let buf = "", done = false;
  const take = line => {
    if (line.startsWith("data:") && line.includes('"message_stop"')) done = true;
    if (!line.startsWith("data:") || !line.includes('"usage"')) return;
    try { const ev = JSON.parse(line.slice(5)); Object.assign(u, (ev.message && ev.message.usage) || ev.usage || {}); } catch {}
  };
  return new TransformStream({
    transform(chunk, ctl) { ctl.enqueue(chunk); buf += dec.decode(chunk, { stream: true }); let nl; while ((nl = buf.indexOf("\n")) >= 0) { take(buf.slice(0, nl).trim()); buf = buf.slice(nl + 1); } },
    async flush() { take(buf.trim()); try { if (!done) { await env.DB.prepare("DELETE FROM usage WHERE id = ?").bind(usageId).run(); return; } await env.DB.prepare("UPDATE usage SET in_tokens = ?, out_tokens = ?, cost_micro = ? WHERE id = ?").bind((u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), u.output_tokens || 0, callCost(env, u), usageId).run(); } catch {} }
  });
}

const cleanEntry = e => {
  const s = (v, n) => String(v ?? "").slice(0, n);
  return { kind: s(e && e.kind, 20), heading: s(e && e.heading, 160), subheading: s(e && e.subheading, 200), tools: s(e && e.tools, 200), date: s(e && e.date, 60), location: s(e && e.location, 80), bullets: (Array.isArray(e && e.bullets) ? e.bullets.slice(0, 12) : []).map(b => s(b, 600)) };
};

// Where an application stands, for the tracker on Home.
const STATUSES = ["saved", "applied", "interviewing", "offer", "rejected", "withdrawn"];
const cleanLetter = l => ({ greeting: String(l.greeting || "").slice(0, 160), paragraphs: (Array.isArray(l.paragraphs) ? l.paragraphs.slice(0, 8) : []).map(p => String(p || "").slice(0, 2000)), closing: String(l.closing || "").slice(0, 60), to: String(l.to || "").slice(0, 120) });

// A saved tailored resume: the resume itself plus the small summaries needed to show it again.
const MAX_SAVED = 200;
function cleanSaved(x, id) {
  if (!x || typeof x !== "object") return null;
  const s = (v, n) => String(v ?? "").slice(0, n);
  const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  const resume = cleanResume(x.resume);
  if (!resume) return null;
  const list = v => arr(v, 40).map(i => (typeof i === "string" ? s(i, 300) : i && typeof i === "object" ? Object.fromEntries(Object.entries(i).slice(0, 6).map(([k, val]) => [s(k, 30), typeof val === "number" || typeof val === "boolean" || val === null ? val : s(val, 600)])) : null)).filter(i => i !== null);
  const g = x.gap && typeof x.gap === "object" ? x.gap : {};
  return {
    id, at: Number.isFinite(+x.at) ? +x.at : Date.now(), updated: Number.isFinite(+x.updated) ? +x.updated : undefined,
    role: s(x.role, 160), company: s(x.company, 160), title: s(x.title, 120), jobLine: s(x.jobLine, 120), resume,
    status: STATUSES.includes(x.status) ? x.status : "saved", statusAt: Number.isFinite(+x.statusAt) ? +x.statusAt : undefined, appliedOn: s(x.appliedOn, 10), note: s(x.note, 500),
    match: x.match && typeof x.match === "object" ? Object.fromEntries(["required", "preferred"].map(k => [k, { met: Math.max(0, Math.min(99, +(x.match[k] && x.match[k].met) || 0)), of: Math.max(0, Math.min(99, +(x.match[k] && x.match[k].of) || 0)) }])) : null,
    template: TEMPLATES.some(t => t.id === x.template) ? x.template : "jake", cover: x.cover && typeof x.cover === "object" ? cleanLetter(x.cover) : null,
    notes: list(x.notes), changes: list(x.changes), cut: list(x.cut), warnings: list(x.warnings), findings: list(x.findings), yes: list(x.yes), suggestions: list(x.suggestions), added: list(x.added),
    gap: { general: g.general === true, eligibility: list(g.eligibility), role: s(g.role, 160), company: s(g.company, 160), required: list(g.required), preferred: list(g.preferred), tools: list(g.tools), keywords: list(g.keywords), matched: list(g.matched), possibly_true: list(g.possibly_true), not_true: list(g.not_true), strengthen: list(g.strengthen) },
    answers: x.answers && typeof x.answers === "object" ? Object.fromEntries(Object.entries(x.answers).slice(0, 40).map(([k, v]) => [s(k, 160), { yes: v && v.yes === true ? true : v && v.yes === false ? false : null, ev: s(v && v.ev, 300) }])) : {}
  };
}

function cleanResume(r) {
  const s = (v, n) => String(v ?? "").slice(0, n);
  const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  if (!r || typeof r !== "object") return null;
  return {
    name: s(r.name, 120),
    contact: capContact(arr(r.contact, 20).map(c => ({ kind: s(c && c.kind, 20), text: s(c && c.text, 120), url: s(c && c.url, 300) }))),
    sections: arr(r.sections, 12).map(x => ({
      kind: s(x && x.kind, 20), title: s(x && x.title, 80),
      rows: arr(x && x.rows, 10).map(w => ({ label: s(w && w.label, 80), items: arr(w && w.items, 60).map(i => s(i, 80)) })),
      entries: arr(x && x.entries, 20).map(e => { const { kind, ...rest } = cleanEntry(e); return rest; })
    }))
  };
}

async function compileTex(env, tex) {
  const form = new FormData();
  form.append("filename[]", "document.tex");
  form.append("filecontents[]", tex);
  form.append("engine", "pdflatex");
  form.append("return", "pdf");
  const res = await fetch(env.COMPILE_URL || "https://texlive.net/cgi-bin/latexcgi", { method: "POST", body: form });
  const type = res.headers.get("Content-Type") || "";
  if (res.ok && type.includes("pdf")) return { pdf: new Uint8Array(await res.arrayBuffer()) };
  return { log: (await res.text()).slice(-3000) };
}
// Builds the .tex here from resume JSON (and letter text), so this endpoint can't compile arbitrary LaTeX.
// Every layout is fitted to one page: compile, count pages, tighten a step (see FIT_LEVELS in latex.js) and
// try again. If even the tightest step runs over, say so rather than hand back a page that runs off.
async function pdf(body, env, cors, json) {
  const r = cleanResume(body && body.resume);
  if (!r) return json(400, { error: "bad_request" });
  const template = TEMPLATES.some(t => t.id === body.template) ? body.template : "jake";
  const letter = body.letter && typeof body.letter === "object" ? cleanLetter(body.letter) : null;
  const date = String(body.date || "").slice(0, 40);
  // texlive.net is a free community service: keep the whole site's compiles under a daily total.
  if ((await countToday(env, "use", "compile")) >= int(env.COMPILE_DAILY_LIMIT, 3000)) { await count(env, "error", "compile_daily_limit"); return json(503, { error: "compile_unavailable" }); }
  let last = null;
  for (let fit = 0; fit <= FIT_LEVELS; fit++) {
    const tex = letter ? buildLetterTex(letter, r, { template, date, fit }) : buildTex(r, { template, fit });
    let out;
    await count(env, "use", "compile");
    try { out = await compileTex(env, tex); }
    catch { await count(env, "error", "compile_unavailable"); return json(502, { error: "compile_unavailable" }); }
    if (!out.pdf) { await count(env, "error", "compile_failed"); return json(422, { error: "compile_failed", log: out.log }); }
    const pages = countPages(out.pdf);
    last = { pages, fit };
    if (pages <= 1) {
      await count(env, "use", "pdf");
      return new Response(out.pdf, { status: 200, headers: { ...cors, "Content-Type": "application/pdf", "Cache-Control": "no-store", "X-Pages": String(pages), "X-Fit": String(fit) } });
    }
  }
  await count(env, "error", "too_long");
  return json(422, { error: "too_long", pages: last.pages, template });
}
