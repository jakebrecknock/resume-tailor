import { h } from "./html.js";
import { API_BASE } from "./config.js";

const $ = id => document.getElementById(id);
let token = null; try { token = localStorage.getItem("resumeTailor.token"); } catch {}
const date = ms => (ms ? new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");
let offset = 0;

async function api(path, opts = {}) {
  const res = await fetch(API_BASE + path, { method: opts.method || "GET", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw data;
  return data;
}
const msg = t => { $("sbMsg").textContent = t; };

async function loadOverview() {
  const o = await api("/api/admin/overview");
  const tiles = [["People", o.users], ["New in the last 7 days", o.newThisWeek], ["Active this month", o.activeThisMonth], ["Tailored resumes this month", o.runsThisMonth], ["Claude calls this month", o.claudeCallsThisMonth], ["Saved resumes", o.savedResumes]];
  const usd = micro => "$" + ((micro || 0) / 1e6).toFixed(micro && micro < 1e5 ? 3 : 2);
  const sp = o.spend || [], total = sp.reduce((t, r) => t + (r.cost || 0), 0), by = k => (sp.find(r => r.task === k) || {});
  // A tailored resume is one gap report plus one tailoring: the average of each, since many gap reports are never tailored.
  const avg = r => r.priced ? (r.cost || 0) / r.priced : 0, perResume = avg(by("tailor")) ? avg(by("gap")) + avg(by("tailor")) : 0;
  tiles.push(["Claude spend this month", usd(total)], ["Per tailored resume (gap + tailor)", perResume ? usd(perResume) : "None yet"]);
  $("spend").innerHTML = sp.length ? "<thead><tr><th>Step</th><th class='num'>Calls</th><th class='num'>Input tokens</th><th class='num'>Output tokens</th><th class='num'>Cost</th><th class='num'>Per call</th></tr></thead><tbody>" +
    sp.map(r => "<tr><td>" + h(r.task) + "</td><td class='num'>" + h(r.calls) + "</td><td class='num'>" + h((r.input || 0).toLocaleString()) + "</td><td class='num'>" + h((r.output || 0).toLocaleString()) + "</td><td class='num'>" + h(usd(r.cost)) + "</td><td class='num'>" + h(usd(avg(r))) + "</td></tr>").join("") + "</tbody>" : "<tbody><tr><td>No Claude calls this month.</td></tr></tbody>";
  $("tiles").innerHTML = tiles.map(([k, v]) => '<div class="tile"><b>' + h(v) + "</b><span>" + h(k) + "</span></div>").join("");
  $("events").innerHTML = o.events.length ? "<thead><tr><th>Day</th><th>Kind</th><th>What</th><th class='num'>Count</th></tr></thead><tbody>" + o.events.map(e => "<tr" + (e.kind !== "use" ? " class='bad'" : "") + "><td>" + h(e.day) + "</td><td>" + h(e.kind) + "</td><td>" + h(e.code) + "</td><td class='num'>" + h(e.n) + "</td></tr>").join("") + "</tbody>" : "<tbody><tr><td>Nothing recorded yet.</td></tr></tbody>";
  $("overview").hidden = false;
}

function userRow(u) {
  return '<div class="person" data-id="' + h(u.id) + '"><div><b>' + (u.name ? h(u.name) : "<span class='dim'>No name yet</span>") + "</b> <span class='dim'>" + (u.provider === "anon" ? "Anonymous, no email" : h(u.email) + " via " + h(u.provider)) + "</span></div>" +
    "<div class='dim small'>Plan: " + h(u.plan) + ". Tailored this month: " + h(u.runs) + ". Joined " + h(date(u.created_at)) + ", last seen " + h(date(u.last_seen)) + ". Saved resumes: " + h(u.saved) + "." + (u.cloud_save ? "" : " Profile not remembered.") + "</div>" +
    "<div class='row'>" +
    (u.plan === "unlimited" ? "<button class='btn' data-act='plan' data-val='free' type='button'>Make free</button>" : "<button class='btn' data-act='plan' data-val='unlimited' type='button'>Make unlimited</button>") +
    (u.name ? "<button class='btn' data-act='clearname' type='button'>Clear name</button>" : "") +
    "<button class='btn danger' data-act='delete' type='button'>Delete</button></div></div>";
}
async function loadReports() {
  const r = await api("/api/admin/reports");
  $("reports").innerHTML = r.reports.length ? r.reports.map(x => '<div class="person" data-rid="' + h(x.id) + '"><div><b>' + (x.status === "done" ? "Done" : "New") + "</b> <span class='dim'>" + h(date(x.created_at)) + (x.user_email || x.user_name ? ", from " + h(x.user_email || x.user_name) : ", not signed in") + (x.reply_to ? ", reply to " + h(x.reply_to) : "") + "</span></div>" +
    '<p style="white-space:pre-wrap;margin:6px 0">' + h(x.message) + "</p>" + (x.details ? "<div class='dim small'>" + h(x.details) + "</div>" : "") +
    "<div class='row'><button class='btn' type='button' data-rstatus='" + (x.status === "done" ? "new" : "done") + "'>" + (x.status === "done" ? "Mark as new" : "Mark as done") + "</button></div></div>").join("") : "<p class='dim'>No reports yet.</p>";
  $("reportsBox").hidden = false;
}
$("reports").addEventListener("click", async e => {
  const b = e.target.closest("[data-rstatus]"); if (!b) return;
  b.disabled = true;
  try { await api("/api/admin/report", { method: "POST", body: { id: b.closest("[data-rid]").dataset.rid, status: b.dataset.rstatus } }); await loadReports(); } catch { msg("That didn't work."); b.disabled = false; }
});
async function loadUsers(more) {
  if (!more) offset = 0;
  const r = await api("/api/admin/users?q=" + encodeURIComponent($("q").value.trim()) + "&offset=" + offset);
  const html = r.users.map(userRow).join("");
  $("users").innerHTML = more ? $("users").innerHTML + html : (html || "<p class='dim'>No one found.</p>");
  $("more").hidden = r.users.length < 50;
  offset += r.users.length;
  $("people").hidden = false;
}

$("searchForm").addEventListener("submit", e => { e.preventDefault(); loadUsers(false).catch(() => msg("Couldn't search.")); });
$("more").addEventListener("click", () => loadUsers(true));
$("users").addEventListener("click", async e => {
  const b = e.target.closest("button[data-act]"); if (!b) return;
  const id = b.closest(".person").dataset.id, act = b.dataset.act;
  if ((act === "delete" || act === "clearname") && !b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "Press again to confirm"; return; }
  b.disabled = true;
  try { await api("/api/admin/user", { method: "POST", body: { id, action: act, value: b.dataset.val } }); msg("Done."); await loadUsers(false); await loadOverview(); }
  catch (er) { msg(er.error === "cant_delete_self" ? "You can't delete your own account here." : "That didn't work."); b.disabled = false; }
});

(async () => {
  if (!token) { $("who").innerHTML = 'Sign in on <a href="./">the tool</a> with an admin email first.'; return; }
  try {
    const me = await api("/api/me");
    if (!me.user.admin) { $("who").textContent = "This account isn't an admin. Admins are the emails in ADMIN_EMAILS in the Worker settings."; return; }
    $("who").textContent = "Signed in as " + me.user.email + ".";
    await loadOverview(); await loadReports(); await loadUsers(false);
  } catch { $("who").innerHTML = 'Your sign-in expired. Sign in again on <a href="./">the tool</a>.'; }
})();
