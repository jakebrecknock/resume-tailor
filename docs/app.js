import { buildTex, estLines, BUDGET } from "./latex.js";
import { enforce, norm } from "./rules.js";
import { parsePartial, parseFinal } from "./partial-json.js";
import { checkExtraction, checkTailored, checkGap, flaggedTerms, reconcileGap } from "./checks.js";
import { compareResumes } from "./compare.js";
import { buildSite, THEMES, DEFAULT_SHOW } from "./site.js";
import { mountEditor, tidy } from "./editor.js";
import { API_BASE } from "./config.js";

/* ================= state ================= */
// The record (resume, verified skills, added experience, confirmed details) is the core of the tool.
// It lives in this browser, and for signed-in users with "Remember my profile" on, on the server too.
const KEY = "resumeTailor.v1", TOKEN = "resumeTailor.token";
const blank = () => ({ step: 1, major: "", text: "", resume: null, groups: null, checks: {}, verified: [], bank: [], facts: [], job: "", gap: null, answers: {}, strong: {}, result: null, site: null, profileAt: 0, history: [] });
let S = blank();
try { const raw = localStorage.getItem(KEY); if (raw) S = { ...blank(), ...JSON.parse(raw) }; } catch {}
const $ = id => document.getElementById(id);
const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const J = o => JSON.stringify(o);
let config = { providers: [], requireLogin: false, accounts: false, claude: false };
let me = null; // { user, usage, sitePrice }
let token = null; try { token = localStorage.getItem(TOKEN); } catch {}

let pushTimer = null;
function save(profileChanged) {
  if (profileChanged) S.profileAt = Date.now();
  try { localStorage.setItem(KEY, J(S)); } catch {}
  if (profileChanged && me && me.user.cloudSave) { clearTimeout(pushTimer); pushTimer = setTimeout(pushProfile, 800); }
}

/* ================= server calls ================= */
const ERR = {
  not_configured: "Claude isn't connected to this site yet. Check back soon.",
  login_required: "Sign in to use this step. It's free.",
  quota_exceeded: "You've used this month's free tailored resumes.",
  daily_limit: "You've hit today's limit. Try again tomorrow.",
  bad_key: "The site's Claude connection isn't working right now. Try again later.",
  busy: "Claude is busy right now. Try again in a minute.",
  rate_limited: "Too many requests at once. Wait a minute, then try again.",
  too_large: "That's too much text. Try a shorter resume or posting.",
  invalid_json: "Claude's answer came back in the wrong format. Press the button to try again.",
  truncated: "Claude's answer was cut off. Press the button to try again.",
  offline: "Couldn't reach the server. Check your connection and try again.",
  upstream_error: "Something went wrong reaching Claude. Try again."
};
const authHeaders = () => (token ? { Authorization: "Bearer " + token } : {});
async function api(path, { method = "GET", body } = {}) {
  let res;
  try { res = await fetch(API_BASE + path, { method, headers: { "Content-Type": "application/json", ...authHeaders() }, body: body === undefined ? undefined : J(body) }); }
  catch { throw { code: "offline" }; }
  let data = {}; try { data = await res.json(); } catch {}
  if (res.status === 401 && token) signedOut();
  if (!res.ok) throw { code: data.error || "upstream_error", ...data };
  return data;
}
// Anonymous error counts: only the kind of error is sent, nothing about the person or their resume.
const reported = new Set();
function report(code) {
  if (!code || reported.has(code) || /YOUR-SUBDOMAIN/.test(API_BASE)) return;
  reported.add(code);
  try { fetch(API_BASE + "/api/event", { method: "POST", body: J({ code }), keepalive: true }).catch(() => {}); } catch {}
}
window.addEventListener("error", () => report("page_error"));
function failText(e) {
  if (e && e.code === "quota_exceeded" && e.resetsAt) return ERR.quota_exceeded + " They reset on " + new Date(e.resetsAt).toLocaleDateString(undefined, { month: "long", day: "numeric", timeZone: "UTC" }) + ".";
  return ERR[e && e.code] || ERR.upstream_error;
}

// Streams Claude's reply; onText gets the whole text so far for the live preview.
async function callClaude(task, data, { stopBtn, statusEl, label, onText }) {
  if (config.requireLogin && !me) { statusEl.className = "status err"; statusEl.textContent = ERR.login_required; openAccount(); return null; }
  const ctl = new AbortController();
  stopBtn.hidden = false; stopBtn.onclick = () => ctl.abort();
  statusEl.className = "status"; statusEl.textContent = label;
  document.querySelector(".led").classList.add("busy");
  const t0 = Date.now();
  const tick = setInterval(() => { statusEl.textContent = label + " " + Math.round((Date.now() - t0) / 1000) + " s"; }, 1000);
  let text = "", stop = "";
  try {
    let res;
    try { res = await fetch(API_BASE + "/api/claude", { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: J({ task, data }), signal: ctl.signal }); }
    catch (e) { throw { code: e.name === "AbortError" ? "cancelled" : "offline" }; }
    if (!res.ok) { let b = {}; try { b = await res.json(); } catch {} if (res.status === 401) { signedOut(); openAccount(); } throw { code: b.error || "upstream_error", ...b }; }
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        let ev; try { ev = JSON.parse(line.slice(5)); } catch { continue; }
        if (ev.type === "content_block_delta" && ev.delta && ev.delta.type === "text_delta") { text += ev.delta.text; if (onText) onText(text); }
        else if (ev.type === "message_delta" && ev.delta) stop = ev.delta.stop_reason || stop;
        else if (ev.type === "error") throw { code: ev.error && ev.error.type === "overloaded_error" ? "busy" : "upstream_error" };
      }
    }
    if (stop === "max_tokens") throw { code: "truncated" };
    const out = parseFinal(text);
    if (!out) throw { code: "invalid_json" };
    return out;
  } catch (e) {
    statusEl.className = "status err";
    statusEl.textContent = e && e.code === "cancelled" ? "Stopped." : failText(e);
    if (e && ["invalid_json", "truncated", "offline", "upstream_error", "busy"].includes(e.code)) report(e.code);
    return null;
  } finally { clearInterval(tick); if (onText && onText.cancel) onText.cancel(); stopBtn.hidden = true; document.querySelector(".led").classList.remove("busy"); if (me) refreshMe(); }
}

async function compilePdf(resume) {
  const res = await fetch(API_BASE + "/api/pdf", { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: J({ resume }) });
  if (!res.ok) { let b = {}; try { b = await res.json(); } catch {} throw { code: b.error || "compile_failed" }; }
  return await res.blob();
}
const okResume = r => r && typeof r === "object" && Array.isArray(r.sections) && typeof r.name === "string";

/* ================= accounts ================= */
async function refreshMe() {
  if (!token) { me = null; renderAccount(); return; }
  try { me = await api("/api/me"); } catch (e) { if (e.code === "login_required") signedOut(); }
  renderAccount();
}
function signedOut() { token = null; me = null; try { localStorage.removeItem(TOKEN); } catch {} renderAccount(); }
async function pushProfile() {
  if (!me || !me.user.cloudSave) return;
  try { await api("/api/me/data", { method: "PUT", body: { resume: S.resume, verified: S.verified, bank: S.bank, facts: S.facts } }); } catch {}
}
async function pullProfile() {
  try {
    const d = await api("/api/me/data");
    const localEmpty = !S.resume && !S.verified.length && !S.bank.length;
    if (d.updatedAt && (localEmpty || d.updatedAt > (S.profileAt || 0))) {
      if (d.resume) S.resume = d.resume;
      S.verified = d.verified || []; S.bank = d.bank || []; S.facts = d.facts || [];
      for (const v of S.verified) S.checks[v.skill] = { on: true, ev: v.where };
      S.profileAt = d.updatedAt; save(false);
      setMsg("Loaded your saved profile.");
      go(S.step, { replace: true });
    } else if (!localEmpty) pushProfile();
  } catch {}
  await pullResumes();
}
// Resumes made on any device: the newest copy of each wins; ones only in this browser are uploaded.
async function pullResumes() {
  if (!me || !me.user.cloudSave) return;
  try {
    const d = await api("/api/me/resumes");
    const byId = new Map((S.history || []).map(x => [x.id, x]));
    const server = new Set();
    for (const it of d.items || []) { server.add(it.id); const mine = byId.get(it.id); if (!mine || (it.updated || it.at || 0) >= (mine.updated || mine.at || 0)) byId.set(it.id, { ...(mine || {}), ...it }); }
    S.history = [...byId.values()].sort((a, b) => (b.updated || b.at || 0) - (a.updated || a.at || 0)).slice(0, HISTORY_MAX);
    save(false);
    for (const it of S.history) if (!server.has(it.id)) pushResume(it);
    if (S.step === 0) renderHome();
  } catch {}
}
async function pushResume(it) {
  if (!me || !me.user.cloudSave || !it) return;
  const { job, ...rest } = it; // the posting stays in this browser
  try { await api("/api/me/resumes/" + encodeURIComponent(it.id), { method: "PUT", body: { item: rest } }); } catch {}
}
async function handleLoginReturn() {
  const m = location.hash.match(/^#login=([A-Za-z0-9_-]+)/), err = location.hash.match(/^#login_error=(\w+)/);
  if (!m && !err) return;
  history.replaceState(null, "", location.pathname + location.search);
  if (err) { setMsg(err[1] === "cancelled" ? "Sign-in was cancelled." : err[1] === "unverified" ? "That account's email isn't verified. Verify it, then try again." : "Sign-in didn't work. Try again.", true); return; }
  try { const r = await api("/auth/exchange", { method: "POST", body: { code: m[1] } }); token = r.token; try { localStorage.setItem(TOKEN, token); } catch {} await refreshMe(); setMsg("Signed in. Your profile will be remembered."); await pullProfile(); }
  catch { setMsg("Sign-in didn't finish. Try again.", true); }
}
const loginUrl = id => API_BASE + "/auth/login?provider=" + encodeURIComponent(id) + "&return=" + encodeURIComponent(location.origin + location.pathname);
function openAccount() { renderAccount(); const d = $("acct"); if (!d.open) d.showModal(); }
$("acctBtn").addEventListener("click", openAccount);
$("acctClose").addEventListener("click", () => $("acct").close());
// Email sign-in: send a code, then trade it for a session. emailFlow survives re-renders.
let emailFlow = null;
const EMAIL_ERR = {
  bad_email: "Enter a full email address, like name@example.com.",
  wait: "A code was just sent. Wait a minute before asking for another.",
  too_many_codes: "Too many codes for this address. Try again in an hour, or use another way to sign in.",
  email_limit: "The site has sent all the sign-in emails it can today. Try again tomorrow, or use another way to sign in.",
  email_failed: "The code email couldn't be sent. Check the address and try again.",
  email_unavailable: "Email sign-in isn't available right now. Use another way to sign in.",
  code_expired: "That code has expired. Send a new one.",
  too_many_tries: "Too many wrong codes. Send a new one.",
  rate_limited: ERR.rate_limited, offline: ERR.offline
};
function emailMsg(text, bad) { const m = $("emailMsg"); if (m) { m.className = "status" + (bad ? " err" : ""); m.textContent = text; } }
async function sendCode(email) {
  try { await api("/auth/email/start", { method: "POST", body: { email } }); emailFlow = { email }; return true; }
  catch (e) { emailMsg(e.code === "wait" && e.retryIn ? "A code was just sent. Wait " + e.retryIn + " seconds before asking for another." : EMAIL_ERR[e.code] || "The code couldn't be sent. Try again.", true); return false; }
}
function wireEmail() {
  const ef = $("emailForm"), cf = $("codeForm");
  if (ef) {
    const inp = $("emailIn"); try { inp.value = localStorage.getItem("resumeTailor.email") || ""; } catch {}
    ef.onsubmit = async e => {
      e.preventDefault();
      const email = inp.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { emailMsg(EMAIL_ERR.bad_email, true); inp.focus(); return; }
      $("emailSend").disabled = true; emailMsg("Sending...");
      if (await sendCode(email)) { try { localStorage.setItem("resumeTailor.email", email); } catch {} renderAccount(); $("codeIn").focus(); emailMsg("Code sent."); }
      else $("emailSend").disabled = false;
    };
  }
  if (cf) {
    const inp = $("codeIn");
    inp.oninput = () => { const d = inp.value.replace(/\D/g, "").slice(0, 6); if (inp.value !== d) inp.value = d; if (d.length === 6) cf.requestSubmit(); };
    cf.onsubmit = async e => {
      e.preventDefault();
      const code = inp.value.replace(/\D/g, "");
      if (code.length !== 6) { emailMsg("Enter the 6-digit code from the email.", true); return; }
      $("codeGo").disabled = true; emailMsg("Checking...");
      try {
        const r = await api("/auth/email/verify", { method: "POST", body: { email: emailFlow.email, code } });
        token = r.token; try { localStorage.setItem(TOKEN, token); } catch {}
        emailFlow = null; await refreshMe(); $("acct").close(); setMsg("Signed in. Your profile will be remembered."); await pullProfile();
      } catch (er) {
        $("codeGo").disabled = false; inp.select();
        emailMsg(er.code === "wrong_code" ? "That code isn't right." + (er.left ? " " + er.left + (er.left === 1 ? " try" : " tries") + " left." : "") : EMAIL_ERR[er.code] || "Sign-in didn't work. Try again.", true);
      }
    };
    $("codeResend").onclick = async () => { emailMsg("Sending..."); if (await sendCode(emailFlow.email)) { emailMsg("New code sent. The old one no longer works."); inp.value = ""; inp.focus(); } };
    $("codeBack").onclick = () => { emailFlow = null; renderAccount(); $("emailIn").focus(); };
  }
}
function renderAccount() {
  $("acctBtn").textContent = me ? (me.user.name || me.user.email || "Account").split(" ")[0] : "Sign in";
  const b = $("acctBody");
  if (!me) {
    const intro = "<p>Sign in so the tool remembers your record (resume, skills, experience and confirmed details) and builds on it every time. It's free" + (config.freeRuns ? ", with " + h(config.freeRuns) + " tailored resumes a month" : "") + ".</p>";
    const oauth = config.providers.map(p => '<a class="btn' + (config.emailLogin ? "" : " btn-solid") + '" href="' + h(loginUrl(p.id)) + '">Continue with ' + h(p.label) + "</a>").join("");
    let form = "";
    if (config.emailLogin && !emailFlow) form =
      '<form class="email-form" id="emailForm" novalidate><label class="f" for="emailIn">Email</label>' +
      '<div class="email-row"><input type="email" id="emailIn" autocomplete="email" inputmode="email" spellcheck="false" placeholder="name@example.com" required>' +
      '<button class="btn btn-solid" type="submit" id="emailSend">Send code</button></div>' +
      "<p class='dim small'>New here? This makes your account. We'll email you a 6-digit code; there's no password to remember.</p></form>";
    else if (config.emailLogin) form =
      '<form class="email-form" id="codeForm" novalidate><p>We sent a 6-digit code to <b>' + h(emailFlow.email) + "</b>. It works for 10 minutes. Check spam if it isn't there.</p>" +
      '<label class="f" for="codeIn">Code</label><div class="email-row"><input type="text" id="codeIn" class="code-in" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]*" maxlength="7" placeholder="123456" required>' +
      '<button class="btn btn-solid" type="submit" id="codeGo">Sign in</button></div>' +
      '<div class="row"><button class="linkish" type="button" id="codeResend">Send a new code</button><button class="linkish" type="button" id="codeBack">Use a different email</button></div></form>';
    const methods = form ? form + (oauth ? '<p class="or">or</p><div class="row oauth">' + oauth + "</div>" : "") : oauth ? '<div class="row">' + oauth + "</div>" : '<p class="dim">Sign-in isn\'t set up on this site yet.</p>';
    b.innerHTML = intro + methods + '<p class="status" id="emailMsg" role="status" aria-live="polite"></p>' +
      '<p class="dim small">By signing in you agree to the <a href="terms.html">Terms</a> and <a href="privacy.html">Privacy Policy</a>. Signing in with Google or GitHub using the same email reaches the same account. Your profile is remembered on the server; you can turn that off or delete everything at any time.</p>';
    wireEmail();
    return;
  }
  const u = me.user, use = me.usage;
  const pct = use.limit ? Math.min(100, Math.round((use.used / use.limit) * 100)) : 0;
  const METHOD = { email: "Email code", google: "Google", github: "GitHub" };
  b.innerHTML = "<p><b>" + h(u.name || u.email || "Signed in") + "</b><br><span class='dim'>" + (u.name ? h(u.email) + "<br>" : "") + "Signs in with " + h((u.methods || [u.provider]).map(m => METHOD[m] || m).join(", ")) + "</span></p>" +
    (use.limit ? "<p>Tailored resumes this month: <b>" + use.used + " of " + use.limit + "</b></p><div class='meter' aria-hidden='true'><span style='width:" + pct + "%'></span></div><p class='dim small'>Resets " + h(new Date(use.resetsAt).toLocaleDateString(undefined, { month: "long", day: "numeric", timeZone: "UTC" })) + ".</p>" : "<p>Plan: <b>unlimited</b></p>") +
    "<label class='toggle'><input type='checkbox' id='cloudSave'" + (u.cloudSave ? " checked" : "") + "><span><b>Remember my profile</b><br><span class='dim small'>Keeps your resume, verified skills, added experience and confirmed details on your account so every resume builds on them, on any device. Turning this off deletes them from the server.</span></span></label>" +
    "<div class='row'><button class='btn' id='exportBtn' type='button'>Download my data</button><button class='btn' id='logoutBtn' type='button'>Sign out</button>" + (u.admin ? "<a class='btn' href='admin.html'>Admin</a>" : "") + "</div>" +
    "<p style='margin-top:22px'><button class='linkish danger' id='deleteBtn' type='button'>Delete my account</button></p>";
  $("cloudSave").onchange = async e => {
    try { me = await api("/api/me", { method: "PATCH", body: { cloudSave: e.target.checked } }); if (e.target.checked) await pushProfile(); setMsg(e.target.checked ? "Your profile will be remembered." : "Your saved profile was deleted from the server."); }
    catch (er) { setMsg(failText(er), true); }
    renderAccount();
  };
  $("exportBtn").onclick = async () => { try { const d = await api("/api/me/export"); saveBlob(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" }), "resume-tailor-data.json"); } catch (er) { setMsg(failText(er), true); } };
  $("logoutBtn").onclick = async () => { try { await api("/auth/logout", { method: "POST" }); } catch {} signedOut(); setMsg("Signed out. This browser still has your work; use Clear this browser's data to remove it."); $("acct").close(); };
  $("deleteBtn").onclick = async e => {
    const btn = e.target;
    if (!btn.dataset.sure) { btn.dataset.sure = "1"; btn.textContent = "Press again to delete your account and everything saved with it"; return; }
    try { await api("/api/me", { method: "DELETE" }); signedOut(); setMsg("Your account and saved data were deleted."); $("acct").close(); } catch (er) { setMsg(failText(er), true); }
  };
}

/* ================= preview ================= */
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function marked(text, marks) {
  if (!marks || !marks.length) return h(text);
  const re = new RegExp("(" + marks.map(m => reEsc(m.term)).join("|") + ")", "gi");
  return String(text).split(re).map((part, i) => { if (i % 2 === 0) return h(part); const m = marks.find(x => x.term.toLowerCase() === part.toLowerCase()); return '<mark class="flag ' + (m ? m.level : "") + '">' + h(part) + "</mark>"; }).join("");
}
function sheetHTML(r, marks) {
  if (!r) return '<div class="empty">Your resume prints here once Claude reads it.</div>';
  let o = '<p class="nm">' + h(r.name) + '</p><p class="ct">' + (r.contact || []).filter(Boolean).map(c => h(c.text)).join(" | ") + "</p>";
  for (const s of (r.sections || []).filter(Boolean)) {
    o += "<h4>" + h(s.title) + "</h4>";
    if (s.kind === "skills") { for (const x of (s.rows || []).filter(Boolean)) o += '<div class="sk"><b>' + h(x.label) + "</b>: " + (x.items || []).map(i => marked(i, marks)).join(", ") + "</div>"; continue; }
    for (const e of (s.entries || []).filter(Boolean)) {
      if (s.kind === "projects") o += '<div class="e"><div class="r"><div><b>' + h(e.heading) + "</b>" + (e.subheading ? " | <i>" + h(e.subheading) + "</i>" : "") + (e.tools ? " | <i>" + h(e.tools) + "</i>" : "") + "</div><span>" + h(e.date) + "</span></div>";
      else o += '<div class="e"><div class="r"><b>' + h(e.heading) + "</b><span>" + h(e.date) + '</span></div><div class="r"><i>' + h(e.subheading) + "</i><span><i>" + h(e.location) + "</i></span></div>";
      const b = (e.bullets || []).filter(x => typeof x === "string");
      if (b.length) o += "<ul>" + b.map(x => "<li>" + marked(x, marks) + "</li>").join("") + "</ul>";
      o += "</div>";
    }
  }
  return o;
}
function showView(which) { $("sheet").hidden = which !== "sheet"; $("pdfv").hidden = which !== "pdf"; $("sitebox").hidden = which !== "site"; }
function showSheet(r, label, live, marks) {
  showView("sheet");
  $("sheet").innerHTML = sheetHTML(r, marks);
  $("sheet").classList.toggle("live", !!live);
  $("sheetLabel").textContent = label || "Preview";
  if (live) { $("fit").textContent = "Filling in as Claude writes..."; const sh = $("sheet"); sh.scrollTop = sh.scrollHeight; return; }
  if (marks && marks.length) { $("fit").textContent = "Highlighted: words to check."; return; }
  $("fit").textContent = r ? (estLines(r) <= BUDGET ? "Estimated to fit on one page." : "Estimated to run past one page.") : "";
}
function livePreview(pick, label) {
  let last = 0, timer = null, latest = "";
  const draw = () => { timer = null; last = Date.now(); const p = parsePartial(latest); const r = p && pick(p); if (r && typeof r === "object") showSheet(r, label, true); };
  let done = false;
  const fn = text => { if (done) return; latest = text; if (timer) return; timer = setTimeout(draw, Math.max(0, 250 - (Date.now() - last))); };
  // Called when the answer is complete, so a late partial draw can't replace the finished page.
  fn.cancel = () => { done = true; clearTimeout(timer); timer = null; };
  return fn;
}
function findingsHTML(list, title) {
  if (!list.length) return "";
  const name = { error: "Probably wrong", check: "Check this", style: "Wording" };
  return '<div class="findings"><h3>' + h(title) + "</h3>" + list.map(f => '<div class="finding ' + f.level + '"><span class="lvl">' + name[f.level] + " · " + h(f.where) + "</span><div>" + h(f.msg) + "</div>" + (f.text && f.text !== f.term ? "<q>" + h(f.text) + "</q>" : "") + "</div>").join("") + "</div>";
}

/* ================= pdf.js ================= */
let pdfLoading = null;
function loadPdfJs() {
  if (window.pdfjsLib) return Promise.resolve();
  if (pdfLoading) return pdfLoading;
  const add = src => new Promise((ok, bad) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = bad; document.head.appendChild(s); });
  const base = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";
  pdfLoading = add(base + "pdf.min.js").then(() => add(base + "pdf.worker.min.js")).then(() => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.js"; });
  return pdfLoading;
}
async function showPdf(blob, label) {
  await loadPdfJs();
  const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
  const box = $("pdfv"); box.innerHTML = "";
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i), vp = page.getViewport({ scale: 2 });
    const c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;
    c.setAttribute("aria-label", "Page " + i + " of your resume PDF");
    box.appendChild(c);
    await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
  }
  showView("pdf"); $("sheet").classList.remove("live");
  $("sheetLabel").textContent = label;
  $("fit").textContent = doc.numPages === 1 ? "Compiled PDF: fits on one page." : "Compiled PDF: " + doc.numPages + " pages. Use Trim to one page.";
  return doc.numPages;
}
const saveBlob = (blob, name) => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
const fileBase = () => ((S.resume && S.resume.name ? S.resume.name.replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "_") : "") || "resume");
// Store-only .zip, for Overleaf's Upload Project and for the website.
function zipFiles(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = enc.encode(f.text);
    let c = -1; for (const b of data) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); } const crc = (c ^ -1) >>> 0;
    const hdr = isCentral => { const b = new DataView(new ArrayBuffer(isCentral ? 46 : 30)); let o = 0; const u32 = v => { b.setUint32(o, v, true); o += 4; }, u16 = v => { b.setUint16(o, v, true); o += 2; };
      u32(isCentral ? 0x02014b50 : 0x04034b50); if (isCentral) u16(20); u16(20); u16(0x0800); u16(0); u16(0); u16(0x21); u32(crc); u32(data.length); u32(data.length); u16(name.length); u16(0);
      if (isCentral) { u16(0); u16(0); u16(0); u32(0); u32(offset); } return new Uint8Array(b.buffer); };
    const loc = hdr(false); parts.push(loc, name, data); central.push(hdr(true), name);
    offset += loc.length + name.length + data.length;
  }
  const cenLen = central.reduce((a, x) => a + x.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cenLen, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: "application/zip" });
}

/* ================= steps ================= */
const NAMES = ["Resume", "Record", "Job", "Result", "Website"];
function canGo(n) { return n === 0 || n === 1 || (n === 2 && !!S.resume) || (n === 3 && !!S.resume && S.verified.length > 0) || (n === 4 && !!S.result) || (n === 5 && !!S.resume); }
// Steps are in the browser history, so Back and Forward move between them.
function go(n, opt = {}) {
  if (!canGo(n)) return;
  const moved = S.step !== n;
  S.step = n; save(false);
  if (!opt.fromHistory && !/^#login/.test(location.hash)) {
    const hash = n === 0 ? "#home" : "#step-" + n;
    try { if (moved && !opt.replace) history.pushState({ step: n }, "", hash); else history.replaceState({ step: n }, "", hash); } catch {}
  }
  for (let i = 0; i <= 5; i++) $("p" + i).hidden = i !== n;
  const done = [!!S.resume, S.verified.length > 0, !!S.gap, !!S.result, !!(S.site && S.site.copy)];
  $("steps").innerHTML = '<li class="home-item"><button type="button" data-go="0"' + (n === 0 ? ' class="is-active" aria-current="page"' : "") + '><kbd>H</kbd>Home</button></li>' +
    NAMES.map((t, i) => '<li><button type="button" data-go="' + (i + 1) + '"' + (i + 1 === n ? ' class="is-active" aria-current="step"' : "") + (canGo(i + 1) ? "" : " disabled") + "><kbd>" + (i + 1) + "</kbd>" + t + (done[i] && i + 1 !== n ? '<span class="done" aria-label="done">ok</span>' : "") + "</button></li>").join("");
  if (n === 0) renderHome();
  if (n === 1) renderReadChecks();
  if (n === 2) { renderSkills(); renderBank(); }
  if (n === 3) renderGap();
  if (n === 4) renderResult();
  else if (n === 5) renderSite();
  else showSheet(S.resume, "Your resume");
  // When the person moved on, bring the new step's heading into view and give it focus.
  if (moved && !opt.replace) { const hd = $("p" + n).querySelector("h2"); if (hd.getBoundingClientRect().top < 0) hd.scrollIntoView({ block: "start" }); hd.focus({ preventScroll: true }); }
}
window.addEventListener("popstate", e => { const n = e.state ? e.state.step : (location.hash === "#home" ? 0 : null); if (n != null && canGo(n)) go(n, { fromHistory: true }); });
for (const id of ["homeLink", "titleLink"]) $(id).addEventListener("click", e => { e.preventDefault(); go(0); });
$("steps").addEventListener("click", e => { const b = e.target.closest("[data-go]"); if (b) go(+b.dataset.go); });

/* ================= home ================= */
// Past resumes (newest first) live in S.history; each one can be opened again in step 4.
const HISTORY_MAX = 30;
const newId = () => "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
function remember() {
  const R = S.result; if (!R) return;
  if (!R.id) { R.id = newId(); R.at = Date.now(); }
  const g = S.gap || {};
  const it = { id: R.id, at: R.at, updated: Date.now(), role: g.role || "", company: g.company || "", job: S.job || "", resume: R.resume, changes: R.changes, cut: R.cut, warnings: R.warnings, findings: R.findings, yes: R.yes, suggestions: R.suggestions, added: R.added, gap: g, answers: S.answers };
  S.history = [it, ...(S.history || []).filter(x => x.id !== it.id)].slice(0, HISTORY_MAX);
  save(false); pushResume(it);
}
function openPast(id) {
  const it = (S.history || []).find(x => x.id === id); if (!it) return;
  S.gap = it.gap || {}; S.answers = it.answers || {}; S.job = it.job || ""; S.strong = {};
  S.result = { id: it.id, at: it.at, resume: it.resume, changes: it.changes || [], cut: it.cut || [], warnings: it.warnings || [], findings: it.findings || [], yes: it.yes || [], suggestions: it.suggestions || [], added: it.added || [], pages: null };
  save(false); go(4);
}
async function deletePast(id) {
  S.history = (S.history || []).filter(x => x.id !== id);
  if (S.result && S.result.id === id) S.result = null;
  save(false); renderHome();
  if (me && me.user.cloudSave) { try { await api("/api/me/resumes/" + encodeURIComponent(id), { method: "DELETE" }); } catch {} }
  homeMsg("Deleted.");
}
const when = t => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
function homeMsg(t, bad) { $("s0").className = "status" + (bad ? " err" : ""); $("s0").textContent = t; }
function entryLabel(e) { return [e.heading, e.subheading].filter(Boolean).join(", "); }
function renderHome() {
  // What to do next, depending on how far the person has got.
  const acts = [];
  if (!S.resume) acts.push('<button class="btn btn-solid" type="button" data-home-go="1">Start with your resume</button>');
  else {
    acts.push('<button class="btn btn-solid" type="button" data-home-go="' + (S.verified.length ? 3 : 2) + '">Tailor for a new job</button>');
    acts.push('<button class="btn" type="button" data-home-go="1">Update your base resume</button>');
    acts.push('<button class="btn" type="button" data-home-go="5">Your website</button>');
  }
  $("homeActions").innerHTML = acts.join("");
  $("homeHint").textContent = S.resume ? "Everything you've made and everything the tool knows about you. Anything you add here is used the next time Claude writes a resume, only where it fits the job." : "Start by reading your resume. After that, this page keeps your resumes, skills and experience in one place.";

  // Past resumes
  const hist = S.history || [];
  $("pastList").innerHTML = hist.length ? '<ul class="past">' + hist.map(it => '<li class="past-row"><div class="past-main"><b>' + h(it.role || "Tailored resume") + "</b>" + (it.company ? '<span class="dim"> at ' + h(it.company) + "</span>" : "") + '<div class="dim small">Made ' + h(when(it.at)) + (it.updated && it.updated - it.at > 60000 ? ", edited " + h(when(it.updated)) : "") + '</div></div><div class="past-acts"><button class="btn" type="button" data-open="' + h(it.id) + '">Open</button><button class="btn" type="button" data-tex="' + h(it.id) + '">Download .tex</button><button class="linkish danger" type="button" data-del="' + h(it.id) + '">Delete</button></div></li>').join("") + "</ul>"
    : '<p class="dim small">' + (S.resume ? "None yet. Each resume you tailor for a job is kept here so you can open it again." : "Resumes you tailor will be kept here.") + "</p>";

  // Skills: the ones on the resume, then the ones you added (editable)
  const onRes = resumeSkills(), onSet = new Set(onRes.map(x => String(x).trim()));
  const added = Object.entries(S.checks).filter(([k, c]) => c.on && !onSet.has(k));
  $("hSkills").innerHTML = (onRes.length ? '<p class="small dim" style="margin:0 0 6px">On your resume</p><ul class="chips-ui">' + onRes.map(x => "<li>" + h(x) + "</li>").join("") + "</ul>" : "") +
    '<p class="small dim" style="margin:14px 0 6px">Added by you' + (added.length ? "" : ": none yet") + "</p>" +
    (added.length ? '<ul class="hlist">' + added.map(([k, c]) => '<li class="hrow"><b>' + h(k) + '</b><label class="sr" for="hw-' + h(k) + '">Where you used ' + h(k) + '</label><input type="text" id="hw-' + h(k) + '" data-hwhere="' + h(k) + '" value="' + h(c.ev || "") + '" placeholder="Optional: where"><button class="linkish danger" type="button" data-hskdel="' + h(k) + '" aria-label="Remove ' + h(k) + '">Remove</button></li>').join("") + "</ul>" : "");

  // Experience: entries on the resume (read-only here), then experience you added
  let ex = "";
  for (const sec of (S.resume && S.resume.sections) || []) {
    if (sec.kind === "skills" || !(sec.entries || []).length) continue;
    ex += '<p class="small dim" style="margin:12px 0 4px">' + h(sec.title) + " (on your resume)</p><ul class=\"hlist\">" + sec.entries.map(e => '<li class="hrow ro"><b>' + h(e.heading) + "</b>" + (e.subheading ? '<span class="dim">' + h(e.subheading) + "</span>" : "") + '<span class="dim small">' + h(e.date || "") + "</span></li>").join("") + "</ul>";
  }
  const KINDS = { experience: "Job or internship", projects: "Project", other: "Club, activity or research" };
  ex += '<p class="small dim" style="margin:14px 0 4px">Added by you' + (S.bank.length ? "" : ": none yet") + "</p>" + (S.bank.length ? '<ul class="hlist">' + S.bank.map((e, i) => '<li class="hrow bank-row"><div><b>' + h(e.heading) + "</b>" + (e.subheading ? '<span class="dim">, ' + h(e.subheading) + "</span>" : "") + '<div class="dim small">' + h([KINDS[e.kind], e.date, e.tools].filter(Boolean).join("; ")) + "</div>" + (e.bullets.length ? "<ul>" + e.bullets.map(b => "<li>" + h(b) + "</li>").join("") + "</ul>" : "") + '</div><button class="linkish danger" type="button" data-hbankdel="' + i + '" aria-label="Remove ' + h(e.heading) + '">Remove</button></li>').join("") + "</ul>" : "");
  $("hExp").innerHTML = S.resume || S.bank.length ? ex : '<p class="dim small">Read your resume first; its entries show up here.</p>';

  // Confirmed details
  $("hFacts").innerHTML = S.facts.length ? '<ul class="hlist">' + S.facts.map((f, i) => '<li class="hrow bank-row"><div><span class="dim small">' + h(f.about) + "</span><div>" + h(f.fact) + '</div></div><button class="linkish danger" type="button" data-hfactdel="' + i + '" aria-label="Remove this detail">Remove</button></li>').join("") + "</ul>" : '<p class="dim small">None yet. The gap report asks for these, or add one below.</p>';
  const opts = [...((S.resume && S.resume.sections) || []).filter(x => x.kind !== "skills").flatMap(x => (x.entries || []).map(entryLabel)), ...S.bank.map(entryLabel)].filter(Boolean);
  $("hFactAbout").innerHTML = opts.length ? opts.map(o => '<option value="' + h(o) + '">' + h(o) + "</option>").join("") : '<option value="">Add experience first</option>';
  $("hFactAdd").disabled = !opts.length;
}
$("homeActions").addEventListener("click", e => { const b = e.target.closest("[data-home-go]"); if (b) go(+b.dataset.homeGo); });
$("pastList").addEventListener("click", e => {
  const o = e.target.closest("[data-open]"), t = e.target.closest("[data-tex]"), d = e.target.closest("[data-del]");
  if (o) openPast(o.dataset.open);
  if (t) { const it = S.history.find(x => x.id === t.dataset.tex); if (it) saveBlob(new Blob([buildTex(tidy(JSON.parse(J(it.resume))))], { type: "application/x-tex" }), fileBase() + "_Resume" + (it.company ? "_" + it.company.replace(/[^A-Za-z0-9]+/g, "_") : "") + ".tex"); }
  if (d) { if (!d.dataset.sure) { d.dataset.sure = "1"; d.textContent = "Press again to delete"; return; } deletePast(d.dataset.del); }
});
$("hSkillAdd").addEventListener("click", () => {
  const k = $("hSkill").value.trim(), ev = $("hWhere").value.trim();
  if (!k) { homeMsg("Type the skill first.", true); $("hSkill").focus(); return; }
  S.checks[k] = { on: true, ev }; syncVerified(); save(true);
  $("hSkill").value = ""; $("hWhere").value = ""; renderHome(); homeMsg("Added " + k + " to your skills."); $("hSkill").focus();
});
$("hSkill").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); $("hSkillAdd").click(); } });
$("hWhere").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); $("hSkillAdd").click(); } });
$("hSkills").addEventListener("input", e => { const k = e.target.dataset.hwhere; if (k != null && S.checks[k]) { S.checks[k].ev = e.target.value; syncVerified(); save(true); } });
$("hSkills").addEventListener("click", e => { const b = e.target.closest("[data-hskdel]"); if (!b) return; const k = b.dataset.hskdel; if (S.checks[k]) S.checks[k].on = false; syncVerified(); save(true); renderHome(); homeMsg("Removed " + k + "."); });
$("hExp").addEventListener("click", e => { const b = e.target.closest("[data-hbankdel]"); if (!b) return; const [gone] = S.bank.splice(+b.dataset.hbankdel, 1); save(true); renderHome(); homeMsg("Removed " + (gone ? gone.heading : "it") + " from your record."); });
$("hFacts").addEventListener("click", e => { const b = e.target.closest("[data-hfactdel]"); if (!b) return; S.facts.splice(+b.dataset.hfactdel, 1); save(true); renderHome(); homeMsg("Removed the detail."); });
$("hkAdd").addEventListener("click", () => {
  const heading = $("hkHead").value.trim(), bullets = $("hkFacts").value.split("\n").map(x => x.replace(/^[\s•\-*]+/, "").trim()).filter(Boolean);
  if (!heading || !bullets.length) { homeMsg("Add a name and at least one thing you did.", true); return; }
  S.bank.push({ kind: $("hkKind").value, heading, subheading: $("hkSub").value.trim(), date: $("hkDate").value.trim(), location: $("hkLoc").value.trim(), tools: $("hkTools").value.trim(), bullets });
  for (const id of ["hkHead", "hkSub", "hkDate", "hkLoc", "hkTools", "hkFacts"]) $(id).value = "";
  $("hExpForm").open = false; save(true); renderHome(); homeMsg("Added " + heading + " to your record.");
});
$("hFactAdd").addEventListener("click", () => {
  const about = $("hFactAbout").value, fact = $("hFact").value.trim();
  if (!about || !fact) { homeMsg("Pick the entry and write the detail.", true); return; }
  if (!S.facts.some(f => f.about === about && f.fact === fact)) S.facts.push({ about, fact });
  $("hFact").value = ""; $("hFactForm").open = false; save(true); renderHome(); homeMsg("Added the detail.");
});

/* ================= step 1: resume ================= */
async function readPdf(file) {
  $("s1").className = "status"; $("s1").textContent = "Reading the PDF in your browser...";
  try {
    await loadPdfJs();
    const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
    let text = "";
    for (let i = 1; i <= doc.numPages; i++) {
      const tc = await (await doc.getPage(i)).getTextContent();
      for (const it of tc.items) text += it.str + (it.hasEOL ? "\n" : " ");
      text += "\n";
    }
    text = text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (text.length < 80) { $("s1").className = "status err"; $("s1").textContent = "This PDF has almost no readable text (it may be a scan). Paste your resume as text instead."; $("pasteBox").open = true; return; }
    S.text = text; $("paste").value = text; save(false);
    $("fileName").textContent = file.name + " read, " + doc.numPages + " page" + (doc.numPages > 1 ? "s" : "");
    $("s1").textContent = "PDF read. Press Read my resume.";
  } catch { report("pdf_read_failed"); $("s1").className = "status err"; $("s1").textContent = "Couldn't read that PDF. Paste your resume as text instead."; $("pasteBox").open = true; }
}
$("file").addEventListener("change", e => { const f = e.target.files[0]; if (f) readPdf(f); });
const drop = $("drop");
drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("on"); });
drop.addEventListener("dragleave", () => drop.classList.remove("on"));
drop.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("on"); const f = e.dataTransfer.files[0]; if (f) readPdf(f); });
$("paste").addEventListener("input", e => { S.text = e.target.value; save(false); });
$("major").addEventListener("input", e => { S.major = e.target.value; save(false); });
function renderReadChecks() {
  const f = S.resume && S.text ? checkExtraction(S.text, S.resume) : [];
  $("readChecks").innerHTML = findingsHTML(f, f.length ? "Compare these with your original" : "");
}
$("read").addEventListener("click", async () => {
  const text = ($("paste").value || S.text || "").trim();
  if (text.length < 80) { $("s1").className = "status err"; $("s1").textContent = "Add your resume first: choose the PDF or paste the text."; return; }
  S.text = text; $("read").disabled = true;
  const r = await callClaude("extract", { text: text.slice(0, 40000) }, { stopBtn: $("stop1"), statusEl: $("s1"), label: "Claude is reading your resume...", onText: livePreview(p => p, "Reading your resume") });
  $("read").disabled = false;
  if (r === null) { showSheet(S.resume, "Your resume"); return; }
  if (!okResume(r)) { $("s1").className = "status err"; $("s1").textContent = ERR.invalid_json; return; }
  S.resume = r; S.result = null; S.gap = null; save(true);
  const f = checkExtraction(text, r);
  $("s1").textContent = f.length ? "Done, but " + f.length + " thing" + (f.length > 1 ? "s" : "") + " didn't match your original. Check them below." : "Done. Every fact matched your original. Give the preview a quick look anyway.";
  $("fixBox").hidden = false; go(1);
});
$("fixBtn").addEventListener("click", async () => {
  const note = $("fix").value.trim(); if (!note || !S.resume) return;
  $("fixBtn").disabled = true;
  const r = await callClaude("fix", { resume: S.resume, note }, { stopBtn: $("stop1"), statusEl: $("s1"), label: "Applying your correction...", onText: livePreview(p => p, "Applying your correction") });
  $("fixBtn").disabled = false;
  if (r === null) { showSheet(S.resume, "Your resume"); return; }
  if (!okResume(r)) { $("s1").className = "status err"; $("s1").textContent = ERR.invalid_json; return; }
  S.resume = r; save(true); $("fix").value = ""; $("s1").textContent = "Fixed. Check the preview again."; showSheet(r, "Your resume"); renderReadChecks();
});
async function pdfButton(btn, resume, statusEl, label) {
  btn.disabled = true; statusEl.className = "status"; statusEl.textContent = "Making your PDF...";
  try { const blob = await compilePdf(resume); await showPdf(blob, label); saveBlob(blob, fileBase() + "_Resume.pdf"); statusEl.textContent = "PDF downloaded."; return blob; }
  catch (e) { statusEl.className = "status err"; statusEl.textContent = e && e.code === "login_required" ? ERR.login_required : e && e.code === "compile_failed" ? "The PDF didn't compile. Download the .tex and open it in Overleaf instead." : "Couldn't make the PDF right now. Try again in a minute."; return null; }
  finally { btn.disabled = false; }
}
$("basePdf").addEventListener("click", () => { tidy(S.resume); save(true); pdfButton($("basePdf"), S.resume, $("s1"), "Your resume (PDF)"); });
$("editBase").addEventListener("click", () => {
  const box = $("baseEditor"), open = box.hidden;
  box.hidden = !open; $("editBase").setAttribute("aria-expanded", String(open)); $("editBase").textContent = open ? "Done editing" : "Edit by hand";
  if (open) mountEditor(box, S.resume, { onChange: (r, structural) => { save(true); showSheet(r, "Your resume"); if (structural) renderReadChecks(); } });
  else { tidy(S.resume); save(true); renderReadChecks(); showSheet(S.resume, "Your resume"); }
});
$("to2").addEventListener("click", () => go(2));

/* ================= step 2: record ================= */
function resumeSkills() {
  const out = [];
  for (const s of (S.resume && S.resume.sections) || []) if (s.kind === "skills") for (const x of s.rows || []) for (const it of x.items || []) out.push(it);
  return out;
}
function ensureCheck(name, ev, on) { const k = String(name).trim(); if (k && !S.checks[k]) S.checks[k] = { on: !!on, ev: ev || "" }; }
function syncVerified() { S.verified = Object.entries(S.checks).filter(([, c]) => c.on).map(([skill, c]) => ({ skill, where: String(c.ev || "").trim() })); }
function renderSkills() {
  for (const it of resumeSkills()) ensureCheck(it, "Listed on my resume", true);
  const onResume = new Set(resumeSkills().map(x => String(x).trim()));
  const groups = [{ name: "On your resume", skills: resumeSkills() }, ...(S.groups || [])];
  const custom = Object.keys(S.checks).filter(k => !groups.some(g => g.skills.some(x => String(x).trim() === k)));
  if (custom.length) groups.push({ name: "Added by you", skills: custom });
  const seen = new Set();
  $("skillList").innerHTML = groups.map(g => {
    const rows = g.skills.filter(x => { const k = norm(x); if (!k || seen.has(k)) return false; seen.add(k); return true; }).map(x => {
      const k = String(x).trim(); ensureCheck(k, "", false); const c = S.checks[k];
      return '<div class="sk"><input type="checkbox" data-k="' + h(k) + '" aria-label="I have used ' + h(k) + '"' + (c.on ? " checked" : "") + "><div><b>" + h(k) + "</b></div>" +
        (c.on && !onResume.has(k) ? '<div class="ev"><input type="text" data-ev="' + h(k) + '" value="' + h(c.ev) + '" placeholder="Optional: where? e.g. a class, project or job" aria-label="Where you used ' + h(k) + '"></div>' : "") + "</div>";
    }).join("");
    return rows ? '<div class="grp"><h3>' + h(g.name) + "</h3>" + rows + "</div>" : "";
  }).join("");
  countVerified();
}
function countVerified() { const on = Object.values(S.checks).filter(c => c.on).length; $("vCount").textContent = on + " skills, " + S.bank.length + " added experience, " + S.facts.length + " confirmed details"; }
$("skillList").addEventListener("change", e => { const k = e.target.dataset.k; if (k != null) { S.checks[k].on = e.target.checked; syncVerified(); save(true); renderSkills(); } });
$("skillList").addEventListener("input", e => { const k = e.target.dataset.ev; if (k != null) { S.checks[k].ev = e.target.value; syncVerified(); countVerified(); save(true); } });
$("getSkills").addEventListener("click", async () => {
  $("getSkills").disabled = true;
  const g = await callClaude("skills", { major: S.major || $("major").value }, { stopBtn: $("stop2"), statusEl: $("s2"), label: "Gathering common skills..." });
  $("getSkills").disabled = false;
  if (g === null) return;
  if (!g || !Array.isArray(g.groups)) { $("s2").className = "status err"; $("s2").textContent = ERR.invalid_json; return; }
  S.groups = g.groups.map(x => ({ name: String(x.name || ""), skills: (x.skills || []).map(String) })); save(false);
  $("s2").textContent = "Tick the ones you've used. Saying where is optional, but it lets Claude mention the skill in the right bullet."; renderSkills();
});
$("addSkill").addEventListener("click", () => {
  const k = $("newSkill").value.trim(), ev = $("newEv").value.trim(); if (!k) return;
  S.checks[k] = { on: true, ev }; $("newSkill").value = ""; $("newEv").value = ""; syncVerified(); save(true); renderSkills();
});
const KIND = { experience: "Job or internship", projects: "Project", other: "Club, activity or research" };
function renderBank() {
  $("bankList").innerHTML = (S.bank.length ? S.bank.map((e, i) => '<div class="bank"><b>' + h(e.heading) + "</b>" + (e.subheading ? ", " + h(e.subheading) : "") + ' <span class="dim small">' + h([KIND[e.kind], e.date].filter(Boolean).join(", ")) + "</span>" + (e.bullets.length ? "<ul>" + e.bullets.map(b => "<li>" + h(b) + "</li>").join("") + "</ul>" : "") + '<div class="row"><button class="linkish" type="button" data-bank-del="' + i + '">Remove</button></div></div>').join("") : '<p class="dim small">Nothing added yet.</p>') +
    (S.facts.length ? '<h3 style="margin-top:22px">Details you\'ve confirmed</h3>' + S.facts.map((f, i) => '<div class="bank"><span class="dim small">' + h(f.about) + "</span><div>" + h(f.fact) + '</div><div class="row"><button class="linkish" type="button" data-fact-del="' + i + '">Remove</button></div></div>').join("") : "");
  countVerified();
}
$("bankList").addEventListener("click", e => {
  const b = e.target.closest("[data-bank-del]"), f = e.target.closest("[data-fact-del]");
  if (b) { S.bank.splice(+b.dataset.bankDel, 1); save(true); renderBank(); }
  if (f) { S.facts.splice(+f.dataset.factDel, 1); save(true); renderBank(); }
});
$("bkAdd").addEventListener("click", () => {
  const heading = $("bkHead").value.trim(), bullets = $("bkFacts").value.split("\n").map(x => x.replace(/^[\s•\-*]+/, "").trim()).filter(Boolean);
  if (!heading || !bullets.length) { $("s2").className = "status err"; $("s2").textContent = "Add a name and at least one thing you did."; return; }
  S.bank.push({ kind: $("bkKind").value, heading, subheading: $("bkSub").value.trim(), date: $("bkDate").value.trim(), location: $("bkLoc").value.trim(), tools: $("bkTools").value.trim(), bullets });
  for (const id of ["bkHead", "bkSub", "bkDate", "bkLoc", "bkTools", "bkFacts"]) $(id).value = "";
  $("bankForm").open = false; $("s2").className = "status"; $("s2").textContent = "Added " + heading + " to your record."; save(true); renderBank();
});
$("to3").addEventListener("click", () => {
  syncVerified();
  if (!S.verified.length) { $("s2").className = "status err"; $("s2").textContent = "Tick at least one skill you've used."; return; }
  save(true); go(3);
});

/* ================= step 3: job + gap ================= */
$("job").addEventListener("input", e => { S.job = e.target.value; save(false); });
const list = (items, f) => (items && items.length ? "<ul>" + items.map(f).join("") + "</ul>" : '<p class="dim small">None.</p>');
function renderGap() {
  $("job").value = S.job || "";
  const g = S.gap; if (!g) { $("gapOut").innerHTML = ""; $("tailorRow").hidden = true; return; }
  const qs = (g.possibly_true || []).map((q, i) => { const a = S.answers[q.item] || {};
    return '<div class="q"><b>' + h(q.item) + '</b><div class="dim small">' + h(q.question) + '</div><div class="yn"><button type="button" data-yn="' + i + '" data-v="1" aria-pressed="' + (a.yes === true) + '">Yes</button><button type="button" data-yn="' + i + '" data-v="0" aria-pressed="' + (a.yes === false) + '">No</button></div>' +
      (a.yes ? '<input type="text" data-aev="' + i + '" value="' + h(a.ev || "") + '" placeholder="Optional: where? Lets Claude put it in the right bullet">' : "") + "</div>"; }).join("");
  const strong = (g.strengthen || []).map((q, i) => '<div class="strong-q"><span class="dim small">' + h(q.entry) + "</span><div>" + h(q.question) + '</div><textarea rows="2" data-strong="' + i + '" placeholder="Optional. Only answer with what\'s true; skip if you don\'t know.">' + h(S.strong[i] || "") + "</textarea></div>").join("");
  const warn = checkGap(S.resume, g, S.bank, S.verified);
  $("gapOut").innerHTML = (g.role || g.company ? "<p><b>" + h([g.role, g.company].filter(Boolean).join(" at ")) + "</b></p>" : "") +
    '<h3><span class="dot" style="background:var(--led)"></span>Matched</h3>' + list(g.matched, m => "<li><b>" + h(m.item) + "</b>: " + h(m.where) + "</li>") +
    ((S.gapMoved || []).length ? '<p class="dim small">Claude listed ' + h(S.gapMoved.map(m => m.item).join(", ")) + " as missing, but " + (S.gapMoved.length > 1 ? "they're" : "it's") + " in your record, so the tool moved " + (S.gapMoved.length > 1 ? "them" : "it") + " to matched.</p>" : "") +
    findingsHTML(warn, "Double-check these matches") +
    '<h3><span class="dot" style="background:var(--amber)"></span>Possibly true: confirm each</h3>' + (qs || '<p class="dim small">None.</p>') +
    '<h3><span class="dot" style="background:var(--signal)"></span>Missing: won\'t be added</h3>' + list(g.not_true, m => "<li><b>" + h(m.item) + "</b>. How to build it: " + h(m.how_to_build) + "</li>") +
    (strong ? '<h3><span class="dot" style="background:var(--ink)"></span>Make it stronger</h3><p class="dim small">True specifics turn a good bullet into a strong one. Your answers are added to your record.</p>' + strong : "");
  $("tailorRow").hidden = false; checkAnswers();
}
function checkAnswers() {
  const qs = (S.gap && S.gap.possibly_true) || [];
  const left = qs.filter(q => { const a = S.answers[q.item]; return !a || a.yes == null; }).length;
  $("tailor").disabled = left > 0; $("tailorNote").textContent = left ? left + " question" + (left > 1 ? "s" : "") + " left" : "";
}
$("gapOut").addEventListener("click", e => { const b = e.target.closest("[data-yn]"); if (!b) return; const q = S.gap.possibly_true[+b.dataset.yn]; const a = S.answers[q.item] || {}; a.yes = b.dataset.v === "1"; S.answers[q.item] = a; save(false); renderGap(); });
$("gapOut").addEventListener("input", e => {
  const i = e.target.dataset.aev, si = e.target.dataset.strong;
  if (i != null) { const q = S.gap.possibly_true[+i]; S.answers[q.item].ev = e.target.value; save(false); checkAnswers(); }
  if (si != null) { S.strong[si] = e.target.value; save(false); }
});
$("getGap").addEventListener("click", async () => {
  const job = $("job").value.trim(); if (job.length < 40) { $("s3").className = "status err"; $("s3").textContent = "Paste the job description first."; return; }
  S.job = job; $("getGap").disabled = true;
  const g = await callClaude("gap", { resume: S.resume, bank: S.bank, verified: S.verified, facts: S.facts, job: job.slice(0, 30000) }, { stopBtn: $("stop3"), statusEl: $("s3"), label: "Comparing your record with the posting..." });
  $("getGap").disabled = false;
  if (g === null) return;
  if (!g || !Array.isArray(g.matched)) { $("s3").className = "status err"; $("s3").textContent = ERR.invalid_json; return; }
  // Double-check Claude: anything it called missing that is in the record counts as matched.
  const rc = reconcileGap(S.resume, g, S.bank, S.verified, S.facts);
  S.gap = rc.gap; S.gapMoved = rc.moved; S.answers = {}; S.strong = {}; S.result = null; save(false); $("s3").textContent = "Here's the gap report. Answer the questions, then tailor."; renderGap();
});
$("tailor").addEventListener("click", async () => {
  const g = S.gap, qs = g.possibly_true || [];
  const yes = qs.filter(q => S.answers[q.item] && S.answers[q.item].yes).map(q => ({ item: q.item, where: String(S.answers[q.item].ev || "").trim() }));
  const no = [...qs.filter(q => S.answers[q.item] && S.answers[q.item].yes === false).map(q => q.item), ...(g.not_true || []).map(x => x.item)];
  // Confirmed skills and stronger details join the record for every future resume.
  for (const y of yes) { const c = S.checks[y.item]; if (!c || !c.on) S.checks[y.item] = { on: true, ev: y.where || (c && c.ev) || "" }; }
  (g.strengthen || []).forEach((q, i) => { const a = String(S.strong[i] || "").trim(); if (a && !S.facts.some(f => f.about === q.entry && f.fact === a)) S.facts.push({ about: q.entry, fact: a }); });
  syncVerified(); save(true);
  $("tailor").disabled = true;
  const t = await callClaude("tailor", { resume: S.resume, bank: S.bank, verified: S.verified, facts: S.facts, yes, no, job: S.job, gap: g, budget: BUDGET, now: estLines(S.resume) },
    { stopBtn: $("stop3"), statusEl: $("s3"), label: "Writing your strongest true resume...", onText: livePreview(p => p.resume, "Claude is writing") });
  checkAnswers();
  if (t === null) { showSheet(S.resume, "Your resume"); return; }
  if (!t || !okResume(t.resume)) { $("s3").className = "status err"; $("s3").textContent = ERR.invalid_json; return; }
  finish(t, yes, []);
});
function finish(t, yes, prevCut, sameResume) {
  const allowed = [...resumeSkills(), ...S.verified.map(v => v.skill), ...yes.map(y => y.item)];
  for (const e of [...S.bank, ...((S.resume.sections || []).flatMap(s => s.entries || []))]) if (e.tools) allowed.push(...String(e.tools).split(/[,/]/));
  const corpus = S.text + J(S.resume) + J(S.verified) + J(yes) + J(S.bank) + J(S.facts);
  const { resume, warnings } = enforce(S.resume, t.resume, allowed, corpus, S.bank);
  const findings = checkTailored(S.resume, resume, { verified: S.verified, yes, posting: S.job, sourceText: S.text, bank: S.bank, facts: S.facts });
  const prev = S.result || {};
  const sugg = Array.isArray(t.suggestions) ? t.suggestions.filter(x => x && x.item).slice(0, 8).map(x => ({ item: String(x.item), why: String(x.why || ""), how: String(x.how || "") })) : (prev.suggestions || []);
  const keep = sameResume && prev.id;
  S.result = { id: keep ? prev.id : newId(), at: keep ? prev.at : Date.now(), resume, changes: Array.isArray(t.changes) ? t.changes : (prev.changes || []), cut: [...prevCut, ...(Array.isArray(t.cut) ? t.cut : [])], warnings, findings, yes, pages: null, suggestions: sugg, added: t.keepAdded ? (prev.added || []) : [] };
  remember();
  save(false); $("s3").textContent = ""; go(4);
}

/* ================= step 4: result ================= */
let pdfBlob = null;
async function makePdf(R) {
  $("s4").className = "status"; $("s4").textContent = "Compiling your PDF...";
  $("dlPdf").disabled = true;
  try {
    pdfBlob = await compilePdf(R.resume);
    R.pages = await showPdf(pdfBlob, "Tailored resume (PDF)"); save(false);
    $("s4").textContent = R.pages === 1 ? "PDF ready: one page." : "PDF ready, but it runs to " + R.pages + " pages."; $("dlPdf").disabled = false;
    $("trimBox").hidden = R.pages <= 1;
  } catch (e) {
    report(e && e.code === "compile_failed" ? "compile_failed" : "pdf_render_failed");
    pdfBlob = null; showSheet(R.resume, "Tailored resume");
    $("s4").className = "status err"; $("s4").textContent = "Couldn't compile the PDF right now. The .tex download and Overleaf still work.";
    $("trimBox").hidden = estLines(R.resume) <= BUDGET;
  }
}
function renderResult() {
  const R = S.result, g = S.gap; if (!R) return;
  const findings = R.findings || [];
  const marks = flaggedTerms(findings).map(term => ({ term, level: (findings.find(f => f.term === term) || {}).level }));
  const missing = [...(g.possibly_true || []).filter(q => S.answers[q.item] && S.answers[q.item].yes === false).map(q => q.item), ...(g.not_true || []).map(x => x.item)];
  const errs = findings.filter(f => f.level === "error").length;
  $("resOut").innerHTML =
    "<div class='row' style='margin-top:0'><button class='btn btn-solid' id='dlPdf' type='button' disabled>Download PDF</button><button class='btn' id='dlTex' type='button'>Download .tex</button><button class='btn' id='dlZip' type='button'>Overleaf .zip</button><button class='btn' id='copyTex' type='button'>Copy .tex</button><span class='dim small' id='copyMsg'></span></div>" +
    "<div class='row'><button class='btn' id='cmpBtn' type='button' aria-haspopup='dialog'>Compare with original</button><button class='btn' id='editRes' type='button' aria-expanded='false' aria-controls='resEditor'>Edit by hand</button><button class='btn btn-solid' id='applyEdits' type='button' hidden>Update PDF and checks</button></div><div class='editor' id='resEditor' hidden></div>" +
    '<div class="warn" id="trimBox" hidden>This runs past one page. <div class="row" style="margin-top:10px"><button class="btn" id="trimBtn" type="button">Trim to one page</button></div></div>' +
    (findings.length ? '<div class="warn"><b>' + (errs ? errs + " thing" + (errs > 1 ? "s" : "") + " may not be true. Check before you send." : "A few things to check before you send.") + '</b><div class="row" style="margin-top:10px"><button class="btn" id="showFlags" type="button">Highlight them on the page</button><button class="btn" id="showPdf" type="button">Back to the PDF</button></div></div>' : "") +
    findingsHTML(findings, "Checks") +
    (R.warnings.length ? '<div class="warn"><b>Removed automatically</b><ul>' + R.warnings.map(w => "<li>" + h(w) + "</li>").join("") + "</ul></div>" : "") +
    "<h3>Gap report</h3><p class='small'><b>Matched:</b> " + h((g.matched || []).map(m => m.item).join(", ") || "none") + "<br><b>Confirmed by you:</b> " + h(R.yes.map(y => y.item).join(", ") || "none") + "<br><b>Missing, not added:</b> " + h(missing.join(", ") || "none") + "</p>" +
    "<h3>What changed and why</h3>" + list(R.changes, c => "<li><b>" + h(c.change) + "</b> " + h(c.why) + "</li>") +
    (R.cut.length ? "<h3>Cut to fit one page</h3>" + list(R.cut, c => "<li>" + h(c) + "</li>") : "") +
    suggestionsHTML(R) +
    "<details><summary>See the LaTeX</summary><pre class='tex' id='texOut'></pre></details>" +
    '<p class="small dim" style="margin-top:16px">To edit it yourself: on <a href="https://www.overleaf.com/project" target="_blank" rel="noopener">overleaf.com</a>, choose New Project, then Upload Project, and pick the .zip.</p>';
  const tex = () => buildTex(tidy(R.resume));
  $("texOut").textContent = tex();
  $("dlPdf").onclick = () => { if (pdfBlob) saveBlob(pdfBlob, fileBase() + "_Resume.pdf"); };
  $("dlTex").onclick = () => saveBlob(new Blob([tex()], { type: "application/x-tex" }), fileBase() + "_Resume.tex");
  $("dlZip").onclick = () => saveBlob(zipFiles([{ name: "main.tex", text: tex() }]), fileBase() + "_Resume_Overleaf.zip");
  $("copyTex").onclick = async () => { try { await navigator.clipboard.writeText(tex()); $("copyMsg").textContent = "Copied."; } catch { $("copyMsg").textContent = "Couldn't copy. Use Download .tex."; } };
  $("editRes").onclick = () => {
    const box = $("resEditor"), open = box.hidden;
    box.hidden = !open; $("editRes").setAttribute("aria-expanded", String(open)); $("editRes").textContent = open ? "Hide editor" : "Edit by hand";
    if (open) mountEditor(box, R.resume, { lockHeadings: true, onChange: r => { save(false); showSheet(r, "Tailored resume (edited)"); $("applyEdits").hidden = false; $("dlPdf").disabled = true; $("fit").textContent = "Edited. Press Update PDF and checks."; } });
  };
  // Your own edits are yours to make; the checks still run so nothing slips in by accident.
  $("applyEdits").onclick = () => { tidy(R.resume); R.findings = checkTailored(S.resume, R.resume, { verified: S.verified, yes: R.yes, posting: S.job, sourceText: S.text, bank: S.bank, facts: S.facts }); remember(); renderResult(); };
  if ($("showFlags")) { $("showFlags").onclick = () => showSheet(R.resume, "Tailored resume, words to check", false, marks); $("showPdf").onclick = () => { if (pdfBlob) showPdf(pdfBlob, "Tailored resume (PDF)"); else showSheet(R.resume, "Tailored resume"); }; }
  $("trimBtn").onclick = async () => {
    $("trimBtn").disabled = true;
    const over = Math.max(2, Math.ceil(estLines(R.resume) - BUDGET + (R.pages > 1 ? 4 : 0)));
    const t = await callClaude("trim", { resume: R.resume, over, pages: R.pages || 0 }, { stopBtn: $("stop4"), statusEl: $("s4"), label: "Trimming to one page...", onText: livePreview(p => p.resume, "Claude is trimming") });
    $("trimBtn").disabled = false;
    if (t === null) return;
    if (!t || !okResume(t.resume)) { $("s4").className = "status err"; $("s4").textContent = ERR.invalid_json; return; }
    $("s4").textContent = ""; finish({ resume: t.resume, cut: t.cut, changes: R.changes, keepAdded: true }, R.yes, R.cut, true);
  };
  $("cmpBtn").onclick = () => openCompare(R);
  wireSuggestions(R);
  showSheet(R.resume, "Tailored resume");
  makePdf(R);
}

// ----- "Could make this stronger": ideas only. Nothing here reaches the resume unless the person says it's true. -----
function suggestionsHTML(R) {
  const sg = R.suggestions || [];
  if (!sg.length) return "";
  const added = R.added || [];
  return '<h3>Could make this application stronger</h3><p class="dim small">Ideas from your record and the posting. None of these are on your resume. If one is true for you, say so and it gets worked in.</p><div class="sugg">' +
    sg.map((x, i) => {
      const a = added.find(y => y.item === x.item);
      return '<div class="sg' + (a ? " on" : "") + '"><b>' + h(x.item) + "</b>" + (x.why ? '<div class="small">' + h(x.why) + "</div>" : "") + (x.how ? '<div class="small dim">How to add it: ' + h(x.how) + "</div>" : "") +
        (a ? '<div class="small sg-yes">You said: ' + h(a.detail || "yes, this is true") + ' <button class="linkish" type="button" data-sg-undo="' + i + '">Undo</button></div>'
           : '<div class="row"><button class="btn" type="button" data-sg-open="' + i + '">This is true for me</button></div><div class="sg-form" data-sg-form="' + i + '" hidden><label class="f" for="sgIn' + i + '">What\'s true? (optional, but specifics make a stronger line)</label><textarea id="sgIn' + i + '" rows="2" placeholder="e.g. used it to deploy the backend of my project"></textarea><div class="row"><button class="btn btn-solid" type="button" data-sg-add="' + i + '">Add to my record</button></div></div>') + "</div>";
    }).join("") + "</div>" +
    (added.length ? '<div class="row"><button class="btn btn-solid" id="reviseBtn" type="button">Update my resume with ' + added.length + " addition" + (added.length > 1 ? "s" : "") + "</button></div>" : "");
}
function wireSuggestions(R) {
  const box = document.querySelector("#resOut .sugg"); if (!box) return;
  box.onclick = e => {
    const o = e.target.closest("[data-sg-open]"), ad = e.target.closest("[data-sg-add]"), un = e.target.closest("[data-sg-undo]");
    if (o) { const f = box.querySelector('[data-sg-form="' + o.dataset.sgOpen + '"]'); f.hidden = false; o.hidden = true; f.querySelector("textarea").focus(); }
    if (ad) {
      const i = +ad.dataset.sgAdd, x = R.suggestions[i], detail = $("sgIn" + i).value.trim();
      R.added = [...(R.added || []).filter(y => y.item !== x.item), { item: x.item, detail }];
      // It's now part of the person's record for every future resume.
      { const c = S.checks[x.item]; if (!c || !c.on) S.checks[x.item] = { on: true, ev: detail }; }
      if (detail && !S.facts.some(f => f.about === x.item && f.fact === detail)) S.facts.push({ about: x.item, fact: detail });
      syncVerified(); save(true); renderResult();
    }
    if (un) {
      const x = R.suggestions[+un.dataset.sgUndo];
      R.added = (R.added || []).filter(y => y.item !== x.item);
      if (S.checks[x.item]) delete S.checks[x.item];
      S.facts = S.facts.filter(f => f.about !== x.item);
      syncVerified(); save(true); renderResult();
    }
  };
  if ($("reviseBtn")) $("reviseBtn").onclick = async () => {
    $("reviseBtn").disabled = true;
    const additions = R.added.map(a => ({ item: a.item, detail: a.detail }));
    const t = await callClaude("revise", { resume: R.resume, additions, job: S.job }, { stopBtn: $("stop4"), statusEl: $("s4"), label: "Working in your additions...", onText: livePreview(p => p.resume, "Claude is updating") });
    if (t === null) { $("reviseBtn").disabled = false; return; }
    if (!t || !okResume(t.resume)) { $("s4").className = "status err"; $("s4").textContent = ERR.invalid_json; $("reviseBtn").disabled = false; return; }
    const yes = [...R.yes, ...additions.map(a => ({ item: a.item, where: a.detail }))];
    const changes = [...(R.changes || []), ...(Array.isArray(t.changes) ? t.changes : [])];
    const done = new Set(additions.map(a => a.item));
    S.result.suggestions = (R.suggestions || []).filter(x => !done.has(x.item));
    $("s4").textContent = "";
    finish({ resume: t.resume, cut: t.cut, changes }, yes, R.cut, true);
  };
}

// ----- Compare: original and tailored side by side -----
function openCompare(R) {
  const c = compareResumes(S.resume, R.resume, { bank: S.bank }), n = c.counts;
  $("cmpLeft").innerHTML = c.left; $("cmpRight").innerHTML = c.right;
  const parts = [[n.reworded, "reworded"], [n.newBullets, "new bullet"], [n.cutBullets, "bullet cut", "bullets cut"], [n.addedEntries, "entry added", "entries added"], [n.leftOut, "entry left out", "entries left out"], [n.moved, "entry moved", "entries moved"], [n.skillsAdded, "skill added", "skills added"], [n.skillsRemoved, "skill dropped", "skills dropped"]]
    .filter(p => p[0]).map(([k, one, many]) => k + " " + (k === 1 ? one : (many || one + "s")));
  $("cmpSum").textContent = parts.length ? parts.join(", ") + "." : "No changes.";
  $("cmpWhy").innerHTML = (R.changes || []).length ? "<summary>Claude's notes on the changes (" + R.changes.length + ")</summary><ul>" + R.changes.map(x => "<li><b>" + h(x.change) + "</b> " + h(x.why) + "</li>").join("") + "</ul>" : "";
  $("cmpWhy").hidden = !(R.changes || []).length;
  $("cmp").dataset.show = "right";
  for (const b of document.querySelectorAll("#cmp [data-side]")) b.setAttribute("aria-pressed", String(b.dataset.side === "right"));
  $("cmp").showModal();
}
$("cmpClose").addEventListener("click", () => $("cmp").close());
for (const b of document.querySelectorAll("#cmp [data-side]")) b.addEventListener("click", () => { $("cmp").dataset.show = b.dataset.side; for (const x of document.querySelectorAll("#cmp [data-side]")) x.setAttribute("aria-pressed", String(x === b)); });

/* ================= step 5: website ================= */
// S.site = { copy, theme, palette, show, focus, why }. Published sites are rebuilt by the server
// from the saved record on every visit, so they update whenever the record changes.
let siteInfo = null; // { active, until, price, site: { url, published, ... } }
const CONTACT_LABEL = { email: "Email", phone: "Phone", website: "Website", linkedin: "LinkedIn", github: "GitHub", other: "Other links" };
async function loadSiteInfo() {
  if (!me) { siteInfo = null; return; }
  try {
    siteInfo = await api("/api/me/site");
    const sv = siteInfo.site;
    if (sv && !S.site && sv.copy && sv.copy.headline) { S.site = { copy: sv.copy, theme: sv.theme, palette: sv.palette, show: sv.show, focus: "" }; save(false); }
  } catch { siteInfo = null; }
}
function siteHtml() { return S.site ? buildSite(S.resume, S.site.copy, S.site.theme, S.site.palette, { bank: S.bank, show: S.site.show }) : ""; }
// The preview draws the site at a real width (a laptop or a phone) and scales it down to fit the column.
// Until the person picks, a narrow preview column shows the phone view, which stays readable.
let siteSize = null;
function fitSite() {
  const stage = $("siteStage"), f = $("sitev");
  if ($("sitebox").hidden || !stage.clientWidth) return;
  const size = siteSize || (stage.clientWidth < 640 ? "phone" : "desktop");
  for (const x of document.querySelectorAll("#sitebox [data-size]")) x.setAttribute("aria-pressed", String(x.dataset.size === size));
  const W = size === "phone" ? 390 : 1280, H = stage.clientHeight;
  const s = Math.min(1, (stage.clientWidth - (size === "phone" ? 24 : 0)) / W, size === "phone" ? (H - 16) / 760 : 1);
  stage.classList.toggle("phone", size === "phone");
  f.style.width = W + "px";
  f.style.height = (size === "phone" ? Math.min(844, (H - 16) / s) : H / s) + "px";
  f.style.transform = "scale(" + s + ")";
  f.style.left = size === "phone" ? Math.max(0, (stage.clientWidth - W * s) / 2) + "px" : "0";
  f.style.top = size === "phone" ? "8px" : "0";
}
new ResizeObserver(fitSite).observe($("siteStage"));
window.addEventListener("resize", fitSite);
for (const b of document.querySelectorAll("#sitebox [data-size]")) b.addEventListener("click", () => {
  siteSize = b.dataset.size;
  fitSite();
});
$("siteFull").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([siteHtml()], { type: "text/html" }));
  window.open(url, "_blank", "noopener"); setTimeout(() => URL.revokeObjectURL(url), 60000);
});
function showSitePreview() { if (!S.site) return; showView("site"); fitSite(); $("sitev").srcdoc = siteHtml(); $("sheetLabel").textContent = "Website preview: " + (THEMES[S.site.theme] || THEMES.transit).name; $("fit").textContent = "It's interactive. Try it."; }
let siteTimer = null;
function siteChanged() {
  save(false); renderSiteDesign(); showSitePreview();
  if (me && siteInfo && siteInfo.active && siteInfo.site && siteInfo.site.published) { clearTimeout(siteTimer); siteTimer = setTimeout(() => pushSite(true), 700); }
}
async function pushSite(publish, unpublish) {
  try {
    siteInfo = await api("/api/me/site", { method: "PUT", body: { theme: S.site.theme, palette: S.site.palette, show: S.site.show, copy: S.site.copy, publish: !!publish, unpublish: !!unpublish } });
    if (publish) { await pushProfile(); setMsg("Your site is live and will update with your record."); }
    if (unpublish) setMsg("Your site is unpublished.");
  } catch (e) {
    setMsg(e.code === "subscription_required" ? "Publishing needs a site subscription." : e.code === "remember_off" ? "Turn on Remember my profile in your account first; your site is built from it." : failText(e), true);
  }
  renderSiteOut();
}
function renderSiteDesign() {
  const t = S.site.theme in THEMES ? S.site.theme : "transit";
  $("themes").innerHTML = '<legend class="f">Theme</legend>' + Object.entries(THEMES).map(([id, th]) => '<label class="theme-opt"><input type="radio" name="theme" value="' + id + '"' + (id === t ? " checked" : "") + "><b>" + h(th.name) + '</b><span class="dim">' + h(th.blurb) + "</span></label>").join("");
  const pals = THEMES[t].palettes;
  $("palettes").innerHTML = '<legend class="f">Colors</legend>' + Object.entries(pals).map(([id, pl]) => '<label><input type="radio" name="pal" value="' + id + '"' + (id === S.site.palette ? " checked" : "") + "> " + h(pl.name) + "</label>").join("");
  const kinds = [...new Set(((S.resume && S.resume.contact) || []).map(c => (c.kind in DEFAULT_SHOW ? c.kind : "other")))];
  const show = { ...DEFAULT_SHOW, ...(S.site.show || {}) };
  $("shows").innerHTML = '<legend class="f">Show on my site</legend>' + kinds.map(k => '<label><input type="checkbox" data-show="' + k + '"' + (show[k] ? " checked" : "") + "> " + h(CONTACT_LABEL[k]) + "</label>").join("");
  $("siteDesign").hidden = false;
}
function renderSiteOut() {
  const price = (siteInfo && siteInfo.price) || (me && me.sitePrice) || "$5 a year";
  let o = S.site && S.site.why ? '<p class="dim small">Claude picked ' + h((THEMES[S.site.theme] || {}).name || "") + ": " + h(S.site.why) + "</p>" : "";
  if (!me) o += '<div class="warn"><b>Personal site: ' + h(price) + ".</b><p class='small' style='margin:6px 0 0'>Hosted at your own link, updates itself whenever your record changes, and you can download it anytime. Sign in to get started; payments aren't set up yet.</p></div>";
  else if (!siteInfo || !siteInfo.active) o += '<div class="warn"><b>Personal site: ' + h(price) + ".</b><p class='small' style='margin:6px 0 0'>Hosted at your own link, updates itself whenever your record changes, and you can download it anytime. If you stop subscribing, your site stays up as it was but stops updating. Payments aren't set up yet; the preview is free.</p></div>";
  else {
    const sv = siteInfo.site;
    if (!me.user.cloudSave) o += "<div class='warn'>Your site is built from your saved record. Turn on <b>Remember my profile</b> in your account to publish.</div>";
    else if (sv && sv.published) o += "<h3>Your site is live</h3><a class='siteurl' href='" + h(sv.url) + "' target='_blank' rel='noopener'>" + h(sv.url) + "</a><p class='dim small'>It updates by itself whenever your record changes. Design changes here save automatically.</p><div class='row'><button class='btn' id='dlSite' type='button'>Download (.zip)</button><button class='btn' id='unpubSite' type='button'>Unpublish</button></div>";
    else o += "<div class='row'><button class='btn btn-solid' id='pubSite' type='button'>Publish my site</button><button class='btn' id='dlSite' type='button'>Download (.zip)</button></div><p class='dim small'>Publishing puts it at a public link that updates with your record.</p>";
    if (siteInfo.until) o += "<p class='dim small'>Site subscription active until " + h(new Date(siteInfo.until).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })) + ".</p>";
  }
  if (S.site && S.site.copy) o += (S.site.copy.headline ? "<h3>Headline</h3><p>" + h(S.site.copy.headline) + "</p>" : "") + (S.site.copy.about ? "<h3>About</h3><p>" + h(S.site.copy.about) + "</p>" : "");
  $("siteOut").innerHTML = o;
  if ($("pubSite")) $("pubSite").onclick = () => pushSite(true);
  if ($("unpubSite")) $("unpubSite").onclick = () => pushSite(false, true);
  if ($("dlSite")) $("dlSite").onclick = () => saveBlob(zipFiles([{ name: "index.html", text: siteHtml() }]), fileBase() + "_website.zip");
}
async function renderSite() {
  $("siteFocus").value = (S.site && S.site.focus) || "";
  await loadSiteInfo();
  if (!S.site) { $("siteDesign").hidden = true; renderSiteOut(); showSheet(S.resume, "Your resume"); return; }
  renderSiteDesign(); renderSiteOut(); showSitePreview();
}
$("themes").addEventListener("change", e => { if (e.target.name !== "theme") return; S.site.theme = e.target.value; S.site.palette = Object.keys(THEMES[S.site.theme].palettes)[0]; siteChanged(); });
$("palettes").addEventListener("change", e => { if (e.target.name !== "pal") return; S.site.palette = e.target.value; siteChanged(); });
$("shows").addEventListener("change", e => { const k = e.target.dataset.show; if (!k) return; S.site.show = { ...DEFAULT_SHOW, ...(S.site.show || {}), [k]: e.target.checked }; siteChanged(); });
$("makeSite").addEventListener("click", async () => {
  if (!S.resume) return;
  $("makeSite").disabled = true;
  const focus = $("siteFocus").value.trim();
  const c = await callClaude("site", { resume: S.resume, bank: S.bank, verified: S.verified, facts: S.facts, focus }, { stopBtn: $("stop5"), statusEl: $("s5"), label: "Writing your site..." });
  $("makeSite").disabled = false;
  if (c === null) return;
  if (!c || typeof c.headline !== "string") { $("s5").className = "status err"; $("s5").textContent = ERR.invalid_json; return; }
  const theme = c.theme in THEMES ? c.theme : "transit";
  const palette = c.palette in THEMES[theme].palettes ? c.palette : Object.keys(THEMES[theme].palettes)[0];
  S.site = { copy: { headline: c.headline, about: c.about, highlights: c.highlights || [], skills: c.skills || [] }, theme, palette, show: (S.site && S.site.show) || { ...DEFAULT_SHOW }, focus, why: c.why || "" };
  $("s5").textContent = "Your site is ready to preview. Check every line, the same as your resume.";
  await renderSite(); siteChanged(); go(5);
});

/* ================= chrome ================= */
function setMsg(text, err) { $("sbMsg").textContent = text; $("sbMsg").classList.toggle("is-err", !!err); }
for (const id of ["clearAll", "clearAll2"]) $(id).addEventListener("click", () => {
  const b = $(id);
  if (b.dataset.sure) { try { localStorage.removeItem(KEY); } catch {} S = blank(); $("paste").value = ""; $("major").value = ""; $("fixBox").hidden = true; $("fileName").textContent = "The text is read in your browser."; b.textContent = "Clear this browser's data"; delete b.dataset.sure; for (const k of ["s1", "s2", "s3", "s4", "s5"]) $(k).textContent = ""; go(1); setMsg(me ? "Cleared this browser. Your saved profile is still on your account." : "Cleared."); }
  else { b.dataset.sure = "1"; b.textContent = "Press again to clear this browser"; }
});
const clockFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const tickClock = () => { $("clock").textContent = clockFmt.format(new Date()) + " CT"; };
tickClock(); setInterval(tickClock, 1000);
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  $("themeToggle").querySelector(".tt-label").textContent = t === "dark" ? "Paper" : "Graphite";
  $("themeToggle").setAttribute("aria-label", t === "dark" ? "Switch to light theme" : "Switch to dark theme");
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = t === "dark" ? "#1A1D20" : "#DCDFDA";
  try { localStorage.setItem("jb-theme", t); } catch {}
}
applyTheme(document.documentElement.dataset.theme || "dark");
$("themeToggle").addEventListener("click", () => applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));
new MutationObserver(muts => {
  const el = muts.map(m => (m.target.closest ? m.target.closest(".status") : m.target.parentElement && m.target.parentElement.closest(".status"))).filter(Boolean).pop();
  if (el && el.textContent) setMsg(el.textContent, el.classList.contains("err"));
}).observe($("work"), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class"] });
document.addEventListener("keydown", e => {
  if (e.metaKey || e.ctrlKey || e.altKey || $("acct").open || $("cmp").open || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
  if (/^[1-5]$/.test(e.key) && canGo(+e.key)) { go(+e.key); $("p" + e.key).querySelector("h2").scrollIntoView({ block: "nearest" }); }
  if (e.key === "h" || e.key === "H" || e.key === "0") { go(0); $("p0").querySelector("h2").scrollIntoView({ block: "nearest" }); }
});

/* ================= start ================= */
$("paste").value = S.text || ""; $("major").value = S.major || ""; $("fixBox").hidden = !S.resume;
{ const m = location.hash.match(/^#step-([1-5])$/), want = location.hash === "#home" ? 0 : m ? +m[1] : S.resume ? 0 : 1; go(canGo(want) ? want : S.resume ? 0 : 1, { replace: true }); }
renderAccount();
(async () => {
  if (/YOUR-SUBDOMAIN/.test(API_BASE)) { setMsg(ERR.not_configured, true); return; }
  try { config = await (await fetch(API_BASE + "/api/health")).json(); } catch { setMsg(ERR.offline, true); }
  if (!config.claude) setMsg(ERR.not_configured, true);
  await handleLoginReturn();
  if (token && !me) { await refreshMe(); if (me) pullProfile(); }
  renderAccount();
})();
