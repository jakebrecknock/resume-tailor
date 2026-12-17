import { cleanName, anonName } from "./names.js";
import { count, today, countToday } from "./ops.js";
// Sign-in by email code, or with Google or GitHub (OAuth 2.0 + PKCE); one-time login codes; bearer sessions.
// One account can be reached by several methods: they are joined by verified email address.
// Tokens are random 32-byte values; only their SHA-256 hashes are stored.

const enc = new TextEncoder();
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const rand = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
export const sha256 = async s => b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s))));

const SESSION_MS = 30 * 24 * 3600 * 1000;
const STATE_MS = 10 * 60 * 1000;
const CODE_MS = 2 * 60 * 1000;

// OAUTH_TEST_BASE points every provider URL at a local mock; never set it in production.
export function providers(env) {
  const t = env.OAUTH_TEST_BASE;
  const p = {};
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) p.google = {
    label: "Google", id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET, scope: "openid email profile",
    auth: (t || "https://accounts.google.com") + "/o/oauth2/v2/auth", extra: { prompt: "select_account" },
    token: (t || "https://oauth2.googleapis.com") + "/token",
    async profile(tok) {
      const u = await (await fetch((t || "https://openidconnect.googleapis.com") + "/v1/userinfo", { headers: { Authorization: "Bearer " + tok } })).json();
      if (!u || !u.sub) throw new Error("no_profile");
      if (u.email && u.email_verified === false) throw new Error("unverified_email");
      return { id: String(u.sub), email: String(u.email || ""), name: String(u.name || "") };
    }
  };
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) p.github = {
    label: "GitHub", id: env.GITHUB_CLIENT_ID, secret: env.GITHUB_CLIENT_SECRET, scope: "read:user user:email",
    auth: (t || "https://github.com") + "/login/oauth/authorize", extra: {},
    token: (t || "https://github.com") + "/login/oauth/access_token",
    async profile(tok) {
      const api = t || "https://api.github.com";
      const h = { Authorization: "Bearer " + tok, "User-Agent": "resume-tailor", Accept: "application/vnd.github+json" };
      const u = await (await fetch(api + "/user", { headers: h })).json();
      if (!u || !u.id) throw new Error("no_profile");
      let email = "";
      try { const list = await (await fetch(api + "/user/emails", { headers: h })).json(); const pm = Array.isArray(list) && list.find(e => e.primary && e.verified); if (pm) email = pm.email; } catch {}
      return { id: String(u.id), email: String(email), name: String(u.name || u.login || "") };
    }
  };
  return p;
}

const callbackUrl = (env, url) => (env.PUBLIC_URL || url.origin) + "/auth/callback";

export async function startLogin(env, url, allowed) {
  const prov = providers(env)[url.searchParams.get("provider")];
  const ret = url.searchParams.get("return") || "";
  let retOrigin = ""; try { retOrigin = new URL(ret).origin; } catch {}
  if (!prov || !allowed.includes(retOrigin)) return new Response("Sign-in isn't available for this request.", { status: 400 });
  const state = rand(), verifier = rand(48), challenge = await sha256(verifier);
  await env.DB.prepare("INSERT INTO oauth_states (state, provider, verifier, return_to, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(state, url.searchParams.get("provider"), verifier, ret, Date.now()).run();
  const q = new URLSearchParams({ client_id: prov.id, redirect_uri: callbackUrl(env, url), response_type: "code", scope: prov.scope, state, code_challenge: challenge, code_challenge_method: "S256", ...prov.extra });
  return Response.redirect(prov.auth + "?" + q, 302);
}

export async function finishLogin(env, url) {
  const state = url.searchParams.get("state") || "";
  const row = await env.DB.prepare("SELECT * FROM oauth_states WHERE state = ?").bind(state).first();
  if (!row) return new Response("This sign-in link has expired. Go back and try again.", { status: 400 });
  await env.DB.prepare("DELETE FROM oauth_states WHERE state = ?").bind(state).run();
  const back = (frag) => Response.redirect(row.return_to.split("#")[0] + "#" + frag, 302);
  if (Date.now() - row.created_at > STATE_MS) return back("login_error=expired");
  if (url.searchParams.get("error") || !url.searchParams.get("code")) return back("login_error=cancelled");
  const prov = providers(env)[row.provider];
  if (!prov) return back("login_error=unavailable");
  try {
    const tr = await fetch(prov.token, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ client_id: prov.id, client_secret: prov.secret, code: url.searchParams.get("code"), redirect_uri: callbackUrl(env, url), grant_type: "authorization_code", code_verifier: row.verifier })
    });
    const tok = await tr.json();
    if (!tok.access_token) throw new Error("no_token");
    const p = await prov.profile(tok.access_token);
    const user = await upsertUser(env, row.provider, p);
    const code = rand();
    await env.DB.prepare("INSERT INTO login_codes (code_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(await sha256(code), user.id, Date.now() + CODE_MS).run();
    return back("login=" + code);
  } catch (e) {
    await count(env, "error", "login_failed");
    return back("login_error=" + (e && e.message === "unverified_email" ? "unverified" : "failed"));
  }
}

export const isAdmin = (env, email) => !!email && (env.ADMIN_EMAILS || "").toLowerCase().split(",").map(s => s.trim()).filter(Boolean).includes(email.toLowerCase());

// Finds the account for this sign-in method, or the account that already uses this verified
// email (so Google, GitHub and email all reach the same account), or makes a new one.
async function upsertUser(env, provider, p) {
  const now = Date.now(), email = String(p.email || "").trim().slice(0, 200);
  // A provider's name is kept only if it passes the same check as a typed one; otherwise the person is asked.
  const nm = cleanName(String(p.name || "")), name = nm.ok ? nm.name : "";
  let u = null;
  const ident = await env.DB.prepare("SELECT user_id FROM identities WHERE provider = ? AND provider_id = ?").bind(provider, p.id).first();
  if (ident) u = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(ident.user_id).first();
  if (!u && email) u = await env.DB.prepare("SELECT * FROM users WHERE lower(email) = lower(?) ORDER BY created_at LIMIT 1").bind(email).first();
  if (!u) {
    u = { id: crypto.randomUUID(), email, plan: isAdmin(env, email) ? "unlimited" : "free" };
    await env.DB.prepare("INSERT INTO users (id, provider, provider_id, email, name, plan, cloud_save, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)")
      .bind(u.id, provider, p.id, email, name, u.plan, now, now).run();
  } else {
    // Keep the address the account was made with; fill in a name if we didn't have one.
    const keepEmail = u.email || email;
    const plan = isAdmin(env, keepEmail) ? "unlimited" : u.plan;
    await env.DB.prepare("UPDATE users SET email = ?, name = CASE WHEN name = '' THEN ? ELSE name END, plan = ?, last_seen = ? WHERE id = ?")
      .bind(keepEmail, name, plan, now, u.id).run();
  }
  await env.DB.prepare("INSERT OR IGNORE INTO identities (provider, provider_id, user_id, created_at) VALUES (?, ?, ?, ?)").bind(provider, p.id, u.id, now).run();
  return u;
}

async function newSession(env, userId) {
  const token = rand(), now = Date.now();
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(await sha256(token), userId, now, now + SESSION_MS).run();
  return token;
}

// "Stay anonymous": a real account with no email and a random AdjectiveAnimal name. Only this
// session can reach it; a few tries avoid giving two people the same name, then a repeat is allowed.
export async function anonymousStart(env) {
  let name = anonName();
  for (let i = 0; i < 5 && await env.DB.prepare("SELECT 1 FROM users WHERE name = ?").bind(name).first(); i++) name = anonName();
  const user = await upsertUser(env, "anon", { id: crypto.randomUUID(), email: "", name });
  return newSession(env, user.id);
}

export async function exchangeCode(env, code) {
  const h = await sha256(String(code || ""));
  // Read and spent in one statement, so the same code sent twice at once gives one session.
  const row = await env.DB.prepare("DELETE FROM login_codes WHERE code_hash = ? RETURNING user_id, expires_at").bind(h).first();
  if (!row) return null;
  if (row.expires_at < Date.now()) return null;
  return newSession(env, row.user_id);
}

export async function currentUser(env, request) {
  const m = (request.headers.get("Authorization") || "").match(/^Bearer ([A-Za-z0-9_-]{20,})$/);
  if (!m || !env.DB) return null;
  const h = await sha256(m[1]);
  const now = Date.now();
  const u = await env.DB.prepare("SELECT u.*, s.token_hash FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?").bind(h, now).first();
  // Sessions last 30 days, so sign-in time alone isn't "last seen": refresh it, at most once an hour.
  if (u && u.last_seen < now - 3600 * 1000) { u.last_seen = now; await env.DB.prepare("UPDATE users SET last_seen = ? WHERE id = ?").bind(now, u.id).run(); }
  return u || null;
}

// Deletes an account and everything kept for it, all or nothing (a D1 batch is one transaction).
export const deleteAccount = (env, u) => env.DB.batch([
  ...["user_data", "saved_resumes", "usage", "sessions", "login_codes", "identities", "reports"].map(t => env.DB.prepare("DELETE FROM " + t + " WHERE user_id = ?").bind(u.id)),
  env.DB.prepare("DELETE FROM email_codes WHERE email = ?").bind(String(u.email || "").toLowerCase()),
  env.DB.prepare("DELETE FROM users WHERE id = ?").bind(u.id)
]);

export const logout =(env, user) => env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(user.token_hash).run();

// ---------- email sign-in: a 6-digit code, sent through Resend ----------
const EMAIL_CODE_MS = 10 * 60 * 1000, RESEND_WAIT_MS = 60 * 1000, HOUR = 3600 * 1000;
const MAX_TRIES = 5, MAX_CODES_PER_HOUR = 5;
export const emailLoginOn = env => !!(env.DB && env.RESEND_API_KEY && env.EMAIL_FROM);
export const cleanEmail = v => {
  const e = String(v || "").trim().toLowerCase();
  return e.length <= 200 && /^[^\s@<>",;:()]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/.test(e) && !e.includes("..") ? e : "";
};
const sixDigits = () => { const a = new Uint32Array(1); let n; do { crypto.getRandomValues(a); n = a[0]; } while (n >= 4294000000); return String(n % 1000000).padStart(6, "0"); };
const codeHash = (email, code) => sha256("email-code:" + email + ":" + code);

// Returns [status, body]. The reply is the same whether or not an account exists.
export async function emailStart(env, body) {
  if (!emailLoginOn(env)) return [503, { error: "email_unavailable" }];
  const email = cleanEmail(body.email);
  if (!email) return [400, { error: "bad_email" }];
  const now = Date.now();
  const row = await env.DB.prepare("SELECT * FROM email_codes WHERE email = ?").bind(email).first();
  if (row && now - row.created_at < RESEND_WAIT_MS) return [429, { error: "wait", retryIn: Math.ceil((RESEND_WAIT_MS - (now - row.created_at)) / 1000) }];
  const inWindow = row && now - row.window_start < HOUR;
  if (inWindow && row.sends >= MAX_CODES_PER_HOUR) return [429, { error: "too_many_codes" }];
  // Stay under the email service's daily allowance (Resend's free plan allows 100 a day).
  const cap = parseInt(env.EMAIL_DAILY_LIMIT || "95", 10);
  if ((await countToday(env, "email", "sent")) >= cap) { await count(env, "error", "email_daily_limit"); return [503, { error: "email_limit" }]; }

  const code = sixDigits();
  const r = await fetch((env.EMAIL_TEST_BASE || "https://api.resend.com") + "/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.EMAIL_FROM, to: [email],
      subject: code + " is your Resume Tailor sign-in code",
      text: "Your Resume Tailor sign-in code is " + code + ".\n\nIt works for 10 minutes. If you didn't ask for it, you can ignore this email: nobody can sign in without the code.\n",
      html: '<div style="font-family:Menlo,Consolas,monospace;font-size:15px;line-height:1.6;color:#1d262d">' +
        '<p>Your Resume Tailor sign-in code is</p><p style="font-size:30px;font-weight:700;letter-spacing:6px;margin:8px 0 16px">' + code + "</p>" +
        "<p>It works for 10 minutes. If you didn't ask for it, you can ignore this email: nobody can sign in without the code.</p></div>"
    })
  }).catch(() => null);
  if (!r || !r.ok) { await count(env, "error", "email_send_failed"); return [502, { error: "email_failed" }]; }
  await count(env, "email", "sent");
  await env.DB.prepare(`INSERT INTO email_codes (email, code_hash, attempts, sends, window_start, created_at, expires_at) VALUES (?, ?, 0, 1, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, attempts = 0, created_at = excluded.created_at, expires_at = excluded.expires_at,
      sends = CASE WHEN ? THEN email_codes.sends + 1 ELSE 1 END, window_start = CASE WHEN ? THEN email_codes.window_start ELSE excluded.window_start END`)
    .bind(email, await codeHash(email, code), now, now, now + EMAIL_CODE_MS, inWindow ? 1 : 0, inWindow ? 1 : 0).run();
  return [200, { ok: true, expiresIn: EMAIL_CODE_MS / 1000, resendIn: RESEND_WAIT_MS / 1000 }];
}

export async function emailVerify(env, body) {
  if (!emailLoginOn(env)) return [503, { error: "email_unavailable" }];
  const email = cleanEmail(body.email), code = String(body.code || "").replace(/\D/g, "");
  if (!email || code.length !== 6) return [400, { error: "wrong_code", left: null }];
  // The try is counted before the code is compared, in one statement, so guesses sent all at once
  // can't each see "no tries used yet".
  const now = Date.now();
  const row = await env.DB.prepare("UPDATE email_codes SET attempts = attempts + 1 WHERE email = ? AND attempts < ? AND expires_at >= ? AND code_hash != '' RETURNING code_hash, attempts").bind(email, MAX_TRIES, now).first();
  if (!row) {
    const old = await env.DB.prepare("SELECT attempts, expires_at FROM email_codes WHERE email = ?").bind(email).first();
    return [400, { error: old && old.expires_at >= now && old.attempts >= MAX_TRIES ? "too_many_tries" : "code_expired" }];
  }
  if (await codeHash(email, code) !== row.code_hash) {
    const left = MAX_TRIES - row.attempts;
    return [400, left > 0 ? { error: "wrong_code", left } : { error: "too_many_tries" }];
  }
  // Spend the code (only once, even if the right code arrives twice at once) but keep the hourly send count.
  const spent = await env.DB.prepare("UPDATE email_codes SET code_hash = '', expires_at = 0 WHERE email = ? AND code_hash = ?").bind(email, row.code_hash).run();
  if (!spent.meta || !spent.meta.changes) return [400, { error: "code_expired" }];
  const user = await upsertUser(env, "email", { id: email, email, name: "" });
  return [200, { token: await newSession(env, user.id) }];
}
