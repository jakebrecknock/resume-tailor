// The Worker's limits and deletes, run against a real SQLite database with the real migrations.
// node:sqlite stands in for D1; every call yields like D1 does, so requests sent at once interleave.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker, { callCost } from "../worker/src/index.js";
import { emailVerify, sha256, deleteAccount } from "../worker/src/auth.js";
import { cleanName, ANON_WORDS } from "../worker/src/names.js";

function d1() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../worker/migrations/", import.meta.url);
  for (const f of fs.readdirSync(dir).sort()) db.exec(fs.readFileSync(new URL(f, dir), "utf8"));
  const tick = () => new Promise(r => setTimeout(r, 0));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    _run: () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    async first() { await tick(); return db.prepare(sql).get(...args) ?? null; },
    async all() { await tick(); return { results: db.prepare(sql).all(...args) }; },
    async run() { await tick(); return this._run(); }
  });
  return {
    raw: db,
    prepare: sql => stmt(sql),
    async batch(list) { await tick(); db.exec("BEGIN"); try { const out = list.map(s => s._run()); db.exec("COMMIT"); return out; } catch (e) { db.exec("ROLLBACK"); throw e; } }
  };
}

const ORIGIN = "https://jakebrecknock.com";
async function signedIn(DB, { plan = "free", name = "Alex" } = {}) {
  const id = crypto.randomUUID(), token = "t".repeat(20) + id.replace(/-/g, "");
  DB.raw.prepare("INSERT INTO users (id, provider, provider_id, email, name, plan, cloud_save, created_at, last_seen) VALUES (?, 'email', ?, ?, ?, ?, 1, 0, 0)").run(id, id, id + "@example.com", name, plan);
  DB.raw.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)").run(await sha256(token), id, Date.now() + 1e9);
  return { id, email: id + "@example.com", token };
}
const call = (env, path, { method = "GET", token, body } = {}) => worker.fetch(new Request("https://api.test" + path, {
  method, headers: { Origin: ORIGIN, "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined
}), env);
const baseEnv = DB => ({ DB, ALLOWED_ORIGINS: ORIGIN, ANTHROPIC_API_KEY: "k", FREE_RUNS_PER_MONTH: "3", DAILY_CALL_LIMIT: "60", RESEND_API_KEY: "r", EMAIL_FROM: "a@b.c" });

test("email codes: guesses sent all at once still get only five tries, and the right code is then refused", async () => {
  const DB = d1(), env = baseEnv(DB), email = "pat@example.com", code = "123456", now = Date.now();
  const hash = await sha256("email-code:" + email + ":" + code);
  DB.raw.prepare("INSERT INTO email_codes (email, code_hash, attempts, sends, window_start, created_at, expires_at) VALUES (?, ?, 0, 1, ?, ?, ?)").run(email, hash, now, now, now + 600000);
  const wrong = Array.from({ length: 40 }, (_, i) => String(200000 + i));
  const out = await Promise.all(wrong.map(c => emailVerify(env, { email, code: c })));
  assert.ok(out.every(([st]) => st === 400));
  assert.equal(DB.raw.prepare("SELECT attempts FROM email_codes WHERE email = ?").get(email).attempts, 5, "only five guesses were compared");
  const [st, b] = await emailVerify(env, { email, code });
  assert.equal(st, 400); assert.equal(b.error, "too_many_tries");
});

test("email codes: the right code signs in once, even if it arrives twice at once", async () => {
  const DB = d1(), env = baseEnv(DB), email = "sam@example.com", code = "654321", now = Date.now();
  DB.raw.prepare("INSERT INTO email_codes (email, code_hash, attempts, sends, window_start, created_at, expires_at) VALUES (?, ?, 0, 1, ?, ?, ?)").run(email, await sha256("email-code:" + email + ":" + code), now, now, now + 600000);
  const out = await Promise.all([emailVerify(env, { email, code }), emailVerify(env, { email, code })]);
  assert.equal(out.filter(([st]) => st === 200).length, 1);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 1);
});

test("the monthly limit holds when tailor calls are sent all at once", async () => {
  const DB = d1(), env = baseEnv(DB), u = await signedIn(DB), realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("data: {}\n\n", { status: 200, headers: { "Content-Type": "text/event-stream" } });
  try {
    const res = await Promise.all(Array.from({ length: 10 }, () => call(env, "/api/claude", { method: "POST", token: u.token, body: { task: "tailor", data: { resume: { name: "A", sections: [] }, job: "Engineer", verified: [], bank: [], facts: [], answers: [] } } })));
    const st = res.map(r => r.status);
    assert.equal(st.filter(s => s === 200).length, 3, "three of three free runs: " + st);
    assert.equal(st.filter(s => s === 429).length, 7);
    assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM usage WHERE user_id = ?").get(u.id).n, 3, "refused calls don't stay counted");
  } finally { globalThis.fetch = realFetch; }
});

test("saving the record from an out-of-date page is refused, so another device's work isn't overwritten", async () => {
  const DB = d1(), env = baseEnv(DB), u = await signedIn(DB);
  const put = (base, skill) => call(env, "/api/me/data", { method: "PUT", token: u.token, body: { base, verified: [{ skill, where: "" }], bank: [], facts: [], resume: null } });
  const first = await (await put(0, "Python")).json();
  assert.ok(first.ok, "the first save needs no base");
  const laptop = await (await put(first.updatedAt, "SolidWorks")).json();
  assert.ok(laptop.ok);
  const phone = await put(first.updatedAt, "Excel");
  assert.equal(phone.status, 409, "the phone hadn't seen the laptop's save");
  const saved = await (await call(env, "/api/me/data", { token: u.token })).json();
  assert.deepEqual(saved.verified.map(v => v.skill), ["SolidWorks"]);
});

test("application details are saved with the profile, cleaned, and included in the export", async () => {
  const DB = d1(), env = baseEnv(DB), u = await signedIn(DB);
  const elig = { birth: "2008-02-29", workUS: true, license: false, relocate: "yes", admin: true, note: "<script>" };
  assert.ok((await (await call(env, "/api/me/data", { method: "PUT", token: u.token, body: { base: 0, verified: [], bank: [], facts: [], resume: null, elig } })).json()).ok);
  const saved = await (await call(env, "/api/me/data", { token: u.token })).json();
  assert.deepEqual(saved.elig, { birth: "2008-02-29", workUS: true }, "only a real birthday and known answers set to true are kept");
  assert.deepEqual((await (await call(env, "/api/me/export", { token: u.token })).json()).profile.applicationDetails, saved.elig);
  await call(env, "/api/me/data", { method: "PUT", token: u.token, body: { verified: [], bank: [], facts: [], resume: null } });
  assert.deepEqual((await (await call(env, "/api/me/data", { token: u.token })).json()).elig, saved.elig, "a page from before application details existed doesn't erase them");
  const y = new Date().getFullYear();
  for (const birth of ["2007-02-29", "2999-01-01", "1850-01-01", "01/02/2008", (y - 14) + "-01-01"]) {
    await call(env, "/api/me/data", { method: "PUT", token: u.token, body: { verified: [], bank: [], facts: [], resume: null, elig: { birth } } });
    assert.equal((await (await call(env, "/api/me/data", { token: u.token })).json()).elig.birth, undefined, birth + " is not a real birthday of someone 16 or older");
  }
});

test("a saved resume keeps its job's eligibility rules and whether it's a general resume", async () => {
  const DB = d1(), env = baseEnv(DB), u = await signedIn(DB);
  const resume = { name: "Sam Lee", contact: [], sections: [] };
  const gap = { role: "Tech", company: "Acme", eligibility: [{ kind: "age", text: "Must be 18 or older", min_age: 18 }] };
  assert.equal((await call(env, "/api/me/resumes/r1abcdef", { method: "PUT", token: u.token, body: { item: { resume, gap } } })).status, 200);
  assert.equal((await call(env, "/api/me/resumes/r2abcdef", { method: "PUT", token: u.token, body: { item: { resume, gap: { general: true, role: "General resume" } } } })).status, 200);
  const items = (await (await call(env, "/api/me/resumes", { token: u.token })).json()).items, by = id => items.find(x => x.id === id).gap;
  assert.deepEqual(by("r1abcdef").eligibility, gap.eligibility, "the age rule comes back with its number");
  assert.equal(by("r1abcdef").general, false);
  assert.equal(by("r2abcdef").general, true);
});

test("deleting an account removes every row kept for it, in one transaction", async () => {
  const DB = d1(), env = baseEnv(DB), u = await signedIn(DB), other = await signedIn(DB);
  for (const x of [u, other]) {
    DB.raw.prepare("INSERT INTO user_data (user_id, verified, resume, bank, facts, updated_at) VALUES (?, '[]', 'null', '[]', '[]', 1)").run(x.id);
    DB.raw.prepare("INSERT INTO saved_resumes (user_id, id, data, created_at, updated_at) VALUES (?, 'r1abcd', '{}', 1, 1)").run(x.id);
    DB.raw.prepare("INSERT INTO usage (user_id, task, created_at) VALUES (?, 'tailor', 1)").run(x.id);
    DB.raw.prepare("INSERT INTO reports (created_at, user_id, message, details, reply_to) VALUES (1, ?, 'something broke here', '', '')").run(x.id);
    DB.raw.prepare("INSERT INTO email_codes (email, code_hash, attempts, sends, window_start, created_at, expires_at) VALUES (?, 'h', 0, 1, 1, 1, 1)").run(x.email);
  }
  assert.equal((await call(env, "/api/me", { method: "DELETE", token: u.token })).status, 200);
  for (const t of ["user_data", "saved_resumes", "usage", "sessions", "reports"]) {
    assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM " + t + " WHERE user_id = ?").get(u.id).n, 0, t + " emptied");
    assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM " + t + " WHERE user_id = ?").get(other.id).n, 1, "the other person's " + t + " kept");
  }
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM email_codes WHERE email = ?").get(u.email).n, 0);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM users WHERE id = ?").get(u.id).n, 0);
  // All or nothing: a failing statement leaves everything in place.
  const bad = { ...DB, prepare: sql => (/FROM users/.test(sql) ? DB.prepare("DELETE FROM no_such_table") : DB.prepare(sql)) };
  await assert.rejects(deleteAccount({ DB: bad }, other));
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM saved_resumes WHERE user_id = ?").get(other.id).n, 1, "nothing deleted when one step fails");
});

test("sign-in starts are rate-limited per address, since each one writes a row", async () => {
  const DB = d1(); let n = 0;
  const env = { ...baseEnv(DB), GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "s", LIMITER: { limit: async () => ({ success: ++n <= 2 }) } };
  const go = () => worker.fetch(new Request("https://api.test/auth/login?provider=google&return=" + encodeURIComponent(ORIGIN + "/resume-tailor/")), env);
  assert.equal((await go()).status, 302); assert.equal((await go()).status, 302);
  assert.equal((await go()).status, 429);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM oauth_states").get().n, 2);
});

test("PDF compiles stop at the site's daily total, to stay fair to texlive.net", async () => {
  const DB = d1(), u = await signedIn(DB), env = { ...baseEnv(DB), COMPILE_DAILY_LIMIT: "1" }, realFetch = globalThis.fetch;
  let compiles = 0;
  globalThis.fetch = async () => { compiles++; return new Response("log", { status: 200, headers: { "Content-Type": "text/plain" } }); };
  try {
    const body = { resume: { name: "A", contact: [], sections: [] } };
    assert.equal((await call(env, "/api/pdf", { method: "POST", token: u.token, body })).status, 422);
    assert.equal((await call(env, "/api/pdf", { method: "POST", token: u.token, body })).status, 503);
    assert.equal(compiles, 1);
  } finally { globalThis.fetch = realFetch; }
});

test("each Claude call records its tokens and cost from the usage Claude reports, and admin sums it", async () => {
  const DB = d1(), env = { ...baseEnv(DB), ADMIN_EMAILS: "" }, u = await signedIn(DB), realFetch = globalThis.fetch;
  const sse = ['data: {"type":"message_start","message":{"usage":{"input_tokens":3000,"output_tokens":1}}}', 'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"{}"}}', 'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":8000}}', 'data: {"type":"message_stop"}', ""].join("\n\n");
  globalThis.fetch = async () => new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  try {
    const res = await call(env, "/api/claude", { method: "POST", token: u.token, body: { task: "tailor", data: { resume: { name: "A", sections: [] }, job: "Engineer", verified: [], bank: [], facts: [], answers: [] } } });
    assert.equal(await res.text(), sse, "the stream reaches the page unchanged");
    const row = DB.raw.prepare("SELECT in_tokens, out_tokens, cost_micro FROM usage WHERE user_id = ?").get(u.id);
    // 3000 in at $2/M + 8000 out at $10/M = $0.006 + $0.08
    assert.deepEqual({ ...row }, { in_tokens: 3000, out_tokens: 8000, cost_micro: 86000 });
    // Cached input: writes cost 1.25x input, reads $0.10 per million. 1000 written + 10000 read = $0.0025 + $0.001.
    assert.equal(callCost(env, { cache_creation_input_tokens: 1000, cache_read_input_tokens: 10000 }), 3500);
    env.ADMIN_EMAILS = u.email;
    const o = await (await call(env, "/api/admin/overview", { token: u.token })).json();
    assert.equal(o.spend[0].task, "tailor"); assert.equal(o.spend[0].cost, 86000);
  } finally { globalThis.fetch = realFetch; }
});

test("an answer that fails partway gives the run back, and admin counts runs the way the limit does", async () => {
  const DB = d1(), env = { ...baseEnv(DB), ADMIN_EMAILS: "" }, u = await signedIn(DB), realFetch = globalThis.fetch;
  const broken = ['data: {"type":"message_start","message":{"usage":{"input_tokens":3000,"output_tokens":1}}}', 'event: error', 'data: {"type":"error","error":{"type":"overloaded_error"}}', ""].join("\n\n");
  globalThis.fetch = async () => new Response(broken, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  try {
    const data = { resume: { name: "A", sections: [] }, job: "Engineer", verified: [], bank: [], facts: [], answers: [] };
    await (await call(env, "/api/claude", { method: "POST", token: u.token, body: { task: "tailor", data } })).text();
    assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM usage").get().n, 0, "the failed answer is not counted");
    // One tailored and one general resume are two runs, on the admin page as in the limit.
    DB.raw.prepare("INSERT INTO usage (user_id, task, created_at) VALUES (?, 'tailor', ?), (?, 'general', ?)").run(u.id, Date.now(), u.id, Date.now());
    env.ADMIN_EMAILS = u.email;
    const o = await (await call(env, "/api/admin/overview", { token: u.token })).json();
    assert.equal(o.runsThisMonth, 2);
    const list = await (await call(env, "/api/admin/users", { token: u.token })).json();
    assert.equal(list.users[0].runs, 2);
  } finally { globalThis.fetch = realFetch; }
});

test("Stay anonymous makes a real free account with an AdjectiveAnimal name and no email", async () => {
  const DB = d1(), env = baseEnv(DB);
  for (const a of ANON_WORDS.ADJECTIVES) for (const b of ANON_WORDS.ANIMALS) assert.ok(cleanName(a + b).ok, a + b + " must pass the name check");
  const res = await call(env, "/auth/anonymous", { method: "POST", body: {} });
  assert.equal(res.status, 200);
  const { token } = await res.json();
  const me = await (await call(env, "/api/me", { token })).json();
  assert.match(me.user.name, /^[A-Z][a-z]+[A-Z][a-z]+$/);
  assert.equal(me.user.email, ""); assert.equal(me.user.provider, "anon"); assert.equal(me.user.plan, "free");
  assert.deepEqual(me.user.methods, ["anon"]);
  assert.equal(me.usage.limit, 3, "the same monthly limit as any account");
  const on = { ...env, TURNSTILE_SITE_KEY: "s", TURNSTILE_SECRET: "x" }, realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ success: false }));
  try { assert.equal((await call(on, "/auth/anonymous", { method: "POST", body: { turnstile: "bad" } })).status, 403, "the bot check guards it"); }
  finally { globalThis.fetch = realFetch; }
});

test("admin: last seen follows use, not just sign-in; averages skip unfinished calls; events cover 14 days", async () => {
  const DB = d1(), u = await signedIn(DB), env = { ...baseEnv(DB), ADMIN_EMAILS: u.email };
  const o = await (await call(env, "/api/admin/overview", { token: u.token })).json(); // this request refreshes last_seen
  assert.equal(o.activeThisMonth, 1, "a session made last month still counts as active when used this month");
  const now = Date.now();
  DB.raw.prepare("INSERT INTO usage (user_id, task, created_at, cost_micro) VALUES (?, 'gap', ?, 20000), (?, 'gap', ?, 0)").run(u.id, now, u.id, now);
  const day = n => new Date(now - n * 86400000).toISOString().slice(0, 10);
  DB.raw.prepare("INSERT INTO events (day, kind, code, n) VALUES (?, 'use', 'gap', 1), (?, 'use', 'gap', 1)").run(day(13), day(14));
  const o2 = await (await call(env, "/api/admin/overview", { token: u.token })).json();
  const gap = o2.spend.find(r => r.task === "gap");
  assert.deepEqual([gap.calls, gap.priced, gap.cost], [2, 1, 20000], "a call with no cost yet isn't averaged in");
  assert.deepEqual(o2.events.map(e => e.day), [day(13)], "14 days: today and the 13 before it");
});
