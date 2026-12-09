// Sign-in with Google or GitHub (OAuth 2.0 + PKCE), one-time login codes, and bearer sessions.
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
    try { await env.DB.prepare("INSERT INTO events (day, kind, code, n) VALUES (?, 'error', 'login_failed', 1) ON CONFLICT(day, kind, code) DO UPDATE SET n = n + 1").bind(new Date().toISOString().slice(0, 10)).run(); } catch {}
    return back("login_error=" + (e && e.message === "unverified_email" ? "unverified" : "failed"));
  }
}

export const isAdmin = (env, email) => !!email && (env.ADMIN_EMAILS || "").toLowerCase().split(",").map(s => s.trim()).filter(Boolean).includes(email.toLowerCase());

async function upsertUser(env, provider, p) {
  const now = Date.now();
  let u = await env.DB.prepare("SELECT * FROM users WHERE provider = ? AND provider_id = ?").bind(provider, p.id).first();
  if (!u) {
    u = { id: crypto.randomUUID(), plan: isAdmin(env, p.email) ? "unlimited" : "free" };
    await env.DB.prepare("INSERT INTO users (id, provider, provider_id, email, name, plan, cloud_save, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)")
      .bind(u.id, provider, p.id, p.email.slice(0, 200), p.name.slice(0, 120), u.plan, now, now).run();
  } else {
    const plan = isAdmin(env, p.email) ? "unlimited" : u.plan;
    await env.DB.prepare("UPDATE users SET email = ?, name = ?, plan = ?, last_seen = ? WHERE id = ?").bind(p.email.slice(0, 200), p.name.slice(0, 120), plan, now, u.id).run();
  }
  return u;
}

export async function exchangeCode(env, code) {
  const h = await sha256(String(code || ""));
  const row = await env.DB.prepare("SELECT * FROM login_codes WHERE code_hash = ?").bind(h).first();
  if (!row) return null;
  await env.DB.prepare("DELETE FROM login_codes WHERE code_hash = ?").bind(h).run();
  if (row.expires_at < Date.now()) return null;
  const token = rand(), now = Date.now();
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(await sha256(token), row.user_id, now, now + SESSION_MS).run();
  return token;
}

export async function currentUser(env, request) {
  const m = (request.headers.get("Authorization") || "").match(/^Bearer ([A-Za-z0-9_-]{20,})$/);
  if (!m || !env.DB) return null;
  const h = await sha256(m[1]);
  const u = await env.DB.prepare("SELECT u.*, s.token_hash FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?").bind(h, Date.now()).first();
  return u || null;
}

export const logout = (env, user) => env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(user.token_hash).run();
