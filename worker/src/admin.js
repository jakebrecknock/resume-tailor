// Anonymous event counts and the admin API. Admins are the emails in ADMIN_EMAILS.
import { isAdmin } from "./auth.js";

const DAY = 24 * 3600 * 1000;
const today = () => new Date().toISOString().slice(0, 10);
const CLIENT_CODES = new Set(["invalid_json", "truncated", "offline", "pdf_read_failed", "pdf_render_failed", "compile_failed", "page_error", "upstream_error", "busy"]);

// Adds one to today's count. Never fails the request that triggered it.
export async function count(env, kind, code) {
  if (!env.DB) return;
  try {
    await env.DB.prepare("INSERT INTO events (day, kind, code, n) VALUES (?, ?, ?, 1) ON CONFLICT(day, kind, code) DO UPDATE SET n = n + 1")
      .bind(today(), String(kind).slice(0, 20), String(code).slice(0, 40)).run();
  } catch {}
}
export const clientEvent = (env, body) => (CLIENT_CODES.has(body && body.code) ? count(env, "client", body.code) : null);

const monthStart = () => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };

export async function adminApi(env, user, path, method, body, url, json) {
  if (!user || !isAdmin(env, user.email)) return json(403, { error: "not_admin" });
  const now = Date.now();
  if (path === "/api/admin/overview" && method === "GET") {
    const one = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).first()).n;
    return json(200, {
      users: await one("SELECT COUNT(*) AS n FROM users"),
      newThisWeek: await one("SELECT COUNT(*) AS n FROM users WHERE created_at >= ?", now - 7 * DAY),
      activeThisMonth: await one("SELECT COUNT(*) AS n FROM users WHERE last_seen >= ?", monthStart()),
      runsThisMonth: await one("SELECT COUNT(*) AS n FROM usage WHERE task = 'tailor' AND created_at >= ?", monthStart()),
      claudeCallsThisMonth: await one("SELECT COUNT(*) AS n FROM usage WHERE created_at >= ?", monthStart()),
      sitesPublished: await one("SELECT COUNT(*) AS n FROM sites WHERE published = 1"),
      siteSubscribers: await one("SELECT COUNT(*) AS n FROM users WHERE site_until > ?", now),
      events: (await env.DB.prepare("SELECT day, kind, code, n FROM events WHERE day >= ? ORDER BY day DESC, kind, n DESC").bind(new Date(now - 14 * DAY).toISOString().slice(0, 10)).all()).results || []
    });
  }
  if (path === "/api/admin/users" && method === "GET") {
    const q = "%" + (url.searchParams.get("q") || "").toLowerCase().replace(/[%_]/g, "") + "%";
    const offset = Math.max(0, parseInt(url.searchParams.get("offset") || "0", 10) || 0);
    const rows = (await env.DB.prepare(
      `SELECT u.id, u.email, u.name, u.provider, u.plan, u.created_at, u.last_seen, u.site_until, u.cloud_save,
              s.slug, s.published,
              (SELECT COUNT(*) FROM usage g WHERE g.user_id = u.id AND g.task = 'tailor' AND g.created_at >= ?) AS runs
       FROM users u LEFT JOIN sites s ON s.user_id = u.id
       WHERE lower(u.email) LIKE ? OR lower(u.name) LIKE ?
       ORDER BY u.last_seen DESC LIMIT 50 OFFSET ?`).bind(monthStart(), q, q, offset).all()).results || [];
    return json(200, { users: rows, offset });
  }
  if (path === "/api/admin/user" && method === "POST") {
    const id = String(body.id || "");
    const u = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
    if (!u) return json(404, { error: "not_found" });
    switch (body.action) {
      case "grant_site": await env.DB.prepare("UPDATE users SET site_until = ? WHERE id = ?").bind(Math.max(now, u.site_until || 0) + 365 * DAY, id).run(); break;
      case "revoke_site": await env.DB.prepare("UPDATE users SET site_until = 0 WHERE id = ?").bind(id).run(); break;
      case "plan": if (!["free", "unlimited"].includes(body.value)) return json(400, { error: "bad_plan" }); await env.DB.prepare("UPDATE users SET plan = ? WHERE id = ?").bind(body.value, id).run(); break;
      case "unpublish": await env.DB.prepare("UPDATE sites SET published = 0, frozen_html = '' WHERE user_id = ?").bind(id).run(); break;
      case "delete":
        if (id === user.id) return json(400, { error: "cant_delete_self" });
        for (const t of ["sites", "user_data", "saved_resumes", "usage", "sessions", "login_codes", "identities"]) await env.DB.prepare("DELETE FROM " + t + " WHERE user_id = ?").bind(id).run();
        await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(id).run(); break;
      default: return json(400, { error: "bad_action" });
    }
    return json(200, { ok: true });
  }
  return json(404, { error: "not_found" });
}
