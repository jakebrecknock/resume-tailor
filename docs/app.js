import { h } from "./html.js";
import { buildTex, buildLetterTex, estLines, BUDGET, TEMPLATES } from "./latex.js";
import { enforce, norm } from "./rules.js";
import { parsePartial, parseFinal } from "./partial-json.js";
import { checkExtraction, checkTailored, checkGap, checkBase, checkLetter, matchSummary, matchText, flaggedTerms, reconcileGap } from "./checks.js";
import { sortByDate } from "./dates.js";
import { compareResumes } from "./compare.js";
import { zipFiles } from "./zip.js";
import { resumeDocx, letterDocx } from "./docx.js";
import { spellCheck, replaceWord, letterWords, spellCheckText } from "./spell.js";
import { aiWritingIssues, needsPolish, letterPlain, issueFindings } from "./aiwriting.js";
import { EXAMPLE, EXAMPLE_MARKS } from "./example.js";
import { MAX_LINES, MAX_LINKS, KINDS as CONTACT_KINDS, PLACEHOLDER, isLink, contactCounts, missingBasics, suggestLinks, contactUrl } from "./contact.js";
import { mountEditor, tidy, blankResume } from "./editor.js";
import { API_BASE } from "./config.js";
import { resumeFile, letterFile } from "./filenames.js";
import { DETAILS, MIN_AGE, ageOn, eligibilityNotes } from "./eligibility.js";

/* ================= state ================= */
// The record (resume, verified skills, added experience, confirmed details) is the core of the tool.
// It lives in this browser, and for signed-in users with "Remember my profile" on, on the server too.
const KEY = "resumeTailor.v1", TOKEN = "resumeTailor.token";
const blank = () => ({ step: 1, major: "", text: "", resume: null, groups: null, checks: {}, verified: [], bank: [], facts: [], job: "", gap: null, answers: {}, strong: {}, result: null, profileAt: 0, serverAt: 0, history: [], undo: [], redo: [], spellIgnore: [], elig: {} });
let S = blank();
try { const raw = localStorage.getItem(KEY); if (raw) S = { ...blank(), ...JSON.parse(raw) }; } catch {}
delete S.site; if (!(S.step >= 0 && S.step <= 4)) S.step = 1; // older saves
const $ = id => document.getElementById(id);
const J = o => JSON.stringify(o);
let config = { providers: [], requireLogin: false, accounts: false, claude: false };
let me = null; // { user, usage }
let token = null; try { token = localStorage.getItem(TOKEN); } catch {}

let pushTimer = null;
function save(profileChanged) {
  if (profileChanged) { S.profileAt = Date.now(); noteBase("your edits"); }
  try { localStorage.setItem(KEY, J(S)); } catch {}
  if (profileChanged && me && me.user.cloudSave) { clearTimeout(pushTimer); pushTimer = setTimeout(pushProfile, 800); }
}

/* ================= undo for the base resume ================= */
// Every change to the base resume can be undone and redone: hand edits (a burst of typing is one step),
// date order, skill groups, Claude's corrections, reading a new resume and starting from scratch.
let baseShadow = J(S.resume ?? null), lastEdit = 0;
function noteBase(label) {
  const now = J(S.resume ?? null);
  if (now === baseShadow) return;
  // A burst of typing (in the editor or a contact line) is one step.
  const typing = label === "your edits" || label === "contact details";
  const burst = typing && Date.now() - lastEdit < 2500 && S.undo.length && S.undo[S.undo.length - 1].label === label;
  if (!burst) { S.undo.push({ r: baseShadow, label }); if (S.undo.length > 25) S.undo.shift(); }
  if (typing) lastEdit = Date.now();
  S.redo = []; baseShadow = now; renderUndo();
}
function undoBase(dir) {
  const from = dir < 0 ? S.undo : S.redo, to = dir < 0 ? S.redo : S.undo, step = from.pop();
  if (!step) return;
  to.push({ r: J(S.resume ?? null), label: step.label });
  S.resume = JSON.parse(step.r); baseShadow = step.r; lastEdit = 0;
  save(true);
  $("fixBox").hidden = !S.resume; showSheet(S.resume, "Your resume"); remountBaseEditor(); renderReadChecks(); if (S.step === 0) renderHome(); renderUndo();
  const msg = (dir < 0 ? "Undid " : "Redid ") + step.label + ".";
  for (const id of ["s0", "s1"]) { $(id).className = "status"; $(id).textContent = S.step === 0 ? (id === "s0" ? msg : "") : (id === "s1" ? msg : ""); }
}
function renderUndo() {
  for (const k of ["0", "1"]) {
    const u = document.getElementById("undo" + k), r = document.getElementById("redo" + k); if (!u) continue;
    const lu = S.undo[S.undo.length - 1], lr = S.redo[S.redo.length - 1];
    u.disabled = !lu; u.setAttribute("aria-label", lu ? "Undo " + lu.label : "Undo"); u.title = lu ? "Undo " + lu.label : "Nothing to undo";
    r.disabled = !lr; r.setAttribute("aria-label", lr ? "Redo " + lr.label : "Redo"); r.title = lr ? "Redo " + lr.label : "Nothing to redo";
  }
}
document.addEventListener("click", e => { const b = e.target.closest("[data-undo]"); if (b) undoBase(+b.dataset.undo); });

/* ================= server calls ================= */
const ERR = {
  not_configured: "Claude isn't connected to this site yet. Check back soon.",
  login_required: "Sign in to use this step. It's free.",
  quota_exceeded: "You've used this month's free tailored resumes.",
  daily_limit: "You've hit today's limit. Try again tomorrow.",
  bad_key: "Claude isn't available right now. Try again later.",
  unavailable: "Claude isn't available right now. Try again later.",
  bot_check: "The quick check that you're a person didn't go through. Try again.",
  busy: "Claude is busy right now. Try again in a minute.",
  rate_limited: "Too many requests at once. Wait a minute, then try again.",
  too_large: "That's too much text. Try a shorter resume or posting.",
  invalid_json: "Claude's answer came back in the wrong format. Press the button to try again.",
  truncated: "Claude's answer was cut off. Press the button to try again.",
  offline: "Couldn't reach the server. Check your connection and try again.",
  upstream_error: "Something went wrong reaching Claude. Try again.",
  name_required: "Add your name to your account first.",
  name_invalid: "Use your name in letters, 2 to 60 characters. Spaces, hyphens, apostrophes and periods are fine.",
  name_not_allowed: "That name isn't allowed. Use your real name."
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
let lastError = "";
function failText(e) {
  if (e && e.code) lastError = e.code;
  if (e && e.code === "quota_exceeded" && e.resetsAt) return ERR.quota_exceeded + " They reset on " + new Date(e.resetsAt).toLocaleDateString(undefined, { month: "long", day: "numeric", timeZone: "UTC" }) + ".";
  return ERR[e && e.code] || ERR.upstream_error;
}

// Streams Claude's reply; onText gets the whole text so far for the live preview.
async function callClaude(task, data, { stopBtn, statusEl, label, onText }) {
  if (config.requireLogin && !me) { statusEl.className = "status err"; statusEl.textContent = ERR.login_required; openAccount(); return null; }
  if (me && !me.user.name) { statusEl.className = "status err"; statusEl.textContent = ERR.name_required; openAccount(); return null; }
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

async function compilePdf(resume, { template = "jake", letter = null, date = "" } = {}) {
  const res = await fetch(API_BASE + "/api/pdf", { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: J({ resume, template, letter, date }) });
  if (!res.ok) { let b = {}; try { b = await res.json(); } catch {} throw { code: b.error || "compile_failed", pages: b.pages }; }
  const blob = await res.blob();
  blob.fit = parseInt(res.headers.get("X-Fit") || "0", 10) || 0; // how far the server tightened spacing to fit one page
  return blob;
}
const okResume = r => r && typeof r === "object" && Array.isArray(r.sections) && typeof r.name === "string";

/* ================= accounts ================= */
async function refreshMe() {
  if (!token) { me = null; renderAccount(); return; }
  try { me = await api("/api/me"); } catch (e) { if (e.code === "login_required") signedOut(); }
  renderAccount();
  if (S.step === 0) renderHome();
}
function signedOut() { token = null; me = null; try { localStorage.removeItem(TOKEN); } catch {} renderAccount(); gate(); }
// Everyone uses the tool from an account (an anonymous one counts), so the beta's numbers are real people.
// The sign-in dialog opens on its own and can't be closed until there is one. A saved sign-in skips it.
const gated = () => !!(config.accounts && config.requireLogin && !token);
function gate() { if (gated()) openAccount(); }
$("acct").addEventListener("cancel", e => { if (gated()) e.preventDefault(); });
$("acct").addEventListener("close", () => { if (gated()) $("acct").showModal(); }); // Chrome may close on a repeated Escape anyway
// "base" is the server copy this page last saw: if another device saved since, the server refuses,
// and this page loads the newer copy instead of overwriting it (the base resume change stays undoable).
async function pushProfile() {
  if (!me || !me.user.cloudSave) return;
  try {
    const r = await api("/api/me/data", { method: "PUT", body: { base: S.serverAt || 0, resume: S.resume, verified: S.verified, bank: S.bank, facts: S.facts, elig: S.elig || {} } });
    S.serverAt = r.updatedAt; save(false);
  } catch (e) {
    if (e.code === "stale") { await loadServerProfile(await api("/api/me/data").catch(() => null), "Your profile was changed on another device, so that copy is loaded here. Your last change on this device wasn't saved; Undo brings back the resume as it was."); return; }
    setMsg(e.code === "offline" ? "You're offline. Changes are kept in this browser and saved to your account with your next change." : "Your last change couldn't be saved to your account. It's kept in this browser.", true);
  }
}
function loadServerProfile(d, msg) {
  if (!d || !d.updatedAt) return;
  if (d.resume) { S.resume = d.resume; noteBase("loading your saved copy"); }
  S.verified = d.verified || []; S.bank = d.bank || []; S.facts = d.facts || []; S.elig = Object.keys(d.elig || {}).length ? d.elig : S.elig || {};
  for (const v of S.verified) S.checks[v.skill] = { on: true, ev: v.where };
  S.profileAt = S.serverAt = d.updatedAt; save(false);
  setMsg(msg);
  go(S.step, { replace: true });
}
async function pullProfile() {
  try {
    const d = await api("/api/me/data");
    const localEmpty = !S.resume && !S.verified.length && !S.bank.length; // application details alone must never push an empty profile over a saved one
    if (d.updatedAt && (localEmpty || d.updatedAt > (S.profileAt || 0))) {
      loadServerProfile(d, "Loaded your saved profile.");
      if (!Object.keys(d.elig || {}).length && Object.keys(S.elig || {}).length) pushProfile(); // details set before signing in join the saved profile
    }
    else if (!localEmpty || (!d.updatedAt && Object.keys(S.elig || {}).length)) { S.serverAt = d.updatedAt || 0; pushProfile(); } // nothing saved yet: details alone can't overwrite anything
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
  try { const r = await api("/auth/exchange", { method: "POST", body: { code: m[1] } }); token = r.token; try { localStorage.setItem(TOKEN, token); } catch {} await refreshMe(); setMsg("Signed in. Your profile will be remembered."); askNameIfMissing(); await pullProfile(); return true; }
  catch { setMsg("Sign-in didn't finish. Try again.", true); }
}
const loginUrl = id => API_BASE + "/auth/login?provider=" + encodeURIComponent(id) + "&return=" + encodeURIComponent(location.origin + location.pathname);
function openAccount() { renderAccount(); const d = $("acct"); if (!d.open) d.showModal(); }
// Every account has a name, so admins can tell people apart. New accounts are asked right after signing in.
// GitHub fills in the name, so its new accounts skip the name form: any sign-in without a saved birthday asks here.
function askBirthdayIfMissing() { if (me && me.user.name && !(S.elig || {}).birth) { openAccount(); const i = $("acctBirth"); if (i) i.focus(); } }
function askNameIfMissing() { if (me && !me.user.name) { openAccount(); const i = $("nameIn"); if (i) i.focus(); } }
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
  rate_limited: ERR.rate_limited, offline: ERR.offline, bot_check: ERR.bot_check
};
function emailMsg(text, bad) { const m = $("emailMsg"); if (m) { m.className = "status" + (bad ? " err" : ""); m.textContent = text; } }
async function sendCode(email) {
  try { const turnstile = await botToken($("emailBot")); await api("/auth/email/start", { method: "POST", body: { email, turnstile } }); emailFlow = { email }; return true; }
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
        emailFlow = null; await refreshMe(); if (me && me.user.name) $("acct").close(); else renderAccount(); setMsg("Signed in. Your profile will be remembered."); await pullProfile(); askBirthdayIfMissing();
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
  $("acctClose").hidden = gated();
  const b = $("acctBody");
  if (!me) {
    const intro = (gated() ? "<p><b>Make a free account to start, or sign in.</b></p>" : "") + "<p>Sign in so the tool remembers your record (resume, skills, experience and confirmed details) and builds on it every time. It's free" + (config.freeRuns ? ", with " + h(config.freeRuns) + " tailored resumes a month" : "") + ".</p>";
    const oauth = config.providers.map(p => '<a class="btn' + (config.emailLogin ? "" : " btn-solid") + '" href="' + h(loginUrl(p.id)) + '">Continue with ' + h(p.label) + "</a>").join("");
    let form = "";
    if (config.emailLogin && !emailFlow) form =
      '<form class="email-form" id="emailForm" novalidate><label class="f" for="emailIn">Email</label>' +
      '<div class="email-row"><input type="email" id="emailIn" autocomplete="email" inputmode="email" spellcheck="false" placeholder="name@example.com" required>' +
      '<button class="btn btn-solid" type="submit" id="emailSend">Send code</button></div><div class="bot" id="emailBot"></div>' +
      "<p class='dim small'>New here? This makes your account. We'll email you a 6-digit code; there's no password to remember.</p></form>";
    else if (config.emailLogin) form =
      '<form class="email-form" id="codeForm" novalidate><p>We sent a 6-digit code to <b>' + h(emailFlow.email) + "</b>. It works for 10 minutes. Check spam if it isn't there.</p>" +
      '<label class="f" for="codeIn">Code</label><div class="email-row"><input type="text" id="codeIn" class="code-in" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]*" maxlength="7" placeholder="123456" required>' +
      '<button class="btn btn-solid" type="submit" id="codeGo">Sign in</button></div>' +
      '<div class="row"><button class="linkish" type="button" id="codeResend">Send a new code</button><button class="linkish" type="button" id="codeBack">Use a different email</button></div><div class="bot" id="emailBot"></div></form>';
    const methods = form ? form + (oauth ? '<p class="or">or</p><div class="row oauth">' + oauth + "</div>" : "") : oauth ? '<div class="row">' + oauth + "</div>" : '<p class="dim">Sign-in isn\'t set up on this site yet.</p>';
    const anon = config.accounts ? '<p class="or">or</p><button class="btn" type="button" id="anonGo">Stay anonymous</button><p class="dim small">You get an account with a random name, like SwiftOtter, and no email. Only this browser can use it: if you sign out or clear this browser\'s data, there\'s no way back in.</p><div class="bot" id="anonBot"></div>' : "";
    const video = gated() ? "<p class='dim small'>New here? Watch the <a href='" + h($("helpVideo").href) + "' target='_blank' rel='noopener'>73-second how-to video</a>.</p>" : "";
    b.innerHTML = intro + methods + anon + video + '<p class="status" id="emailMsg" role="status" aria-live="polite"></p>' +
      '<p class="dim small">You must be 16 or older to make an account. By signing in you agree to the <a href="terms.html">Terms</a> and <a href="privacy.html">Privacy Policy</a>. Signing in with Google or GitHub using the same email reaches the same account. Your profile is remembered on the server; you can turn that off or delete everything at any time.</p>';
    wireEmail();
    if ($("anonGo")) $("anonGo").onclick = async () => {
      $("anonGo").disabled = true; emailMsg("Making your account...");
      try {
        const r = await api("/auth/anonymous", { method: "POST", body: { turnstile: await botToken($("anonBot")) } });
        token = r.token; try { localStorage.setItem(TOKEN, token); } catch {}
        await refreshMe(); $("acct").close(); setMsg(me ? "You're " + me.user.name + ". This browser stays signed in." : "Signed in.");
        await pullProfile(); askBirthdayIfMissing();
      } catch (e) { if ($("anonGo")) $("anonGo").disabled = false; emailMsg(EMAIL_ERR[e.code] || "The account couldn't be made. Try again.", true); }
    };
    return;
  }
  const u = me.user, use = me.usage;
  if (!u.name) {
    b.innerHTML = "<form class='email-form' id='nameForm' novalidate><p><b>One more step: your name and birthday</b></p><p class='dim small'>Your name labels your account" + (u.email ? " (" + h(u.email) + ")" : "") + ". It isn't added to any resume.</p>" +
      "<label class='f' for='nameIn'>Your name</label><input type='text' id='nameIn' autocomplete='name' maxlength='60' placeholder='e.g. Alex Rivera' required>" +
      "<label class='f' for='nameBirth'>Your birthday</label>" + birthInput("nameBirth", " required aria-describedby='birthWhy'") + "<p class='dim small' id='birthWhy'>Why we ask: " + h(BDAY_WHY) + " You can change it any time under Application details on Home.</p>" +
      "<div class='row'><button class='btn btn-solid' type='submit' id='nameSave'>Save</button></div>" +
      "<p class='status' id='nameMsg' role='status' aria-live='polite'></p></form><div class='row'><button class='btn' id='logoutBtn' type='button'>Sign out</button></div>";
    const nameMsg = (t, bad) => { $("nameMsg").className = "status" + (bad ? " err" : ""); $("nameMsg").textContent = t; };
    $("nameForm").onsubmit = async e => {
      e.preventDefault();
      const name = $("nameIn").value.replace(/\s+/g, " ").trim();
      if (name.length < 2 || name.length > 60 || !/^[\p{L}\p{M}][\p{L}\p{M}' .\u2019-]*$/u.test(name)) { nameMsg(ERR.name_invalid, true); $("nameIn").focus(); return; }
      const birth = $("nameBirth").value;
      if (ageOn(birth) == null || birthProblem(birth)) { nameMsg(birthProblem(birth) || "Add your birthday. It's only used to check age requirements in job postings.", true); $("nameBirth").focus(); return; }
      $("nameSave").disabled = true; nameMsg("Saving...");
      try { me = await api("/api/me", { method: "PATCH", body: { name } }); setElig({ birth }); renderAccount(); setMsg("Thanks, " + me.user.name.split(" ")[0] + ". You're signed in."); $("acct").close(); }
      catch (er) { $("nameSave").disabled = false; nameMsg(ERR[er.code] || ERR.upstream_error, true); $("nameIn").focus(); }
    };
    $("logoutBtn").onclick = async () => { try { await api("/auth/logout", { method: "POST" }); } catch {} signedOut(); $("acct").close(); };
    return;
  }
  const pct = use.limit ? Math.min(100, Math.round((use.used / use.limit) * 100)) : 0;
  const METHOD = { email: "Email code", google: "Google", github: "GitHub", anon: "this browser only (anonymous, no email)" };
  b.innerHTML = "<p><b>" + h(u.name || u.email || "Signed in") + "</b><br><span class='dim'>" + (u.name ? h(u.email) + "<br>" : "") + "Signs in with " + h((u.methods || [u.provider]).map(m => METHOD[m] || m).join(", ")) + "</span></p>" +
    (use.limit ? "<p>Tailored resumes this month: <b>" + use.used + " of " + use.limit + "</b></p><div class='meter' aria-hidden='true'><span style='width:" + pct + "%'></span></div><p class='dim small'>Resets " + h(new Date(use.resetsAt).toLocaleDateString(undefined, { month: "long", day: "numeric", timeZone: "UTC" })) + ".</p>" : "<p>Plan: <b>unlimited</b></p>") +
    (u.provider === "anon" ? "<p class='dim small'>Only this browser can use an anonymous account. If you sign out or clear this browser's data, there's no way back in.</p>" : "") +
    "<label class='f' for='acctBirth'>Birthday</label>" + birthInput("acctBirth", " aria-describedby='acctBirthWhy'") + "<p class='dim small' id='acctBirthWhy'>" + h(BDAY_WHY) + "</p>" +
    "<label class='toggle'><input type='checkbox' id='cloudSave'" + (u.cloudSave ? " checked" : "") + "><span><b>Remember my profile</b><br><span class='dim small'>Keeps your resume, verified skills, added experience and confirmed details on your account so every resume builds on them, on any device. Turning this off deletes them from the server.</span></span></label>" +
    "<div class='row'><button class='btn' id='exportBtn' type='button'>Download my data</button><button class='btn' id='logoutBtn' type='button'>Sign out</button>" + (u.admin ? "<a class='btn' href='admin.html'>Admin</a>" : "") + "</div>" +
    "<p style='margin-top:22px'><button class='linkish danger' id='deleteBtn' type='button'>Delete my account</button></p>";
  $("cloudSave").onchange = async e => {
    try { me = await api("/api/me", { method: "PATCH", body: { cloudSave: e.target.checked } }); if (e.target.checked) await pushProfile(); setMsg(e.target.checked ? "Your profile will be remembered." : "Your saved profile was deleted from the server."); }
    catch (er) { setMsg(failText(er), true); }
    renderAccount();
  };
  $("exportBtn").onclick = async () => { try { const d = await api("/api/me/export"); saveBlob(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" }), "resume-tailor-data.json"); } catch (er) { setMsg(failText(er), true); } };
  $("logoutBtn").onclick = async e => {
    if (u.provider === "anon" && !e.target.dataset.sure) { e.target.dataset.sure = "1"; e.target.textContent = "Press again: you can't sign back in to an anonymous account"; return; }
    try { await api("/auth/logout", { method: "POST" }); } catch {} signedOut(); setMsg("Signed out. This browser still has your work; use Clear this browser's data to remove it."); $("acct").close(); };
  $("deleteBtn").onclick = async e => {
    const btn = e.target;
    if (!btn.dataset.sure) { btn.dataset.sure = "1"; btn.textContent = "Press again to delete your account and everything saved with it"; return; }
    try { await api("/api/me", { method: "DELETE" }); signedOut(); setMsg("Your account and saved data were deleted."); $("acct").close(); } catch (er) { setMsg(failText(er), true); }
  };
}

/* ================= preview ================= */
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function marked(text, marks) {
  if (!marks || !marks.length || text == null) return h(text);
  // A finding about a whole line (a bullet, a skill, a heading) lights up the whole line.
  const line = marks.find(m => m.text && m.text === String(text));
  if (line) return '<mark class="flag ' + line.level + '">' + h(text) + "</mark>";
  const terms = marks.filter(m => m.term);
  if (!terms.length) return h(text);
  // Whole words only: a flagged "2" shouldn't light up the 2 in "12".
  const re = new RegExp("(?<![A-Za-z0-9])(" + terms.map(m => reEsc(m.term)).join("|") + ")(?![A-Za-z0-9])", "gi");
  return String(text).split(re).map((part, i) => { if (i % 2 === 0) return h(part); const m = terms.find(x => x.term.toLowerCase() === part.toLowerCase()); return '<mark class="flag ' + (m ? m.level : "") + '">' + h(part) + "</mark>"; }).join("");
}
function sheetHTML(r, marks) {
  if (!r) return '<div class="empty">Your resume prints here once Claude reads it.</div>';
  let o = '<p class="nm">' + marked(r.name, marks) + '</p><p class="ct">' + (r.contact || []).filter(c => c && String(c.text || "").trim()).map(c => h(c.text)).join(" | ") + "</p>";
  for (const s of (r.sections || []).filter(Boolean)) {
    o += "<h4>" + h(s.title) + "</h4>";
    if (s.kind === "skills") { for (const x of (s.rows || []).filter(Boolean)) o += '<div class="sk">' + (String(x.label || "").trim() ? "<b>" + h(x.label) + "</b>: " : "") + (x.items || []).map(i => marked(i, marks)).join(", ") + "</div>"; continue; }
    // Blank entries and bullets (a resume being written from scratch has some) aren't drawn.
    for (const e of (s.entries || []).filter(e => e && ["heading", "subheading", "date", "tools"].some(k => String(e[k] || "").trim()) || (e && (e.bullets || []).some(x => String(x).trim())))) {
      const f = k => marked(e[k], marks);
      if (s.kind === "projects") o += '<div class="e"><div class="r"><div><b>' + f("heading") + "</b>" + (e.subheading ? " | <i>" + f("subheading") + "</i>" : "") + (e.tools ? " | <i>" + f("tools") + "</i>" : "") + "</div><span>" + f("date") + "</span></div>";
      else o += '<div class="e"><div class="r"><b>' + f("heading") + "</b><span>" + f("date") + '</span></div><div class="r"><i>' + f("subheading") + "</i><span><i>" + f("location") + "</i></span></div>";
      const b = (e.bullets || []).filter(x => typeof x === "string" && x.trim());
      if (b.length) o += "<ul>" + b.map(x => "<li>" + marked(x, marks) + "</li>").join("") + "</ul>";
      o += "</div>";
    }
  }
  return o;
}
// The line above the page. It speaks up only when the resume is estimated to run past one page.
function setFit(text, over) { $("fit").textContent = text; $("fit").classList.toggle("over", !!over); }
function showView(which) { $("sheet").hidden = which !== "sheet"; $("pdfv").hidden = which !== "pdf"; if (which === "pdf") $("exKey").hidden = true; }
function showSheet(r, label, live, marks) {
  showView("sheet");
  // Before there's a resume, the page shows a made-up example of what you'll get, with its two notes.
  const example = !r && !live;
  $("exKey").hidden = !example; $("sheet").classList.toggle("example", example);
  if (example) { $("sheet").innerHTML = sheetHTML(EXAMPLE, EXAMPLE_MARKS); $("sheetLabel").textContent = "Example: a tailored resume"; setFit(""); return; }
  $("sheet").innerHTML = sheetHTML(r, marks);
  $("sheet").classList.toggle("live", !!live);
  if (!live && $("sheetLabel").textContent !== (label || "Preview")) $("sheet").scrollTop = 0;
  $("sheetLabel").textContent = label || "Preview";
  if (live) { setFit("Filling in as Claude writes..."); const sh = $("sheet"); sh.scrollTop = sh.scrollHeight; return; }
  if (marks && marks.length) { setFit("Highlighted: what to check."); return; }
  const over = r ? Math.ceil(estLines(r) - BUDGET) : 0;
  setFit(over > 0 ? "About " + over + " line" + (over > 1 ? "s" : "") + " over one page" : "", over > 0);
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
function findingsHTML(list, title, tag) {
  if (!list.length) return "";
  const name = { error: "Probably wrong", check: "Check this", style: "Polish" };
  const fix = f => f.fix === "sort" ? '<div class="row"><button class="btn" type="button" data-fix="sort" data-si="' + f.si + '">Put ' + h(f.where) + " in date order</button></div>"
    : f.fix === "group" ? '<div class="row"><button class="btn" type="button" data-fix="group">Group my skills</button></div>'
    : f.fix === "spell" ? '<div class="row">' + (f.suggestions || []).slice(0, 2).map(w => '<button class="btn" type="button" data-spellfix="' + h(f.word) + '" data-to="' + h(w) + '">Change to "' + h(w) + '"</button>').join("") + '<button class="linkish" type="button" data-spellignore="' + h(f.word) + '">Ignore "' + h(f.word) + '"</button></div>' : "";
  return '<div class="findings"><h3>' + h(title) + (tag ? ' <span class="tag">' + h(tag) + "</span>" : "") + "</h3>" + list.map(f => '<div class="finding ' + f.level + '"><span class="lvl">' + name[f.level] + ": " + h(f.where) + "</span><div>" + h(f.msg) + "</div>" + (f.text && f.text !== f.term ? "<q>" + h(f.text) + "</q>" : "") + fix(f) + "</div>").join("") + "</div>";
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
  setFit(doc.numPages === 1 ? "PDF, one page" : "PDF runs to " + doc.numPages + " pages. Use Trim to one page.", doc.numPages > 1);
  return doc.numPages;
}
const saveBlob = (blob, name) => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
/* ================= application details ================= */
const BDAY_WHY = "Some jobs only hire people who are 16 or 18 and older. Your birthday is used only to warn you when a posting has an age requirement you don't meet. It's never put on a resume, sent to Claude or shared.";
const birthInput = (id, extra = "") => '<input type="date" id="' + id + '" data-ebirth max="' + todayISO() + '" value="' + h((S.elig || {}).birth || "") + '"' + extra + ">";
// Saved with the profile, so the details follow the person to every device and every future job.
function setElig(patch) {
  const e = { ...(S.elig || {}), ...patch };
  for (const k of Object.keys(e)) if (!e[k]) delete e[k];
  S.elig = e; save(true);
}
const birthProblem = v => (v && ageOn(v) == null ? "That birthday isn't a past date. Check the year." : v && ageOn(v) < MIN_AGE ? "You must be " + MIN_AGE + " or older to use Resume Tailor (see the Terms), so that birthday can't be saved." : "");
const isBirth = t => t.hasAttribute && t.hasAttribute("data-ebirth") && t.id !== "nameBirth";
function eligChanged() { if (S.step === 0) renderHome(); if (S.step === 3) renderGap(); }
// A birthday is saved when the field is left (a date picker sets it unfocused), never mid-typing: redrawing would drop the focus.
function commitBirth(t) {
  if (t.value === ((S.elig || {}).birth || "")) return;
  const bad = birthProblem(t.value);
  if (bad) { setMsg(bad, true); return; }
  setElig({ birth: t.value }); setMsg(t.value ? "Birthday saved. You're " + ageOn(t.value) + "." : "Birthday removed."); eligChanged();
}
document.addEventListener("change", e => {
  const t = e.target;
  if (t.dataset.elig) { setElig({ [t.dataset.elig]: t.checked }); eligChanged(); }
  else if (isBirth(t) && document.activeElement !== t) commitBirth(t);
});
document.addEventListener("focusout", e => { if (isBirth(e.target)) commitBirth(e.target); });
/* ================= steps ================= */
const NAMES = ["Resume", "Record", "Job", "Result"];
function canGo(n) { return n === 0 || n === 1 || (n === 2 && !!S.resume) || (n === 3 && !!S.resume && S.verified.length > 0) || (n === 4 && !!S.result); }
// Steps are in the browser history, so Back and Forward move between them.
function go(n, opt = {}) {
  if (!canGo(n)) return;
  const moved = S.step !== n;
  S.step = n; save(false);
  // The top bar speaks for the step you're on, not a step you left.
  if (moved) { const st = $("s" + n); setMsg(st ? st.textContent : "", !!st && st.classList.contains("err")); }
  if (!opt.fromHistory && !/^#login/.test(location.hash)) {
    const hash = n === 0 ? "#home" : "#step-" + n;
    try { if (moved && !opt.replace) history.pushState({ step: n }, "", hash); else history.replaceState({ step: n }, "", hash); } catch {}
  }
  for (let i = 0; i <= 4; i++) $("p" + i).hidden = i !== n;
  const done = [!!S.resume, S.verified.length > 0, !!S.gap, !!S.result];
  $("steps").innerHTML = '<li class="home-item"><button type="button" data-go="0"' + (n === 0 ? ' class="is-active" aria-current="page"' : "") + '><kbd>0</kbd><span class="lbl">Home</span></button></li>' +
    NAMES.map((t, i) => '<li><button type="button" data-go="' + (i + 1) + '"' + (i + 1 === n ? ' class="is-active" aria-current="step"' : "") + (canGo(i + 1) ? "" : " disabled") + "><kbd>" + (i + 1) + '</kbd><span class="lbl">' + t + (done[i] && i + 1 !== n ? '<span class="done"> (done)</span>' : "") + "</span></button></li>").join("");
  // On a narrow screen the tape scrolls; keep the current mark in view.
  { const ol = $("steps"), cur = ol.querySelector(".is-active"); if (cur && ol.scrollWidth > ol.clientWidth) ol.scrollLeft = cur.offsetLeft - (ol.clientWidth - cur.offsetWidth) / 2; }
  if (n === 0) renderHome();
  if (n === 1) renderReadChecks();
  if (n === 2) { renderSkills(); renderBank(); $("grp2Row").hidden = !S.resume; }
  if (n === 3) renderGap();
  if (n === 4) renderResult();
  else showSheet(S.resume, n === 0 ? "Your base resume" : "Your resume");
  // When the person moved on, bring the new step's heading into view and give it focus.
  if (moved && !opt.replace) { const hd = $("p" + n).querySelector("h2"); if (hd.getBoundingClientRect().top < 0) hd.scrollIntoView({ block: "start" }); hd.focus({ preventScroll: true }); }
}
window.addEventListener("popstate", e => { const n = e.state ? e.state.step : (location.hash === "#home" ? 0 : null); if (n != null && canGo(n)) go(n, { fromHistory: true }); });
for (const id of ["homeLink"]) $(id).addEventListener("click", e => { e.preventDefault(); go(0); });
$("steps").addEventListener("click", e => { const b = e.target.closest("[data-go]"); if (b) go(+b.dataset.go); });

/* ================= home ================= */
// Past resumes (newest first) live in S.history; each one can be opened again in step 4.
const HISTORY_MAX = 200;
// Each saved resume is filed under its job and company. If Claude couldn't tell them from the posting,
// the posting's first line stands in, and the person can rename it.
function jobLine(job) {
  const line = String(job || "").split(/\n/).map(x => x.trim()).find(Boolean) || "";
  const t = line.replace(/^(job title|position|role)\s*:\s*/i, "");
  return t.length > 70 ? t.slice(0, 67).replace(/\s+\S*$/, "") + "..." : t;
}
const pastName = it => it.title || it.role || it.jobLine || "Tailored resume";
const pastCompany = it => (it.title ? "" : it.company || "");
const STATUS = [["saved", "Not applied yet"], ["applied", "Applied"], ["interviewing", "Interviewing"], ["offer", "Offer"], ["rejected", "Not moving forward"], ["withdrawn", "Withdrew"]];
const todayISO = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
let entryNo = new Map();
function pastRow(it) {
  const id = h(it.id), name = h(pastName(it)), status = it.status || "saved";
  const meta = ["Made " + when(it.at) + (it.updated && it.updated - it.at > 60000 ? ", edited " + when(it.updated) : ""), matchText(it.match), it.cover ? "Cover letter written" : ""].filter(Boolean).join(". ");
  return '<li class="past-row" data-id="' + id + '"><span class="past-no">' + String(entryNo.get(it.id) || 0).padStart(3, "0") + '</span><div class="past-main"><b>' + name + "</b>" + (pastCompany(it) ? '<span class="dim"> at ' + h(pastCompany(it)) + "</span>" : "") + '<div class="dim small">' + h(meta) + ".</div>" +
    '<div class="track"><label class="sr" for="st-' + id + '">Where the application for ' + name + ' stands</label><select id="st-' + id + '" data-status="' + id + '" class="st-' + status + '">' + STATUS.map(([k, lab]) => '<option value="' + k + '"' + (k === status ? " selected" : "") + ">" + lab + "</option>").join("") + "</select>" +
    (status !== "saved" ? '<label class="track-date">Applied on <input type="date" data-applied="' + id + '" value="' + h(it.appliedOn || "") + '"></label>' : "") + "</div>" +
    '<details class="track-note"' + (it.note ? " open" : "") + '><summary>' + (it.note ? "Note" : "Add a note") + '</summary><label class="sr" for="nt-' + id + '">Note about ' + name + '</label><textarea id="nt-' + id + '" rows="2" maxlength="500" data-note="' + id + '" placeholder="e.g. Recruiter: Sam Lee. Interview on the 14th.">' + h(it.note || "") + "</textarea></details>" +
    '<form class="ren-form" data-renform="' + id + '" hidden><label class="sr" for="ren-' + id + '">New name for this resume</label><div class="email-row"><input type="text" id="ren-' + id + '" maxlength="120" value="' + h(pastName(it) + (pastCompany(it) ? " at " + pastCompany(it) : "")) + '"><button class="btn" type="submit">Save</button></div></form></div>' +
    '<div class="past-acts"><button class="btn" type="button" data-open="' + id + '" aria-label="Open ' + name + '">Open</button><button class="linkish" type="button" data-tex="' + id + '">.tex</button><button class="linkish" type="button" data-ren="' + id + '" aria-label="Rename ' + name + '">Rename</button><button class="linkish danger" type="button" data-del="' + id + '">Delete</button></div></li>';
}
// Tracker changes save at once and follow the person to other devices.
let notePush = null;
$("pastList").addEventListener("change", e => {
  const sid = e.target.dataset.status, aid = e.target.dataset.applied;
  const it = (S.history || []).find(x => x.id === (sid || aid)); if (!it) return;
  if (sid) { it.status = e.target.value; it.statusAt = Date.now(); if (it.status !== "saved" && !it.appliedOn) it.appliedOn = todayISO(); }
  if (aid) it.appliedOn = e.target.value;
  save(false); pushResume(it);
  if (sid) { renderHome(); const el = $("st-" + it.id); if (el) el.focus(); homeMsg("Marked " + pastName(it) + ": " + STATUS.find(x => x[0] === it.status)[1].toLowerCase() + "."); }
});
$("pastList").addEventListener("input", e => {
  const nid = e.target.dataset.note; if (!nid) return;
  const it = (S.history || []).find(x => x.id === nid); if (!it) return;
  it.note = e.target.value.slice(0, 500); save(false);
  clearTimeout(notePush); notePush = setTimeout(() => pushResume(it), 800);
});
$("pastStatus").addEventListener("change", renderHome);
const newId = () => "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
function remember() {
  const R = S.result; if (!R) return;
  if (!R.id) { R.id = newId(); R.at = Date.now(); }
  const g = S.gap || {}, prev = (S.history || []).find(x => x.id === R.id) || {};
  const it = { id: R.id, at: R.at, updated: Date.now(), role: g.role || "", company: g.company || "", title: prev.title || "", jobLine: prev.jobLine || jobLine(S.job), job: S.job || "",
    status: prev.status || "saved", statusAt: prev.statusAt, appliedOn: prev.appliedOn || "", note: prev.note || "", cover: R.cover || null, template: R.template || "jake",
    match: matchSummary(g, { yes: R.yes || [], resume: S.resume, bank: S.bank, verified: S.verified, facts: S.facts }), resume: R.resume, notes: R.notes, changes: R.changes, cut: R.cut, warnings: R.warnings, findings: R.findings, yes: R.yes, suggestions: R.suggestions, added: R.added, gap: g, answers: S.answers };
  S.history = [it, ...(S.history || []).filter(x => x.id !== it.id)].slice(0, HISTORY_MAX);
  save(false); pushResume(it);
}
function openPast(id) {
  const it = (S.history || []).find(x => x.id === id); if (!it) return;
  S.gap = it.gap || {}; S.answers = it.answers || {}; S.job = it.job || ""; S.strong = {};
  S.result = { id: it.id, at: it.at, resume: it.resume, cover: it.cover || null, template: it.template || "jake", notes: it.notes || [], changes: it.changes || [], cut: it.cut || [], warnings: it.warnings || [], findings: it.findings || [], yes: it.yes || [], suggestions: it.suggestions || [], added: it.added || [], pages: null };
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
  else acts.push('<button class="btn" type="button" data-home-general>General resume</button><button class="btn btn-solid" type="button" data-home-go="' + (S.verified.length ? 3 : 2) + '">Tailor for a new job</button>');
  $("homeActions").innerHTML = acts.join("");
  $("homeHint").hidden = !!S.resume;
  $("homeHint").textContent = "Start by reading your resume. After that, this page keeps every resume you tailor, where each application stands, and your whole record.";

  $("grp0Row").hidden = !S.resume;
  // Your base resume comes first: everything else is built from it.
  if (S.resume) {
    $("hBase").innerHTML = '<div class="base"><div class="base-thumb" aria-hidden="true"><div class="sheet">' + sheetHTML(S.resume) + '</div></div><div class="base-info"><b class="base-name">' + h(S.resume.name || "Your resume") + '</b>' +
      '<p class="dim small">Every tailored resume starts from this one. Nothing that isn\'t here or in your record gets added.</p>' +
      '<div class="row"><button class="btn" type="button" data-home-go="1">Edit</button><button class="btn" type="button" id="basePdfHome">Download PDF</button><button class="linkish" type="button" id="baseTexHome">.tex</button></div>' +
      '<div class="row undo-row"><button class="btn" id="undo0" type="button" data-undo="-1">Undo</button><button class="btn" id="redo0" type="button" data-undo="1">Redo</button></div></div></div>';
    $("basePdfHome").onclick = () => { tidy(S.resume); pdfButton($("basePdfHome"), S.resume, $("s0"), "Your base resume (PDF)"); };
    mountContact("0");
    $("baseTexHome").onclick = () => saveBlob(new Blob([buildTex(tidy(JSON.parse(J(S.resume))))], { type: "application/x-tex" }), resumeFile(S.resume.name) + ".tex");
  } else $("hBase").innerHTML = '<p class="dim">You haven\'t added your resume yet. Start there: it becomes the base every tailored resume is built from.</p>';

  // Application details: birthday (age stays current) and the yes/no questions forms ask
  const age = ageOn((S.elig || {}).birth);
  $("hApp").innerHTML = '<div class="app-birth"><label class="f" for="hBirth">Birthday</label><div class="row">' + birthInput("hBirth", ' aria-describedby="hBirthWhy"') + '<span class="dim" id="hAge">' + (age != null ? "Age " + age : "Not added") + '</span></div><p class="dim small" id="hBirthWhy">' + h(BDAY_WHY) + "</p></div>" +
    DETAILS.map(d => '<label class="toggle"><input type="checkbox" data-elig="' + d.key + '"' + ((S.elig || {})[d.key] ? " checked" : "") + "><span>" + h(d.label) + "</span></label>").join("");

  // Resumes you've tailored, filed by job and company, with where each application stands
  const hist = S.history || [];
  entryNo = new Map([...hist].sort((a, b) => (a.at || 0) - (b.at || 0)).map((x, i) => [x.id, i + 1]));
  $("pastStatusRow").hidden = hist.length < 2;
  $("pastFilterRow").hidden = hist.length < 4;
  const counts = Object.fromEntries(STATUS.map(([k]) => [k, hist.filter(it => (it.status || "saved") === k).length]));
  $("pastCounts").textContent = STATUS.filter(([k]) => k !== "saved" && counts[k]).map(([k, lab]) => counts[k] + " " + lab.toLowerCase()).join(", ");
  const sel = $("pastStatus"), keep = sel.value || "all";
  sel.innerHTML = '<option value="all">All (' + hist.length + ")</option>" + STATUS.map(([k, lab]) => '<option value="' + k + '">' + lab + " (" + counts[k] + ")</option>").join("");
  sel.value = keep;
  const q = hist.length < 4 ? "" : $("pastFilter").value.trim().toLowerCase(), st = hist.length < 2 ? "all" : sel.value;
  const shown = hist.filter(it => (st === "all" || (it.status || "saved") === st) && (!q || [pastName(it), it.company, it.role, it.jobLine, it.note].join(" ").toLowerCase().includes(q)));
  $("pastList").innerHTML = hist.length ? (shown.length ? '<ul class="past">' + shown.map(it => pastRow(it)).join("") + "</ul>" : '<p class="empty-note">No saved resume matches that.</p>')
    : '<p class="empty-note">' + (S.resume ? "No applications yet. Each resume you tailor is filed here under its job and company, with where the application stands." : "Resumes you tailor will be filed here under their job and company.") + "</p>";
  // One line that says where things stand: applications by status, and this month's free resumes.
  const sum = hist.length ? [hist.length + " application" + (hist.length > 1 ? "s" : ""), ...STATUS.filter(([k]) => k !== "saved" && counts[k]).map(([k, lab]) => counts[k] + " " + lab.toLowerCase())] : [];
  if (me && me.usage && me.usage.limit) { const left = Math.max(0, me.usage.limit - me.usage.used); sum.push(left + " of " + me.usage.limit + " free tailored resumes left this month"); }
  $("homeSum").textContent = sum.join(" · ");

  // Where the saved data lives, next to the button that clears it
  $("dataHint").textContent = me && me.user.cloudSave ? "Your base resume, record and tailored resumes are kept in this browser and on your account, so they follow you to other devices. Clearing removes them from both; your account stays." : me ? "Your base resume, record and tailored resumes are kept in this browser only (Remember my profile is off). Clearing removes them." : "Your base resume, record and tailored resumes are kept in this browser only. Clearing removes them.";

  // Skills: the ones on the resume, then the ones you added (editable)
  const onRes = resumeSkills(), onSet = new Set(onRes.map(x => String(x).trim()));
  const added = Object.entries(S.checks).filter(([k, c]) => c.on && !onSet.has(k));
  $("hSkills").innerHTML = (onRes.length ? '<p class="sub-k">On your resume</p><ul class="chips-ui">' + onRes.map(x => "<li>" + h(x) + "</li>").join("") + "</ul>" : "") +
    '<p class="sub-k">Added by you' + (added.length ? "" : ": none yet") + "</p>" +
    (added.length ? '<ul class="hlist">' + added.map(([k, c]) => '<li class="hrow"><b>' + h(k) + '</b><label class="sr" for="hw-' + h(k) + '">Where you used ' + h(k) + '</label><input type="text" id="hw-' + h(k) + '" data-hwhere="' + h(k) + '" value="' + h(c.ev || "") + '" placeholder="Optional: where"><button class="linkish danger" type="button" data-hskdel="' + h(k) + '" aria-label="Remove ' + h(k) + '">Remove</button></li>').join("") + "</ul>" : "");

  // Experience: entries on the resume (read-only here), then experience you added
  let ex = "";
  for (const sec of (S.resume && S.resume.sections) || []) {
    if (sec.kind === "skills" || !(sec.entries || []).length) continue;
    ex += '<p class="sub-k">' + h(sec.title) + " (on your resume)</p><ul class=\"hlist\">" + sec.entries.map(e => '<li class="hrow ro"><b>' + h(e.heading) + "</b>" + (e.subheading ? '<span class="dim">' + h(e.subheading) + "</span>" : "") + '<span class="dim small">' + h(e.date || "") + "</span></li>").join("") + "</ul>";
  }
  const KINDS = { experience: "Job or internship", projects: "Project", other: "Club, activity or research" };
  ex += '<p class="sub-k">Added by you' + (S.bank.length ? "" : ": none yet") + "</p>" + (S.bank.length ? '<ul class="hlist">' + S.bank.map((e, i) => '<li class="hrow bank-row"><div><b>' + h(e.heading) + "</b>" + (e.subheading ? '<span class="dim">, ' + h(e.subheading) + "</span>" : "") + '<div class="dim small">' + h([KINDS[e.kind], e.date, e.tools].filter(Boolean).join("; ")) + "</div>" + (e.bullets.length ? "<ul>" + e.bullets.map(b => "<li>" + h(b) + "</li>").join("") + "</ul>" : "") + '</div><button class="linkish danger" type="button" data-hbankdel="' + i + '" aria-label="Remove ' + h(e.heading) + '">Remove</button></li>').join("") + "</ul>" : "");
  $("hExp").innerHTML = S.resume || S.bank.length ? ex : '<p class="dim small">Read your resume first; its entries show up here.</p>';

  // Confirmed details
  $("hFacts").innerHTML = S.facts.length ? '<ul class="hlist">' + S.facts.map((f, i) => '<li class="hrow bank-row"><div><span class="dim small">' + h(f.about) + "</span><div>" + h(f.fact) + '</div></div><button class="linkish danger" type="button" data-hfactdel="' + i + '" aria-label="Remove this detail">Remove</button></li>').join("") + "</ul>" : '<p class="dim small">None yet. The gap report asks for these, or add one below.</p>';
  const opts = [...((S.resume && S.resume.sections) || []).filter(x => x.kind !== "skills").flatMap(x => (x.entries || []).map(entryLabel)), ...S.bank.map(entryLabel)].filter(Boolean);
  $("hFactAbout").innerHTML = opts.length ? opts.map(o => '<option value="' + h(o) + '">' + h(o) + "</option>").join("") : '<option value="">Add experience first</option>';
  $("hFactAdd").disabled = !opts.length;
}
for (const id of ["homeActions", "hBase"]) $(id).addEventListener("click", e => { const b = e.target.closest("[data-home-go]"); if (b) go(+b.dataset.homeGo); if (e.target.closest("[data-home-general]")) {
  // The general resume is built from the record, so step 2 comes first, as for a tailored one.
  if (canGo(3)) { go(3); $("general").click(); }
  else { go(2); $("s2").className = "status"; $("s2").textContent = "Save your record first. Then choose Build a general resume at the bottom of the next step."; }
} });
$("pastFilter").addEventListener("input", renderHome);
$("pastList").addEventListener("submit", e => {
  const f = e.target.closest("[data-renform]"); if (!f) return; e.preventDefault();
  const it = (S.history || []).find(x => x.id === f.dataset.renform); if (!it) return;
  it.title = f.querySelector("input").value.replace(/\s+/g, " ").trim().slice(0, 120); it.updated = Date.now();
  save(false); pushResume(it); renderHome(); homeMsg(it.title ? "Renamed." : "Name reset to the job and company.");
});
$("pastList").addEventListener("click", e => {
  const o = e.target.closest("[data-open]"), t = e.target.closest("[data-tex]"), d = e.target.closest("[data-del]"), r = e.target.closest("[data-ren]");
  if (r) { const f = $("pastList").querySelector('[data-renform="' + r.dataset.ren + '"]'); f.hidden = !f.hidden; if (!f.hidden) f.querySelector("input").select(); return; }
  if (o) openPast(o.dataset.open);
  if (t) { const it = S.history.find(x => x.id === t.dataset.tex); if (it) saveBlob(new Blob([buildTex(tidy(JSON.parse(J(it.resume))))], { type: "application/x-tex" }), resumeFile(it.resume && it.resume.name) + ".tex"); }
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
  // A first visit opens with what the tool does and what it won't; once there's a resume, straight to work.
  $("intro").hidden = $("after").hidden = !!S.resume; $("readyBox").hidden = !S.resume;
  mountContact("1");
  const f = S.resume && S.text ? checkExtraction(S.text, S.resume) : [];
  $("readChecks").innerHTML = findingsHTML(f, f.length ? "Compare these with your original" : "");
  // Structure worth fixing before tailoring, whether the resume came from a PDF or was started here.
  $("baseNotes").innerHTML = S.resume ? findingsHTML(checkBase(S.resume), "Suggestions for your base resume", "Optional") : "";
  clearTimeout(baseSpellTimer); baseSpellTimer = setTimeout(() => spellInto("baseSpell", S.resume, "base"), 400);
}
let baseSpellTimer = null;
$("baseNotes").addEventListener("click", e => {
  const b = e.target.closest("[data-fix]"); if (!b) return;
  if (b.dataset.fix === "group") { startGrouping(1); return; }
  const sec = S.resume.sections[+b.dataset.si]; if (!sec) return;
  sec.entries = sortByDate(sec.entries); noteBase("putting " + sec.title + " in date order"); save(true); showSheet(S.resume, "Your resume"); remountBaseEditor(); renderReadChecks();
  $("s1").className = "status"; $("s1").textContent = "Put " + sec.title + " in date order, most recent first.";
});
function remountBaseEditor() { if (!$("baseEditor").hidden) mountEditor($("baseEditor"), S.resume, { onChange: baseEdited }); }
function baseEdited(r) { save(true); showSheet(r, "Your resume"); renderReadChecks(); }
// Start from scratch: a blank resume in the usual student order, filled in by hand. Claude adds nothing to it.
$("scratch").addEventListener("click", () => {
  const b = $("scratch");
  if (S.resume && !b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "Press again to replace your current resume with a blank one"; return; }
  delete b.dataset.sure; b.textContent = "Start one from scratch";
  S.resume = blankResume(); S.text = ""; S.result = null; S.gap = null; noteBase("starting from scratch"); save(true);
  $("fixBox").hidden = false; $("baseEditor").hidden = false; $("editBase").setAttribute("aria-expanded", "true"); $("editBase").textContent = "Done editing";
  mountEditor($("baseEditor"), S.resume, { onChange: baseEdited });
  showSheet(S.resume, "Your resume"); renderReadChecks();
  $("s1").className = "status"; $("s1").textContent = "Fill in your resume below, one entry at a time. Only add what's true; nothing gets added for you.";
  const first = $("baseEditor").querySelector('input[data-f="name"]'); if (first) first.focus();
});
$("read").addEventListener("click", async () => {
  const text = ($("paste").value || S.text || "").trim();
  if (text.length < 80) { $("s1").className = "status err"; $("s1").textContent = "Add your resume first: choose the PDF or paste the text."; return; }
  S.text = text; $("read").disabled = true;
  const r = await callClaude("extract", { text: text.slice(0, 40000) }, { stopBtn: $("stop1"), statusEl: $("s1"), label: "Claude is reading your resume...", onText: livePreview(p => p, "Reading your resume") });
  $("read").disabled = false;
  if (r === null) { showSheet(S.resume, "Your resume"); return; }
  if (!okResume(r)) { $("s1").className = "status err"; $("s1").textContent = ERR.invalid_json; return; }
  S.resume = r; S.result = null; S.gap = null; noteBase("reading your resume"); save(true); renderUndo();
  const f = checkExtraction(text, r);
  $("s1").textContent = f.length ? "Done, but " + f.length + " thing" + (f.length > 1 ? "s" : "") + " didn't match your original. Check them below." : "Done. Every fact matched your original. Give the preview a quick look anyway.";
  $("fixBox").hidden = false; $("pasteBox").open = false; go(1);
  $("readyBox").scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
});
$("fixBtn").addEventListener("click", async () => {
  const note = $("fix").value.trim(); if (!note || !S.resume) return;
  $("fixBtn").disabled = true;
  const r = await callClaude("fix", { resume: S.resume, note }, { stopBtn: $("stop1"), statusEl: $("s1"), label: "Applying your correction...", onText: livePreview(p => p, "Applying your correction") });
  $("fixBtn").disabled = false;
  if (r === null) { showSheet(S.resume, "Your resume"); return; }
  if (!okResume(r)) { $("s1").className = "status err"; $("s1").textContent = ERR.invalid_json; return; }
  S.resume = r; noteBase("Claude's correction"); save(true); $("fix").value = ""; $("s1").textContent = "Fixed. Check the preview again."; showSheet(r, "Your resume"); renderReadChecks();
});
async function pdfButton(btn, resume, statusEl, label) {
  btn.disabled = true; statusEl.className = "status"; statusEl.textContent = "Making your PDF...";
  try { const blob = await compilePdf(resume); await showPdf(blob, label); saveBlob(blob, resumeFile(resume.name) + ".pdf"); statusEl.textContent = "PDF downloaded."; return blob; }
  catch (e) { statusEl.className = "status err"; statusEl.textContent = e && e.code === "login_required" ? ERR.login_required : e && e.code === "compile_failed" ? "The PDF didn't compile. Download the .tex and open it in Overleaf instead." : "Couldn't make the PDF right now. Try again in a minute."; return null; }
  finally { btn.disabled = false; }
}
$("basePdf").addEventListener("click", () => { tidy(S.resume); save(true); remountBaseEditor(); pdfButton($("basePdf"), S.resume, $("s1"), "Your resume (PDF)"); });
$("editBase").addEventListener("click", () => {
  const box = $("baseEditor"), open = box.hidden;
  box.hidden = !open; $("editBase").setAttribute("aria-expanded", String(open)); $("editBase").textContent = open ? "Done editing" : "Edit by hand";
  if (open) mountEditor(box, S.resume, { onChange: baseEdited });
  else { tidy(S.resume); save(true); renderReadChecks(); showSheet(S.resume, "Your resume"); }
});
$("to2").addEventListener("click", () => {
  // Check a tidied copy first, so a half-filled resume keeps its blank lines to fill in.
  const t = tidy(JSON.parse(J(S.resume)));
  if (!String(t.name || "").trim() || !(t.sections || []).some(x => (x.entries || []).length)) { $("s1").className = "status err"; $("s1").textContent = "Add your name and at least one entry first."; return; }
  S.resume = t; noteBase("removing blank lines"); save(true); remountBaseEditor();
  go(2);
});

/* ================= contact and links ================= */
// The line under the name. Email and LinkedIn are strongly suggested, never required; at most five lines,
// three of them links; links worth adding are suggested from the posting and the major, never added for you.
const kindName = k => (CONTACT_KINDS.find(x => x[0] === k) || [k, "Link"])[1];
function contactHTML(r, where, posting) {
  const c = r.contact || (r.contact = []), n = contactCounts(c), miss = missingBasics(c), sugg = suggestLinks({ posting, major: S.major || "", contact: c });
  const rows = c.map((x, i) => '<div class="ct-row"><label class="sr" for="ck' + where + i + '">What line ' + (i + 1) + ' is</label><select id="ck' + where + i + '" data-ckind="' + i + '">' +
      CONTACT_KINDS.map(([k, lab]) => '<option value="' + k + '"' + (k === x.kind ? " selected" : "") + ">" + lab + "</option>").join("") + "</select>" +
      '<label class="sr" for="ct' + where + i + '">' + h(kindName(x.kind)) + '</label><input type="text" id="ct' + where + i + '" data-ctext="' + i + '" value="' + h(x.text) + '" placeholder="' + h(PLACEHOLDER[x.kind] || "") + '" maxlength="120" autocomplete="off" spellcheck="false">' +
      '<button class="linkish danger" type="button" data-cdel="' + i + '" aria-label="Remove ' + h(kindName(x.kind)) + (x.text ? " " + h(x.text) : "") + '">Remove</button></div>').join("");
  const note = miss.length ? '<div class="ct-note"><p><b>Add ' + miss.map(kindName).join(" and ") + ".</b> Recruiters look for an email address and a LinkedIn profile first. Leave them off only if you have a reason to.</p><div class=\"row\">" +
      miss.filter(k => k === "email" ? n.canAddLine : n.canAddLink).map(k => '<button class="btn" type="button" data-cadd="' + k + '">Add ' + kindName(k) + "</button>").join("") + "</div></div>" : "";
  const sg = sugg.length ? '<div class="ct-sugg"><p><b>' + (posting ? "Worth adding for this job" : "Worth adding for your field") + '</b></p><ul>' + sugg.map(x => '<li><button class="btn" type="button" data-cadd="' + x.kind + '">Add ' + h(x.label) + '</button><span class="dim small">' + h(x.why) + "</span></li>").join("") + "</ul></div>" : "";
  const add = '<div class="row">' + (n.canAddLine ? '<button class="linkish" type="button" data-cadd="">Add a line</button>' : '<span class="dim small">That\'s the most that fit. Remove a line to add another.</span>') + "</div>";
  return { rows, aside: note + sg + add };
}
// where: "1" (step 1), "0" (Home) or "4" (the result, which also updates the tailored copy).
function mountContact(where, asideOnly = false) {
  const box = $("ctBox" + where); if (!box || !S.resume) { if (box) box.innerHTML = ""; return; }
  const posting = where === "4" ? S.job || "" : "";
  const { rows, aside } = contactHTML(S.resume, where, posting);
  // While typing, only the reminders below the lines change, so a click on Remove is never lost to a redraw.
  if (asideOnly && box.querySelector(".ct-aside")) { box.querySelector(".ct-aside").innerHTML = aside; return; }
  box.innerHTML = '<h3>Contact and links</h3><p class="dim small">The line under your name. Up to ' + MAX_LINES + " lines, at most " + MAX_LINKS + ' of them links.</p><div class="ct-rows">' + rows + '</div><div class="ct-aside">' + aside + "</div>";
}
let contactTimer = null;
function contactChanged(where, structural) {
  noteBase(structural ? "a contact line" : "contact details"); save(true); showSheet(S.resume, "Your resume");
  mountContact(where, !structural);
  if (where === "4" && S.result) {
    S.result.resume.contact = JSON.parse(J(S.resume.contact));
    clearTimeout(contactTimer); contactTimer = setTimeout(() => { remember(); if ($("texOut")) $("texOut").textContent = buildTex(tidy(JSON.parse(J(S.result.resume))), { template: S.result.template || "jake" }); makePdf(S.result); }, 900);
  }
}
for (const where of ["0", "1", "4"]) {
  document.addEventListener("input", e => { const box = e.target.closest("#ctBox" + where); if (!box) return; const i = e.target.dataset.ctext; if (i == null) return; const c = S.resume.contact[+i]; c.text = e.target.value; c.url = contactUrl(c.kind, c.text); contactChanged(where, false); });
  document.addEventListener("change", e => {
    const box = e.target.closest("#ctBox" + where); if (!box) return;
    const i = e.target.dataset.ckind;
    if (i != null) {
      const c = S.resume.contact[+i], others = S.resume.contact.filter((x, j) => j !== +i && isLink(x.kind)).length;
      if (isLink(e.target.value) && !isLink(c.kind) && others >= MAX_LINKS) { e.target.value = c.kind; ctMsg(where, "That's already " + MAX_LINKS + " links, the most that fit. Remove one first."); return; }
      c.kind = e.target.value; c.url = contactUrl(c.kind, c.text); contactChanged(where, true); return;
    }
  });
  document.addEventListener("click", e => {
    const box = e.target.closest("#ctBox" + where); if (!box) return;
    const add = e.target.closest("[data-cadd]"), del = e.target.closest("[data-cdel]");
    if (del) { S.resume.contact.splice(+del.dataset.cdel, 1); contactChanged(where, true); return; }
    if (!add) return;
    const n = contactCounts(S.resume.contact), kind = add.dataset.cadd || (n.canAddLink ? "website" : "phone");
    if (!n.canAddLine || (isLink(kind) && !n.canAddLink)) { ctMsg(where, "That's the most lines that fit. Remove one to add another."); return; }
    S.resume.contact.push({ kind, text: "", url: "" }); contactChanged(where, true);
    const ins = $("ctBox" + where).querySelectorAll("[data-ctext]"); ins[ins.length - 1].focus();
  });
}
function ctMsg(where, t) { const id = where === "0" ? "s0" : where === "4" ? "s4" : "s1"; $(id).className = "status err"; $(id).textContent = t; }

/* ================= skill groups ================= */
// Claude suggests groups for the skills on the base resume and the ones in the record; the person
// renames groups, chooses where unclear skills go, and decides on soft skills before anything changes.
const GRP = { 0: { box: "grp0", status: "s0", stop: "stop0" }, 1: { box: "grp1", status: "s1", stop: "stop1" }, 2: { box: "grp2", status: "s2", stop: "stop2" } };
let grouping = null;
function skillPool() {
  const seen = new Set(), out = [];
  for (const x of [...resumeSkills(), ...S.verified.map(v => v.skill)]) { const k = String(x || "").trim(); if (k && !seen.has(k.toLowerCase())) { seen.add(k.toLowerCase()); out.push(k); } }
  return out;
}
async function startGrouping(where) {
  const g = GRP[where], st = $(g.status), pool = skillPool();
  if (pool.length < 2) { st.className = "status err"; st.textContent = "Add a few skills first: tick the ones you've used in step 2, or add your own."; return; }
  const sk = (S.resume.sections || []).find(x => x.kind === "skills");
  const r = await callClaude("group", { skills: pool, rows: ((sk && sk.rows) || []).map(x => ({ label: x.label })), major: S.major || "" }, { stopBtn: $(g.stop), statusEl: st, label: "Grouping your skills..." });
  if (r === null) return;
  if (!r || !Array.isArray(r.groups)) { st.className = "status err"; st.textContent = ERR.invalid_json; return; }
  // Every skill is placed exactly once and spelled as the person wrote it; anything Claude dropped is asked about.
  const key = x => String(x ?? "").trim().toLowerCase(), byKey = new Map(pool.map(x => [key(x), x])), used = new Set();
  const take = x => { const k = key(x); if (!byKey.has(k) || used.has(k)) return null; used.add(k); return byKey.get(k); };
  const groups = r.groups.map(x => ({ label: String((x && x.label) || "").trim().slice(0, 40) || "Skills", items: ((x && x.items) || []).map(take).filter(Boolean) })).filter(x => x.items.length);
  const soft = (r.soft || []).map(take).filter(Boolean);
  const unsure = (r.unsure || []).map(u => ({ skill: take(u && u.skill), options: ((u && u.options) || []).map(o => String(o).trim()).filter(Boolean).slice(0, 3) })).filter(u => u.skill);
  for (const x of pool) if (!used.has(key(x))) unsure.push({ skill: x, options: [] });
  grouping = { where, groups, unsure, soft };
  renderGrouping();
  st.className = "status"; st.textContent = unsure.length ? "Here are suggested groups. Choose where the rest should go." : "Here are suggested groups. Rename any, then use them.";
}
function renderGrouping() {
  for (const k of Object.keys(GRP)) $(GRP[k].box).hidden = !grouping || +k !== grouping.where;
  if (!grouping) return;
  const G = grouping, box = $(GRP[G.where].box), labels = G.groups.map(x => x.label);
  box.innerHTML = "<h4>Suggested skill groups</h4><p class='dim small'>Every skill stays exactly as you wrote it. Rename any group before you use them; you can fine-tune later with Edit by hand.</p>" +
    G.groups.map((x, i) => '<div class="grp-row"><label class="sr" for="gl' + G.where + i + '">Name of group ' + (i + 1) + '</label><input type="text" id="gl' + G.where + i + '" data-glabel="' + i + '" value="' + h(x.label) + '" maxlength="40"><span>' + h(x.items.join(", ")) + "</span></div>").join("") +
    (G.unsure.length ? "<p style='margin:16px 0 4px'><b>Where should these go?</b></p>" + G.unsure.map((u, j) => {
      const opts = [...new Set([...u.options, ...labels])];
      return '<div class="grp-ask"><label for="gu' + G.where + j + '"><b>' + h(u.skill) + "</b>" + (u.options.length > 1 ? '<span class="dim small"> could be ' + h(u.options.join(" or ")) + "</span>" : "") + "</label>" + '<select id="gu' + G.where + j + '" data-gunsure="' + j + '">' + '<option value="">Choose a group</option>' + opts.map(o => "<option>" + h(o) + "</option>").join("") + '<option value="__new">A new group</option></select>' +
        '<input type="text" data-gnew="' + j + '" aria-label="New group for ' + h(u.skill) + '" placeholder="New group name, e.g. Lab Equipment" maxlength="40" hidden></div>';
    }).join("") : "") +
    (G.soft.length ? '<label class="toggle"><input type="checkbox" data-gsoft checked><span><b>Keep a Soft Skills group</b> (' + h(G.soft.join(", ")) + ')<br><span class="dim small">Recruiters look for these in your bullets more than in a list. Untick to leave them out of the Skills section; they stay in your record.</span></span></label>' : "") +
    '<div class="row"><button class="btn btn-solid" type="button" data-gapply>Use these groups</button><button class="btn" type="button" data-gcancel>Cancel</button></div>';
}
for (const k of Object.keys(GRP)) {
  const box = $(GRP[k].box);
  box.addEventListener("input", e => { const i = e.target.dataset.glabel; if (i != null) grouping.groups[+i].label = e.target.value; });
  box.addEventListener("change", e => { const j = e.target.dataset.gunsure; if (j != null) { const n = box.querySelector('[data-gnew="' + j + '"]'); n.hidden = e.target.value !== "__new"; if (!n.hidden) n.focus(); } });
  box.addEventListener("click", e => {
    if (e.target.closest("[data-gcancel]")) { grouping = null; renderGrouping(); $(GRP[k].status).textContent = ""; return; }
    if (!e.target.closest("[data-gapply]")) return;
    const G = grouping, st = $(GRP[k].status), rows = [];
    const rowFor = label => { let r = rows.find(x => x.label.toLowerCase() === label.toLowerCase()); if (!r) { r = { label, items: [] }; rows.push(r); } return r; };
    for (const x of G.groups) rowFor(x.label.trim() || "Skills").items.push(...x.items);
    for (const [j, u] of G.unsure.entries()) {
      const sel = box.querySelector('[data-gunsure="' + j + '"]').value, label = (sel === "__new" ? box.querySelector('[data-gnew="' + j + '"]').value : sel).trim();
      if (!label) { st.className = "status err"; st.textContent = "Choose a group for " + u.skill + ", or name a new one."; box.querySelector(sel === "__new" ? '[data-gnew="' + j + '"]' : '[data-gunsure="' + j + '"]').focus(); return; }
      rowFor(label).items.push(u.skill);
    }
    const keepSoft = G.soft.length && box.querySelector("[data-gsoft]").checked;
    if (keepSoft) rowFor("Soft Skills").items.push(...G.soft);
    else for (const x of G.soft) { const c = S.checks[x]; if (!c || !c.on) S.checks[x] = { on: true, ev: (c && c.ev) || "" }; }
    let sk = (S.resume.sections || []).find(x => x.kind === "skills");
    if (!sk) { sk = { kind: "skills", title: "Skills", rows: [] }; S.resume.sections.push(sk); }
    sk.rows = rows.filter(x => x.items.length);
    syncVerified(); grouping = null; renderGrouping(); noteBase("grouping skills"); save(true); showSheet(S.resume, "Your resume"); remountBaseEditor(); renderReadChecks();
    if (S.step === 0) renderHome(); if (S.step === 2) renderSkills();
    st.className = "status"; st.textContent = "Your skills are now in " + sk.rows.length + " group" + (sk.rows.length > 1 ? "s" : "") + " on your base resume. Use Edit by hand to fine-tune.";
  });
}
$("grp0Btn").addEventListener("click", () => startGrouping(0));
$("grp2Btn").addEventListener("click", () => startGrouping(2));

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
  const g = S.gap; if (!g || g.general) { $("gapOut").innerHTML = ""; $("tailorRow").hidden = true; return; }
  const qs = (g.possibly_true || []).map((q, i) => { const a = S.answers[q.item] || {};
    return '<div class="q"><b>' + h(q.item) + '</b><div class="dim small">' + h(q.question) + '</div><div class="yn"><button type="button" data-yn="' + i + '" data-v="1" aria-pressed="' + (a.yes === true) + '">Yes</button><button type="button" data-yn="' + i + '" data-v="0" aria-pressed="' + (a.yes === false) + '">No</button></div>' +
      (a.yes ? '<input type="text" data-aev="' + i + '" value="' + h(a.ev || "") + '" placeholder="Optional: where? Lets Claude put it in the right bullet">' : "") + "</div>"; }).join("");
  const strong = (g.strengthen || []).map((q, i) => '<div class="strong-q"><span class="dim small">' + h(q.entry) + "</span><div>" + h(q.question) + '</div><textarea rows="2" data-strong="' + i + '" placeholder="Optional. Only answer with what\'s true; skip if you don\'t know.">' + h(S.strong[i] || "") + "</textarea></div>").join("");
  // Items the tool itself found in the record are already checked; don't flag them again.
  const movedSet = new Set((S.gapMoved || []).map(m => m.item));
  const warn = checkGap(S.resume, { ...g, matched: (g.matched || []).filter(m => !movedSet.has(m.item)) }, S.bank, S.verified);
  const yesNow = (g.possibly_true || []).filter(q => S.answers[q.item] && S.answers[q.item].yes).map(q => ({ item: q.item }));
  const mt = matchText(matchSummary(g, { yes: yesNow, resume: S.resume, bank: S.bank, verified: S.verified, facts: S.facts }));
  // Hard requirements about the person (age, work authorization...): pointed out, never blocking.
  const notes = eligibilityNotes(g.eligibility, S.elig);
  let birthShown = false;
  const eRow = n => n.kind === "age" && n.state !== "info"
    ? '<li><b>' + h(n.text) + '</b><span class="dim small">' + (n.state === "ok" ? "You meet this: you're " + n.age + "." : n.state === "no" ? "You're " + n.age + ", so you don't meet this." : (birthShown ? "Add your birthday above to check this." : (birthShown = true, '<label for="gBirth">Add your birthday to check this:</label> ' + birthInput("gBirth")))) + "</span></li>"
    : n.key ? '<li><label class="toggle"><input type="checkbox" data-elig="' + h(n.key) + '"' + (n.state === "ok" ? " checked" : "") + "><span><b>" + h(n.text) + '</b><br><span class="dim small">' + h(n.label) + (n.state === "ok" ? ". Saved for every job." : ": check it if true. It's saved for every future job.") + "</span></span></label></li>"
    : "<li><b>" + h(n.text) + '</b><span class="dim small">Check this yourself before you apply.</span></li>';
  const eligHTML = notes.filter(n => n.state === "no").map(n => '<div class="warn elig-no"><b>Not a fit because of age.</b><p>The posting says "' + h(n.text) + '": you must be at least ' + n.min_age + ", and you're " + n.age + ". You can still make a resume for it if you want to.</p></div>").join("") +
    (notes.length ? '<section class="gsec gsec-elig"><h3>Requirements about you</h3><p class="dim small">About you, not your resume. Checked against your Application details on Home.</p><ul class="elig">' + notes.map(eRow).join("") + "</ul></section>" : "");
  $("gapOut").innerHTML = (g.role || g.company ? "<p><b>" + h([g.role, g.company].filter(Boolean).join(" at ")) + "</b></p>" : "") + eligHTML + (mt ? '<p class="match">' + h(mt) + ".</p>" : "") + ((g.not_true || []).length ? '<span class="tally-no">' + g.not_true.length + " not true yet: stays off</span>" : "") +
    (qs ? '<section class="gsec gsec-ask"><h3><span class="dot maybe" aria-hidden="true"></span><span>Answer these first</span> <span class="tag req">Required</span></h3><p class="dim small">Say yes only if it\'s true. A no keeps it off your resume.</p>' + qs + "</section>" : "") +
    '<section class="gsec"><h3><span class="dot miss" aria-hidden="true"></span>Missing: won\'t be added</h3>' + list(g.not_true, m => '<li class="wrow no"><span><b>' + h(m.item) + '</b><span class="how-to">How to build it: ' + h(m.how_to_build) + '</span></span><span class="wit no"><span class="wit-k">Not on your record</span><span class="wit-v">Stays off</span></span></li>') + "</section>" +
    '<section class="gsec"><h3><span class="dot ok" aria-hidden="true"></span>Matched</h3>' + list(g.matched, m => { const unsure = warn.some(w => w.text === m.item);
      return '<li class="wrow"><b>' + h(m.item) + '</b><span class="wit' + (unsure ? " maybe" : "") + '"><span class="wit-k">' + (unsure ? "Check: not found in your record" : "On your record") + '</span><span class="wit-v">' + h(m.where || "Your record") + "</span></span></li>"; }) +
    ((S.gapMoved || []).length ? '<p class="dim small">Claude listed ' + h(S.gapMoved.map(m => m.item).join(", ")) + " as missing, but " + (S.gapMoved.length > 1 ? "they're" : "it's") + " in your record, so the tool moved " + (S.gapMoved.length > 1 ? "them" : "it") + " to matched.</p>" : "") +
    findingsHTML(warn, "Double-check these matches") + "</section>" +
    (strong ? '<section class="gsec"><h3><span class="dot ink" aria-hidden="true"></span>Make it stronger <span class="tag">Optional</span></h3><p class="dim small">Skip any you can\'t answer. True specifics turn a good bullet into a strong one, and your answers are added to your record.</p>' + strong + "</section>" : "");
  $("tailorRow").hidden = false; checkAnswers();
}
function checkAnswers() {
  const qs = (S.gap && S.gap.possibly_true) || [];
  const left = qs.filter(q => { const a = S.answers[q.item]; return !a || a.yes == null; }).length;
  $("tailor").disabled = left > 0; $("tailorNote").textContent = left ? left + " question" + (left > 1 ? "s" : "") + " left to answer above" : "Ready. Anything marked Optional can stay blank.";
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
  tidy(S.resume);
  const g = await callClaude("gap", { resume: S.resume, bank: S.bank, verified: S.verified, facts: S.facts, job: job.slice(0, 30000) }, { stopBtn: $("stop3"), statusEl: $("s3"), label: "Comparing your record with the posting..." });
  $("getGap").disabled = false;
  if (g === null) return;
  if (!g || !Array.isArray(g.matched)) { $("s3").className = "status err"; $("s3").textContent = ERR.invalid_json; return; }
  // Double-check Claude: anything it called missing that is in the record counts as matched.
  const rc = reconcileGap(S.resume, g, S.bank, S.verified, S.facts);
  S.gap = rc.gap; S.gapMoved = rc.moved; S.answers = {}; S.strong = {}; S.result = null; save(false); $("s3").textContent = "Here's the gap report. Answer the questions, then tailor."; renderGap();
});
// No posting: the strongest general resume for the person's field, under the same rules and checks.
$("general").addEventListener("click", async () => {
  tidy(S.resume); $("general").disabled = true;
  const t = await callClaude("general", { resume: S.resume, bank: S.bank, verified: S.verified, facts: S.facts, major: S.major || "", budget: BUDGET, now: estLines(S.resume) },
    { stopBtn: $("stop3"), statusEl: $("s3"), label: "Writing your strongest general resume...", onText: livePreview(p => p.resume, "Claude is writing") });
  $("general").disabled = false;
  if (t === null) { showSheet(S.resume, "Your resume"); return; }
  if (!t || !okResume(t.resume)) { $("s3").className = "status err"; $("s3").textContent = ERR.invalid_json; return; }
  S.gap = { general: true, role: "General resume", company: "" }; S.gapMoved = []; S.job = ""; S.answers = {}; S.strong = {}; S.result = null;
  finish(t, []);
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
function finish(t, yes, prevCut = [], sameResume) {
  const allowed = [...resumeSkills(), ...S.verified.map(v => v.skill), ...yes.map(y => y.item)];
  for (const e of [...S.bank, ...((S.resume.sections || []).flatMap(s => s.entries || []))]) if (e.tools) allowed.push(...String(e.tools).split(/[,/]/));
  const corpus = S.text + J(S.resume) + J(S.verified) + J(yes) + J(S.bank) + J(S.facts);
  const prev = S.result || {};
  // Reasons for any break from date order: from this answer, or kept from the tailoring this one revises.
  const orderWhy = Array.isArray(t.order_exceptions) ? t.order_exceptions : sameResume ? (prev.notes || []).filter(n => n.kind === "order") : [];
  const { resume, warnings, notes } = enforce(S.resume, t.resume, allowed, corpus, S.bank, { orderWhy });
  const findings = checkTailored(S.resume, resume, { verified: S.verified, yes, posting: S.job, sourceText: S.text, bank: S.bank, facts: S.facts });
  const sugg = Array.isArray(t.suggestions) ? t.suggestions.filter(x => x && x.item).slice(0, 8).map(x => ({ item: String(x.item), why: String(x.why || ""), how: String(x.how || "") })) : (prev.suggestions || []);
  const keep = sameResume && prev.id;
  S.result = { id: keep ? prev.id : newId(), at: keep ? prev.at : Date.now(), resume, notes, template: keep ? prev.template || "jake" : "jake", cover: keep ? prev.cover || null : null, changes: Array.isArray(t.changes) ? t.changes : (prev.changes || []), cut: [...prevCut, ...(Array.isArray(t.cut) ? t.cut : [])], warnings, findings, yes, pages: null, suggestions: sugg, added: t.keepAdded ? (prev.added || []) : [] };
  remember();
  save(false); $("s3").textContent = ""; go(4);
}

/* ================= step 4: result ================= */
let pdfBlob = null;
// Every layout comes back as one page: the server tightens spacing a step at a time (never drops content)
// and refuses a layout that would still run over, so no PDF here ever runs off the page.
async function makePdf(R, note = "") {
  $("s4").className = "status"; $("s4").textContent = "Compiling your PDF...";
  $("dlPdf").disabled = true;
  const tpl = TEMPLATES.find(t => t.id === (R.template || "jake")) || TEMPLATES[0];
  try {
    pdfBlob = await compilePdf(R.resume, { template: tpl.id });
    R.pages = await showPdf(pdfBlob, "Tailored resume, " + tpl.name + " (PDF)"); R.fit = pdfBlob.fit; save(false);
    $("s4").className = note ? "status err" : "status";
    $("s4").textContent = (note ? note + " " : "") + (tpl.id === "jake" ? "" : tpl.name + ": ") + "PDF ready: one page." + (pdfBlob.fit ? " Spacing was tightened slightly to fit." : ""); $("dlPdf").disabled = false;
    $("trimBox").hidden = true;
  } catch (e) {
    if (e && e.code === "too_long") {
      pdfBlob = null; R.pages = e.pages || 2; showSheet(R.resume, "Tailored resume");
      if (tpl.id !== "jake") {
        // This layout is roomier than Jake's. Go back to the default, which fits more, and say why.
        R.tooLong = (R.tooLong || []).filter(x => x && x.id !== tpl.id).concat({ id: tpl.id, lines: estLines(R.resume) });
        R.template = "jake"; save(false); remember(); renderTplPicker(R);
        return makePdf(R, tpl.name + " can't fit this resume on one page, even with tighter spacing. Switched back to Jake's Resume.");
      }
      $("s4").className = "status err"; $("s4").textContent = (note ? note + " " : "") + "This runs to " + R.pages + " pages, even with tighter spacing. Trim it to get a one-page PDF.";
      $("trimBox").hidden = false; return;
    }
    report(e && e.code === "compile_failed" ? "compile_failed" : "pdf_render_failed");
    pdfBlob = null; showSheet(R.resume, "Tailored resume");
    $("s4").className = "status err"; $("s4").textContent = "Couldn't compile the PDF right now. The .tex download and Overleaf still work.";
    $("trimBox").hidden = estLines(R.resume) <= BUDGET;
  }
}
// What Claude did that breaks a convention or adds structure: shown so the person can agree or undo it.
function notesHTML(notes) {
  const order = (notes || []).filter(n => n.kind === "order"), groups = (notes || []).filter(n => n.kind === "group");
  if (!order.length && !groups.length) return "";
  return '<div class="notes"><b>Check these choices</b><ul>' +
    order.map(n => "<li><b>" + h(n.section) + " isn't in date order.</b> Claude's reason: " + h(n.why) + " If you'd rather keep most recent first, use Edit by hand to move the entries.</li>").join("") +
    groups.map(n => "<li><b>New skill group" + (n.label ? ' "' + h(n.label) + '"' : "") + "</b> for " + h(Array.isArray(n.items) ? n.items.join(", ") : String(n.items || "").replace(/,/g, ", ")) + ". Rename it or move these skills with Edit by hand if another group fits better.</li>").join("") +
    "</ul></div>";
}
// A layout is offered only while this resume fits it on one page. The server counts pages; a layout it
// can't fit is marked here and stays off until the resume gets shorter.
function tplFits(R, t) { const n = estLines(R.resume); return !(R.tooLong || []).some(x => x && x.id === t.id && n >= x.lines); }
function tplPickerHTML(R) {
  const now = R.template || "jake";
  return '<fieldset class="tpl"><legend>Layout</legend><p class="dim small">Every layout fits your resume on one page; spacing is tightened a little if needed. Downloads use the one you pick.</p><div class="tpl-opts">' +
    TEMPLATES.map(t => { const ok = t.id === now || tplFits(R, t);
      return '<label class="tpl-opt' + (ok ? "" : " off") + '"><input type="radio" name="tpl" value="' + t.id + '"' + (t.id === now ? " checked" : "") + (ok ? "" : " disabled") + '><span class="tpl-thumb" aria-hidden="true"><img src="layouts/' + t.id + '.png" alt="" width="160" height="87" loading="lazy"></span><span class="tpl-txt"><b>' + h(t.name) + "</b><span class=\"dim small\">" + h(ok ? t.note : "Too long for this one") + "</span></span></label>"; }).join("") + "</div></fieldset>";
}
function renderTplPicker(R) { if ($("tplBox")) $("tplBox").innerHTML = tplPickerHTML(R); }
function renderResult() {
  const R = S.result, g = S.gap; if (!R) return;
  const findings = R.findings || [];
  // Flagged words are marked where they appear; a finding with no single word marks its whole line.
  const termFound = f => f.term && f.level !== "style";
  const marks = [...flaggedTerms(findings).map(term => ({ term, level: (findings.find(f => f.term === term) || {}).level })),
    ...findings.filter(f => f.text && !findings.some(x => termFound(x) && x.text === f.text)).map(f => ({ text: f.text, level: f.level }))];
  const canMark = sheetHTML(R.resume, marks).includes("<mark"); // no button that would light up nothing
  const missing = [...(g.possibly_true || []).filter(q => S.answers[q.item] && S.answers[q.item].yes === false).map(q => q.item), ...(g.not_true || []).map(x => x.item)];
  const errs = findings.filter(f => f.level === "error").length;
  const tplNow = R.template || "jake";
  $("h4").textContent = S.gap && S.gap.general ? "General resume" : "Tailored";
  $("resOut").innerHTML =
    (findings.length ? '<div class="warn"><b>' + (errs ? errs + " thing" + (errs > 1 ? "s" : "") + " may not be true. Check before you send." : "A few things to check before you send.") + '</b><div class="row" style="margin-top:10px">' + (canMark ? '<button class="btn" id="showFlags" type="button">Highlight them on the page</button><button class="btn" id="showPdf" type="button">Back to the PDF</button>' : '<span class="dim small">They\'re listed below.</span>') + '</div></div>' : "") +
    '<div class="warn" id="trimBox" hidden>Over one page. Trim shortens the least important lines until it fits. <div class="row" style="margin-top:10px"><button class="btn" id="trimBtn" type="button">Trim to one page</button></div></div>' +
    "<div class='dl'><div class='row'><button class='btn btn-solid' id='dlPdf' type='button' disabled>Download PDF</button><button class='btn' id='cmpBtn' type='button' aria-haspopup='dialog'>Compare with original</button><button class='btn' id='editRes' type='button' aria-expanded='false' aria-controls='resEditor'>Edit by hand</button><button class='btn btn-solid' id='applyEdits' type='button' hidden>Update PDF and checks</button></div><p class='also'>Other formats: <button class='linkish' id='dlDocx' type='button'>Word</button><button class='linkish' id='dlTex' type='button'>.tex</button><button class='linkish' id='dlZip' type='button'>Overleaf .zip</button><button class='linkish' id='copyTex' type='button'>Copy .tex</button><span class='dim small' id='copyMsg' role='status'></span></p></div><div class='editor' id='resEditor' hidden></div>" +
    '<div id="tplBox">' + tplPickerHTML(R) + "</div>" +
    '<div class="ct-box" id="ctBox4"></div>' +
    findingsHTML(findings, "Checks") + '<div id="resSpell"></div>' +
    (R.warnings.length ? '<div class="warn"><b>Fixed automatically</b><ul>' + R.warnings.map(w => "<li>" + h(w) + "</li>").join("") + "</ul></div>" : "") +
    notesHTML(R.notes) +
    (g.general ? "" : "<h3>Gap report</h3>" + (matchText(matchSummary(g, { yes: R.yes, resume: S.resume, bank: S.bank, verified: S.verified, facts: S.facts })) ? "<p class='match'>" + h(matchText(matchSummary(g, { yes: R.yes, resume: S.resume, bank: S.bank, verified: S.verified, facts: S.facts }))) + ".</p>" : "") + "<p class='small'><b>Matched:</b> " + h((g.matched || []).map(m => m.item).join(", ") || "none") + "<br><b>Confirmed by you:</b> " + h(R.yes.map(y => y.item).join(", ") || "none") + "<br><b>Missing, not added:</b> " + h(missing.join(", ") || "none") + "</p>") +
    "<h3>What changed and why</h3>" + list(R.changes, c => "<li><b>" + h(c.change) + "</b> " + h(c.why) + "</li>") +
    (R.cut.length ? "<h3>Cut to fit one page</h3>" + list(R.cut, c => "<li>" + h(c) + "</li>") : "") +
    suggestionsHTML(R) + coverHTML(R) +
    "<details><summary>See the LaTeX</summary><pre class='tex' id='texOut'></pre></details>" +
    '<p class="small dim" style="margin-top:16px">To edit it yourself: on <a href="https://www.overleaf.com/project" target="_blank" rel="noopener">overleaf.com</a>, choose New Project, then Upload Project, and pick the .zip.</p>';
  const tex = () => buildTex(tidy(R.resume), { template: R.template || "jake" });
  $("texOut").textContent = tex();
  $("dlDocx").onclick = () => saveBlob(resumeDocx(tidy(R.resume), { template: R.template || "jake" }), resumeFile(R.resume.name) + ".docx");
  $("tplBox").onchange = e => { const r = e.target.closest('input[name="tpl"]'); if (!r) return; R.template = r.value; save(false); remember(); $("texOut").textContent = tex(); makePdf(R); };
  wireCover(R); spellInto("resSpell", R.resume, "result"); mountContact("4");
  $("dlPdf").onclick = () => { if (pdfBlob) saveBlob(pdfBlob, resumeFile(R.resume.name) + ".pdf"); };
  $("dlTex").onclick = () => saveBlob(new Blob([tex()], { type: "application/x-tex" }), resumeFile(R.resume.name) + ".tex");
  $("dlZip").onclick = () => saveBlob(zipFiles([{ name: "main.tex", text: tex() }]), resumeFile(R.resume.name) + " (Overleaf).zip");
  $("copyTex").onclick = async () => { try { await navigator.clipboard.writeText(tex()); $("copyMsg").textContent = "Copied."; } catch { $("copyMsg").textContent = "Couldn't copy. Use Download .tex."; } };
  $("editRes").onclick = () => {
    const box = $("resEditor"), open = box.hidden;
    box.hidden = !open; $("editRes").setAttribute("aria-expanded", String(open)); $("editRes").textContent = open ? "Hide editor" : "Edit by hand";
    if (open) mountEditor(box, R.resume, { lockHeadings: true, onChange: r => { save(false); showSheet(r, "Tailored resume (edited)"); $("applyEdits").hidden = false; $("dlPdf").disabled = true; setFit("Edited. Press Update PDF and checks."); } });
  };
  // Your own edits are yours to make; the checks still run so nothing slips in by accident.
  $("applyEdits").onclick = () => { tidy(R.resume); R.findings = checkTailored(S.resume, R.resume, { verified: S.verified, yes: R.yes, posting: S.job, sourceText: S.text, bank: S.bank, facts: S.facts }); remember(); renderResult(); };
  if ($("showFlags")) { $("showFlags").onclick = () => {
    showSheet(R.resume, "Tailored resume, what to check", false, marks);
    // Take the person to the first highlight: on a phone, or with the page scrolled, the preview is off-screen.
    const first = $("sheet").querySelector("mark.flag");
    if (first) first.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    else setFit("None of these words appear on the page as written. Check the list below.");
  }; $("showPdf").onclick = () => { if (pdfBlob) showPdf(pdfBlob, "Tailored resume (PDF)"); else showSheet(R.resume, "Tailored resume"); }; }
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

// ----- Cover letter: written from the record and the posting only, checked like the resume, editable. -----
const longDate = () => new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
const recordText = () => [S.text, S.resume, S.verified, S.bank, S.facts, S.result && S.result.resume, S.result && S.result.yes];
function coverHTML(R) {
  const c = R.cover;
  if (!c) return '<h3 id="coverH" tabindex="-1">Cover letter</h3><p class="dim small">A one-page letter for this job, written only from your record and the posting, then checked the same way as your resume.</p>' +
    '<label class="f" for="coverTo">Address it to (optional)</label><input type="text" id="coverTo" maxlength="120" placeholder="e.g. Jordan Lee, if the posting names the hiring manager">' +
    '<div class="row"><button class="btn" id="coverBtn" type="button">Write a cover letter</button></div>';
  return '<h3 id="coverH" tabindex="-1">Cover letter</h3><div class="cover"><label class="f" for="cvGreet">Greeting</label><input type="text" id="cvGreet" value="' + h(c.greeting) + '">' +
    c.paragraphs.map((p, i) => '<label class="f" for="cvP' + i + '">Paragraph ' + (i + 1) + '</label><textarea id="cvP' + i + '" data-cvp="' + i + '" rows="5">' + h(p) + "</textarea>").join("") +
    '<label class="f" for="cvClose">Sign-off</label><input type="text" id="cvClose" value="' + h(c.closing) + '"></div>' +
    '<div id="cvChecks">' + findingsHTML(letterFindings(c), "Checks on the letter") + '</div><div id="cvAI"></div><div id="cvSpell"></div>' +
    '<div class="row"><button class="btn btn-solid" id="cvPdf" type="button">Download letter PDF</button><button class="btn" id="cvDocx" type="button">Download Word</button><button class="btn" id="cvTex" type="button">Download .tex</button><button class="btn" id="cvCopy" type="button">Copy text</button><span class="dim small" id="cvMsg"></span></div>' +
    '<p><button class="linkish" id="coverBtn" type="button">Write it again</button></p>';
}
const letterFindings = c => checkLetter(c, { record: recordText(), posting: S.job });
const letterText = c => [c.greeting, "", ...c.paragraphs.flatMap(p => [p, ""]), c.closing, S.result.resume.name].join("\n");
function wireCover(R) {
  $("coverBtn").onclick = async () => {
    const g = S.gap || {}, to = ($("coverTo") && $("coverTo").value.trim()) || (R.cover && R.cover.to) || "";
    $("coverBtn").disabled = true;
    const t = await callClaude("cover", { resume: S.resume, bank: S.bank, verified: S.verified, facts: S.facts, tailored: R.resume, job: S.job, role: g.role || "", company: g.company || "", to }, { stopBtn: $("stop4"), statusEl: $("s4"), label: "Writing your cover letter..." });
    if ($("coverBtn")) $("coverBtn").disabled = false;
    if (t === null) return;
    const paras = t && Array.isArray(t.paragraphs) ? t.paragraphs.map(x => String(x || "").trim()).filter(Boolean).slice(0, 6) : [];
    if (!paras.length) { $("s4").className = "status err"; $("s4").textContent = ERR.invalid_json; return; }
    let cover = { greeting: String(t.greeting || "Dear Hiring Manager,").slice(0, 160), paragraphs: paras, closing: String(t.closing || "Sincerely,").slice(0, 60), to };
    cover = await polishCover(cover);
    R.cover = cover;
    remember(); renderResult();
    $("s4").className = "status"; $("s4").textContent = "Your cover letter is ready. Read every line before you send it."; $("coverH").focus();
  };
  if (!R.cover) return;
  const c = R.cover; let recheck = null;
  const edited = () => { save(false); clearTimeout(recheck); recheck = setTimeout(() => { remember(); $("cvChecks").innerHTML = findingsHTML(letterFindings(c), "Checks on the letter"); aiLetter(c); spellLetter(c); }, 700); };
  $("cvGreet").oninput = e => { c.greeting = e.target.value; edited(); };
  $("cvClose").oninput = e => { c.closing = e.target.value; edited(); };
  for (const ta of document.querySelectorAll("[data-cvp]")) ta.oninput = e => { c.paragraphs[+e.target.dataset.cvp] = e.target.value; edited(); };
  const tpl = () => R.template || "jake";
  $("cvTex").onclick = () => saveBlob(new Blob([buildLetterTex(c, R.resume, { template: tpl(), date: longDate() })], { type: "application/x-tex" }), letterFile(R.resume.name, (S.gap || {}).company) + ".tex");
  $("cvDocx").onclick = () => saveBlob(letterDocx(c, R.resume, { template: tpl(), date: longDate() }), letterFile(R.resume.name, (S.gap || {}).company) + ".docx");
  $("cvCopy").onclick = async () => { try { await navigator.clipboard.writeText(letterText(c)); $("cvMsg").textContent = "Copied."; } catch { $("cvMsg").textContent = "Couldn't copy. Use Download Word."; } };
  $("cvPdf").onclick = async () => {
    const b = $("cvPdf"); b.disabled = true; $("cvMsg").textContent = "Making the PDF...";
    try { const blob = await compilePdf(R.resume, { template: tpl(), letter: c, date: longDate() }); await showPdf(blob, "Cover letter (PDF)"); saveBlob(blob, letterFile(R.resume.name, (S.gap || {}).company) + ".pdf"); $("cvMsg").textContent = "PDF downloaded."; }
    catch (e) { $("cvMsg").textContent = e && e.code === "too_long" ? "The letter runs past one page, even with tighter spacing. Cut a sentence or two and try again." : "Couldn't make the PDF right now. Download Word or .tex instead."; }
    finally { b.disabled = false; }
  };
  aiLetter(c); spellLetter(c);
}
// Every new letter is checked for phrasing that reads as AI-written. If the detector finds strong signals,
// Claude gets one pass to rewrite just those spans; the result is kept only if it adds nothing new.
async function polishCover(c) {
  let issues = [];
  try { issues = await aiWritingIssues(letterPlain(c)); } catch { return c; }
  if (!needsPolish(issues)) return c;
  const p = await callClaude("polish", { letter: { greeting: c.greeting, paragraphs: c.paragraphs, closing: c.closing }, flagged: issues.map(i => ({ text: i.text, problem: i.label, suggestion: i.suggestion })) },
    { stopBtn: $("stop4"), statusEl: $("s4"), label: "Rewriting phrasing that reads as AI-written..." });
  const paras = p && Array.isArray(p.paragraphs) ? p.paragraphs.map(x => String(x || "").trim()).filter(Boolean) : [];
  if (paras.length !== c.paragraphs.length) return c;
  const next = { ...c, greeting: String(p.greeting || c.greeting).slice(0, 160), paragraphs: paras, closing: String(p.closing || c.closing).slice(0, 60), polished: true };
  const errs = x => letterFindings(x).filter(f => f.level === "error").map(f => f.term).sort().join("|");
  const grew = letterPlain(next).length > letterPlain(c).length * 1.25;
  if (grew || errs(next).split("|").some(term => term && !errs(c).split("|").includes(term))) return c;
  return next;
}
async function aiLetter(c) {
  const box = $("cvAI"); if (!box) return;
  try { const f = issueFindings(await aiWritingIssues(letterPlain(c))); if ($("cvAI") === box) box.innerHTML = findingsHTML(f, "Reads as AI-written"); } catch {}
}
async function spellLetter(c) {
  const box = $("cvSpell"); if (!box) return;
  try { const f = await spellCheckText(letterWords(c), "Cover letter", { ignore: S.spellIgnore, extra: spellExtra() }); if ($("cvSpell") === box) box.innerHTML = findingsHTML(f.map(x => ({ ...x, fix: "" })), "Spelling in the letter"); } catch {}
}

// ----- Spelling: suggestions with one-press fixes, and words the person tells it to ignore. -----
const spellExtra = () => [...S.verified.map(v => v.skill), ...S.bank.map(b => [b.heading, b.subheading, b.tools].join(" "))];
let spellRun = 0;
async function spellInto(boxId, resume, where) {
  const run = ++spellRun, box = $(boxId); if (!box || !resume) { if (box) box.innerHTML = ""; return; }
  try {
    const f = await spellCheck(resume, { ignore: S.spellIgnore, extra: spellExtra() });
    if (run !== spellRun || $(boxId) !== box) return;
    box.innerHTML = findingsHTML(f, "Spelling");
    box.dataset.where = where;
  } catch { box.innerHTML = ""; }
}
document.addEventListener("click", e => {
  const fix = e.target.closest("[data-spellfix]"), ign = e.target.closest("[data-spellignore]");
  if (!fix && !ign) return;
  const box = e.target.closest("[data-where]"), where = box && box.dataset.where;
  if (ign) { S.spellIgnore = [...new Set([...(S.spellIgnore || []), ign.dataset.spellignore.toLowerCase()])]; save(false); }
  if (fix && where === "base") { replaceWord(S.resume, fix.dataset.spellfix, fix.dataset.to); noteBase("spelling fix"); save(true); showSheet(S.resume, "Your resume"); remountBaseEditor(); }
  if (fix && where === "result" && S.result) { replaceWord(S.result.resume, fix.dataset.spellfix, fix.dataset.to); S.result.findings = checkTailored(S.resume, S.result.resume, { verified: S.verified, yes: S.result.yes, posting: S.job, sourceText: S.text, bank: S.bank, facts: S.facts }); remember(); renderResult(); return; }
  if (where === "base") renderReadChecks(); else if (where === "result") spellInto("resSpell", S.result.resume, "result"); else if (S.result && S.result.cover) spellLetter(S.result.cover);
});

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

/* ================= bot check (Cloudflare Turnstile) ================= */
// Only when the server has it switched on. Most people never see it; a few get one click.
let tsLoading = null;
function loadTurnstile() {
  if (window.turnstile) return Promise.resolve();
  if (!tsLoading) tsLoading = new Promise((ok, bad) => { const sc = document.createElement("script"); sc.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; sc.async = true; sc.onload = ok; sc.onerror = () => { tsLoading = null; bad(new Error("bot")); }; document.head.appendChild(sc); });
  return tsLoading;
}
async function botToken(box) {
  if (!config.turnstileSiteKey) return "";
  if (!box) throw { code: "bot_check" };
  try { await loadTurnstile(); } catch { throw { code: "bot_check" }; }
  return new Promise((resolve, reject) => {
    box.innerHTML = ""; const el = document.createElement("div"); box.appendChild(el);
    const timer = setTimeout(() => reject({ code: "bot_check" }), 90000);
    window.turnstile.render(el, { sitekey: config.turnstileSiteKey, appearance: "interaction-only", theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light",
      callback: t => { clearTimeout(timer); resolve(t); }, "error-callback": () => { clearTimeout(timer); reject({ code: "bot_check" }); } });
  });
}

/* ================= report a problem ================= */
// Goes to the server, which stores it for the admin page and emails the developer. The address isn't in this page.
$("reportOpen").addEventListener("click", () => { $("repOut").textContent = ""; $("reportDlg").showModal(); $("repText").focus(); });
$("reportClose").addEventListener("click", () => $("reportDlg").close());
$("reportForm").addEventListener("submit", async e => {
  e.preventDefault();
  const out = $("repOut"), say = (t, bad) => { out.className = "status" + (bad ? " err" : ""); out.textContent = t; };
  const message = $("repText").value.trim(), replyTo = $("repEmail").value.trim();
  if (message.length < 10) { say("Say a little more about what happened (at least a sentence).", true); $("repText").focus(); return; }
  if (replyTo && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(replyTo)) { say("Check the email address, or leave it empty.", true); $("repEmail").focus(); return; }
  const details = $("repDetails").checked ? ["Step " + S.step, "theme " + (document.documentElement.dataset.theme || "light"), "last error " + (lastError || "none"), navigator.userAgent.slice(0, 160)].join("; ") : "";
  $("repSend").disabled = true; say("Sending...");
  try {
    const turnstile = await botToken($("repBot"));
    await api("/api/report", { method: "POST", body: { message, details, replyTo, turnstile } });
    $("repText").value = ""; $("repEmail").value = ""; $("repBot").innerHTML = "";
    say("Thanks. Your report was sent.");
  } catch (er) {
    say(er.code === "report_limit" ? "Too many reports today. Try again tomorrow." : er.code === "bot_check" ? ERR.bot_check : er.code === "offline" ? ERR.offline : "The report couldn't be sent. Try again in a minute.", true);
  } finally { $("repSend").disabled = false; }
});

/* ================= chrome ================= */
function setMsg(text, err) { $("sbMsg").textContent = text; $("sbMsg").classList.toggle("is-err", !!err); }
// "Clear my saved data": this browser's copy, and the account's copy too when signed in. The account stays.
async function clearSaved() {
  let serverOk = true;
  if (me) { clearTimeout(pushTimer); try { await api("/api/me/data", { method: "DELETE" }); } catch { serverOk = false; } }
  try { localStorage.removeItem(KEY); } catch {}
  S = blank(); baseShadow = "null"; $("paste").value = ""; $("major").value = ""; $("job").value = ""; $("fixBox").hidden = true; $("fileName").textContent = "The text is read in your browser.";
  for (const k of ["s0", "s1", "s2", "s3", "s4"]) $(k).textContent = "";
  go(1);
  setMsg(!serverOk ? "Cleared this browser, but your account's copy couldn't be reached. Try again." : me ? "Cleared. Your resumes and record were deleted from this browser and your account." : "Cleared. Your resumes and record were deleted from this browser.", !serverOk);
}
for (const id of ["clearAll", "clearSaved"]) $(id).addEventListener("click", async () => {
  const b = $(id), label = "Clear my saved data";
  if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "Press again to delete your resumes and record"; setTimeout(() => { if (b.dataset.sure) { delete b.dataset.sure; b.textContent = label; } }, 6000); return; }
  delete b.dataset.sure; b.textContent = label; b.disabled = true;
  try { await clearSaved(); } finally { b.disabled = false; }
});
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  $("themeToggle").querySelector(".tt-label").textContent = t === "dark" ? "Light" : "Dark";
  $("themeToggle").setAttribute("aria-label", t === "dark" ? "Switch to light colors" : "Switch to dark colors");
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = t === "dark" ? "#131416" : "#f5f4f6";
  try { localStorage.setItem("rt-theme", t); } catch {}
}
applyTheme(document.documentElement.dataset.theme || "light");
$("themeToggle").addEventListener("click", () => applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));
new MutationObserver(muts => {
  const el = muts.map(m => (m.target.closest ? m.target.closest(".status") : m.target.parentElement && m.target.parentElement.closest(".status"))).filter(Boolean).pop();
  if (el && el.textContent) setMsg(el.textContent, el.classList.contains("err"));
}).observe($("work"), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class"] });
document.addEventListener("keydown", e => {
  if (e.metaKey || e.ctrlKey || e.altKey || $("acct").open || $("cmp").open || $("reportDlg").open || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
  if (/^[1-4]$/.test(e.key) && canGo(+e.key)) { go(+e.key); $("p" + e.key).querySelector("h2").scrollIntoView({ block: "nearest" }); }
  if (e.key === "h" || e.key === "H" || e.key === "0") { go(0); $("p0").querySelector("h2").scrollIntoView({ block: "nearest" }); }
});

/* ================= start ================= */
$("paste").value = S.text || ""; $("major").value = S.major || ""; $("fixBox").hidden = !S.resume;
{ const m = location.hash.match(/^#step-([1-4])$/), want = location.hash === "#home" ? 0 : m ? +m[1] : /^#login/.test(location.hash) ? S.step : 0; go(canGo(want) ? want : 0, { replace: true }); }
renderAccount();
(async () => {
  if (/YOUR-SUBDOMAIN/.test(API_BASE)) { setMsg(ERR.not_configured, true); return; }
  try { config = await (await fetch(API_BASE + "/api/health")).json(); } catch { setMsg(ERR.offline, true); }
  if (!config.claude) setMsg(ERR.not_configured, true);
  const justSignedIn = await handleLoginReturn();
  if (token && !me) { await refreshMe(); if (me) { askNameIfMissing(); pullProfile(); } }
  renderAccount(); gate();
  if (justSignedIn) askBirthdayIfMissing(); // after the redraw above, so the field keeps the focus
})();

// Below the two-column width the preview is a fixed 612pt page scaled to fit (see #sheet in styles.css).
new ResizeObserver(([e]) => $("sheet").style.setProperty("--sheet-k", Math.min(1, e.contentRect.width / 612).toFixed(4))).observe(document.querySelector(".proof-bed"));
