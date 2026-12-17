// Anonymous event counts and the admin API. Admins are the emails in ADMIN_EMAILS.
import { isAdmin, deleteAccount } from "./auth.js";
import { DAY, monthStart, count, countedTasks } from "./ops.js";

const CLIENT_CODES = new Set(["invalid_json", "truncated", "offline", "pdf_read_failed", "pdf_render_failed", "compile_failed", "page_error", "upstream_error", "busy"]);

export const clientEvent = (env, body) => (CLIENT_CODES.has(body && body.code) ? count(env, "client", body.code) : null);

export async function adminApi(env, user, path, method, body, url, json) {
  if (!user || !isAdmin(env, user.email)) return json(403, { error: "not_admin" });
  const now = Date.now(), runTasks = countedTasks(env), inRuns = runTasks.map(() => "?").join(",");
  if (path === "/api/admin/overview" && method === "GET") {
    const one = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).first()).n;
    return json(200, {
      users: await one("SELECT COUNT(*) AS n FROM users"),
      newThisWeek: await one("SELECT COUNT(*) AS n FROM users WHERE created_at >= ?", now - 7 * DAY),
      activeThisMonth: await one("SELECT COUNT(*) AS n FROM users WHERE last_seen >= ?", monthStart()),
      runsThisMonth: await one("SELECT COUNT(*) AS n FROM usage WHERE task IN (" + inRuns + ") AND created_at >= ?", ...runTasks, monthStart()),
      claudeCallsThisMonth: await one("SELECT COUNT(*) AS n FROM usage WHERE created_at >= ?", monthStart()),
      savedResumes: await one("SELECT COUNT(*) AS n FROM saved_resumes"),
      // Claude spend this month by step, from the usage Claude reported for each call. "priced" leaves out
      // calls still answering or stopped by the visitor (no cost recorded), so averages aren't pulled down.
      spend: (await env.DB.prepare("SELECT task, COUNT(*) AS calls, SUM(cost_micro > 0) AS priced, SUM(in_tokens) AS input, SUM(out_tokens) AS output, SUM(cost_micro) AS cost FROM usage WHERE created_at >= ? GROUP BY task ORDER BY cost DESC").bind(monthStart()).all()).results || [],
      // Today and the 13 days before it: 14 days.
      events: (await env.DB.prepare("SELECT day, kind, code, n FROM events WHERE day >= ? ORDER BY day DESC, kind, n DESC").bind(new Date(now - 13 * DAY).toISOString().slice(0, 10)).all()).results || []
    });
  }
  if (path === "/api/admin/users" && method === "GET") {
    const q = "%" + (url.searchParams.get("q") || "").toLowerCase().replace(/[%_]/g, "") + "%";
    const offset = Math.max(0, parseInt(url.searchParams.get("offset") || "0", 10) || 0);
    const rows = (await env.DB.prepare(
      `SELECT u.id, u.email, u.name, u.provider, u.plan, u.created_at, u.last_seen, u.cloud_save,
              (SELECT COUNT(*) FROM usage g WHERE g.user_id = u.id AND g.task IN (${inRuns}) AND g.created_at >= ?) AS runs,
              (SELECT COUNT(*) FROM saved_resumes r WHERE r.user_id = u.id) AS saved
       FROM users u
       WHERE lower(u.email) LIKE ? OR lower(u.name) LIKE ?
       ORDER BY u.last_seen DESC LIMIT 50 OFFSET ?`).bind(...runTasks, monthStart(), q, q, offset).all()).results || [];
    return json(200, { users: rows, offset });
  }
  // Problem reports from the site, newest first.
  if (path === "/api/admin/reports" && method === "GET") {
    const rows = (await env.DB.prepare("SELECT r.id, r.created_at, r.message, r.details, r.reply_to, r.status, u.email AS user_email, u.name AS user_name FROM reports r LEFT JOIN users u ON u.id = r.user_id ORDER BY r.created_at DESC LIMIT 50").all()).results || [];
    return json(200, { reports: rows });
  }
  if (path === "/api/admin/report" && method === "POST") {
    if (!["new", "done"].includes(body.status)) return json(400, { error: "bad_status" });
    await env.DB.prepare("UPDATE reports SET status = ? WHERE id = ?").bind(body.status, parseInt(body.id, 10) || 0).run();
    return json(200, { ok: true });
  }
  if (path === "/api/admin/user" && method === "POST") {
    const id = String(body.id || "");
    const u = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
    if (!u) return json(404, { error: "not_found" });
    switch (body.action) {
      case "plan": if (!["free", "unlimited"].includes(body.value)) return json(400, { error: "bad_plan" }); await env.DB.prepare("UPDATE users SET plan = ? WHERE id = ?").bind(body.value, id).run(); break;
      // A name that got through but shouldn't have: clear it, and the person is asked for it again.
      case "clearname": await env.DB.prepare("UPDATE users SET name = '' WHERE id = ?").bind(id).run(); break;
      case "delete":
        if (id === user.id) return json(400, { error: "cant_delete_self" });
        await deleteAccount(env, u); break;
      default: return json(400, { error: "bad_action" });
    }
    return json(200, { ok: true });
  }
  return json(404, { error: "not_found" });
}
