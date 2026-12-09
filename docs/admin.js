import { API_BASE } from "./config.js";

const $ = id => document.getElementById(id);
const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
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
  const tiles = [["People", o.users], ["New this week", o.newThisWeek], ["Active this month", o.activeThisMonth], ["Tailored resumes this month", o.runsThisMonth], ["Claude calls this month", o.claudeCallsThisMonth], ["Published sites", o.sitesPublished], ["Site subscribers", o.siteSubscribers]];
  $("tiles").innerHTML = tiles.map(([k, v]) => '<div class="tile"><b>' + h(v) + "</b><span>" + h(k) + "</span></div>").join("");
  $("events").innerHTML = o.events.length ? "<thead><tr><th>Day</th><th>Kind</th><th>What</th><th class='num'>Count</th></tr></thead><tbody>" + o.events.map(e => "<tr" + (e.kind !== "use" ? " class='bad'" : "") + "><td>" + h(e.day) + "</td><td>" + h(e.kind) + "</td><td>" + h(e.code) + "</td><td class='num'>" + h(e.n) + "</td></tr>").join("") + "</tbody>" : "<tbody><tr><td>Nothing recorded yet.</td></tr></tbody>";
  $("overview").hidden = false;
}

function userRow(u) {
  const site = u.site_until > Date.now() ? "Subscribed to " + date(u.site_until) : "No subscription";
  const pub = u.slug ? (u.published ? "Published at /s/" + u.slug : "Not published (/s/" + u.slug + ")") : "No site";
  return '<div class="person" data-id="' + h(u.id) + '"><div><b>' + h(u.name || "(no name)") + "</b> <span class='dim'>" + h(u.email) + " via " + h(u.provider) + "</span></div>" +
    "<div class='dim small'>Plan: " + h(u.plan) + ". Tailored this month: " + h(u.runs) + ". Joined " + h(date(u.created_at)) + ", last seen " + h(date(u.last_seen)) + ". " + h(site) + ". " + h(pub) + "." + (u.cloud_save ? "" : " Profile not remembered.") + "</div>" +
    "<div class='row'>" +
    "<button class='btn' data-act='grant_site' type='button'>Give a year of site</button>" +
    (u.site_until > Date.now() ? "<button class='btn' data-act='revoke_site' type='button'>End site subscription</button>" : "") +
    (u.plan === "unlimited" ? "<button class='btn' data-act='plan' data-val='free' type='button'>Make free</button>" : "<button class='btn' data-act='plan' data-val='unlimited' type='button'>Make unlimited</button>") +
    (u.published ? "<button class='btn' data-act='unpublish' type='button'>Unpublish site</button>" : "") +
    "<button class='btn danger' data-act='delete' type='button'>Delete</button></div></div>";
}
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
  if (["delete", "revoke_site"].includes(act) && !b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "Press again to confirm"; return; }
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
    await loadOverview(); await loadUsers(false);
  } catch { $("who").innerHTML = 'Your sign-in expired. Sign in again on <a href="./">the tool</a>.'; }
})();
