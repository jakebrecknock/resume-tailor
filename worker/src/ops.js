// Running the site: the bot check, problem reports, and alerts that go to the developer only.
// Visitors never see alerts or learn that something broke beyond a plain "try again later".
export const DAY = 24 * 3600 * 1000;
const dayOf = ms => new Date(ms).toISOString().slice(0, 10);
export const today = () => dayOf(Date.now());
// Which Claude tasks count as one of the month's free runs.
export const countedTasks = env => (env.COUNTED_TASKS || "tailor,general").split(",").map(s => s.trim());
export const monthStart = () => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };
// Adds one to today's anonymous count. Never fails the request that triggered it.
export async function count(env, kind, code) {
  if (!env.DB) return;
  try {
    await env.DB.prepare("INSERT INTO events (day, kind, code, n) VALUES (?, ?, ?, 1) ON CONFLICT(day, kind, code) DO UPDATE SET n = n + 1")
      .bind(today(), String(kind).slice(0, 20), String(code).slice(0, 40)).run();
  } catch {}
}
export const countToday = async (env, kind, code) => (env.DB ? ((await env.DB.prepare("SELECT n FROM events WHERE day = ? AND kind = ? AND code = ?").bind(today(), kind, code).first()) || {}).n || 0 : 0);

// Cloudflare Turnstile. Off until TURNSTILE_SECRET is set; then every protected request needs a fresh token.
export const turnstileOn = env => !!(env.TURNSTILE_SECRET && env.TURNSTILE_SITE_KEY);
export async function botCheck(env, token, ip) {
  if (!turnstileOn(env)) return true;
  if (!token || typeof token !== "string" || token.length > 4096) return false;
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET); form.append("response", token);
  if (ip) form.append("remoteip", ip);
  try {
    const r = await fetch(env.TURNSTILE_VERIFY_URL || "https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    const d = await r.json();
    if (!d.success) await count(env, "error", "bot_check_failed");
    return !!d.success;
  } catch { await count(env, "error", "bot_check_unavailable"); return false; }
}

// Sends one email through Resend. Counts toward the same daily total as sign-in codes.
export async function sendMail(env, to, subject, text) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM || !to) return false;
  const r = await fetch((env.EMAIL_TEST_BASE || "https://api.resend.com") + "/emails", {
    method: "POST", headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text })
  }).catch(() => null);
  if (r && r.ok) { await count(env, "email", "sent"); return true; }
  return false;
}
// Sign-in codes come first: other emails stop well before the daily allowance runs out.
const roomForOtherMail = async env => (await countToday(env, "email", "sent")) < parseInt(env.EMAIL_DAILY_LIMIT || "95", 10) - 25;

// An alert to the developer (ALERT_EMAIL, a Worker secret), at most once a day for each kind.
export async function alert(env, kind, subject, text) {
  if (!env.ALERT_EMAIL) return false;
  if (await countToday(env, "alert", kind)) return false;
  if (!(await roomForOtherMail(env))) return false;
  await count(env, "alert", kind);
  return sendMail(env, env.ALERT_EMAIL, "[Resume Tailor] " + subject, text + "\n\nThe admin page has the details: " + (env.SITE_URL || "the site") + "/admin.html\n");
}

// Daily: email the developer if errors jumped. Yesterday's errors against the week before.
export async function dailyCheck(env, now = Date.now()) {
  if (!env.DB) return null;
  const y = dayOf(now - DAY), weekStart = dayOf(now - 8 * DAY);
  const rows = (await env.DB.prepare("SELECT day, code, n FROM events WHERE kind = 'error' AND day >= ? AND day <= ?").bind(weekStart, y).all()).results || [];
  const yRows = rows.filter(r => r.day === y), total = yRows.reduce((a, r) => a + r.n, 0);
  const before = rows.filter(r => r.day !== y).reduce((a, r) => a + r.n, 0) / 7;
  const min = parseInt(env.ALERT_MIN_ERRORS || "10", 10);
  if (total < min || total < before * 3) return { total, before, sent: false };
  const lines = yRows.sort((a, b) => b.n - a.n).map(r => "  " + r.code + ": " + r.n).join("\n");
  const sent = await alert(env, "error_spike", total + " errors yesterday", "Errors on " + y + ": " + total + " (the week before averaged " + before.toFixed(1) + " a day).\n\n" + lines);
  return { total, before, sent };
}

// "Report a problem". Stored for the admin page and emailed to the developer; the developer's address stays on the server.
export async function report(env, body, user, ip) {
  if (!env.DB) return [503, { error: "accounts_unavailable" }];
  if (!(await botCheck(env, body.turnstile, ip))) return [403, { error: "bot_check" }];
  const message = String(body.message || "").replace(/\r/g, "").trim();
  if (message.length < 10) return [400, { error: "report_too_short" }];
  if (message.length > 4000) return [400, { error: "report_too_long" }];
  const details = String(body.details || "").slice(0, 1000);
  const reply = String(body.replyTo || "").trim().slice(0, 200);
  if (reply && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(reply)) return [400, { error: "bad_email" }];
  if ((await countToday(env, "report", "received")) >= parseInt(env.REPORT_DAILY_LIMIT || "30", 10)) return [429, { error: "report_limit" }];
  await env.DB.prepare("INSERT INTO reports (created_at, user_id, message, details, reply_to) VALUES (?, ?, ?, ?, ?)").bind(Date.now(), user ? user.id : null, message, details, reply).run();
  await count(env, "report", "received");
  if (env.ALERT_EMAIL && (await roomForOtherMail(env)))
    await sendMail(env, env.ALERT_EMAIL, "[Resume Tailor] Problem report", message + "\n\n" + (details ? "Details: " + details + "\n" : "") + (reply ? "Reply to: " + reply + "\n" : "") + (user ? "Account: " + (user.email || user.id) + "\n" : "Not signed in\n"));
  return [200, { ok: true }];
}
