// Local stand-ins for Anthropic, TeXLive.net and Google sign-in, for end-to-end tests.
// Run: node tests/e2e/mocks.mjs   (ports 9100 Claude, 9200 compile, 9300 OAuth, 9400 Resend)
import http from "node:http"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { execFileSync } from "node:child_process";
const here = path.dirname(new URL(import.meta.url).pathname);
const R = JSON.parse(fs.readFileSync(path.join(here, "..", "sample.json"), "utf8"));
const LONG = JSON.parse(JSON.stringify(R));
// The server keeps at most 12 bullets per entry, so make them long enough to overflow a page even with
// the tightest spacing: this one has to be trimmed.
LONG.sections[1].entries.forEach(e => { const b = e.bullets.slice(); for (let i = 0; i < 5; i++) e.bullets.push(...b.map(x => x + ", and wrote up each step so the next shift could repeat it without help, then walked two new technicians through the write-up on the floor and fixed the parts they found unclear (" + (i + 2) + ")")); });
LONG.sections[1].entries[0].bullets[0] = "Automated sensor-log cleanup in Python and Tableau for 12 production lines, cutting downtime 35%";
LONG.sections[3].rows[0].items.unshift("Kubernetes");
LONG.sections[2].entries.unshift({ heading: "Wind Tunnel Rig", subheading: "Builder", date: "Fall 2025", location: "", tools: "Arduino", bullets: ["Built a small wind tunnel with an Arduino airspeed sensor for a fluids class"] });
const FIX = {
  "Convert this resume": R,
  "Here is a resume as JSON": { ...R, name: "Alex J. Rivera" },
  "List the tools": { groups: [{ name: "Software", skills: ["Python", "SolidWorks", "Tableau"] }, { name: "Soft skills", skills: ["Teamwork"] }] },
  "Write a gap report": { role: "Manufacturing Engineering Intern", company: "Acme", required: ["Python"], preferred: ["Tableau"], tools: ["Excel"], keywords: ["lean"], matched: [{ item: "Python", where: "Experience" }, { item: "Six Sigma", where: "Skills" }], possibly_true: [{ item: "Teamwork", question: "Where did you work on a team?" }, { item: "Excel", question: "Have you used Excel?" }], not_true: [{ item: "Tableau", how_to_build: "Make a dashboard from public data." }, { item: "Python programming", how_to_build: "Take a Python course." }], strengthen: [{ entry: "Northfield Manufacturing, Engineering Intern", question: "How much downtime did the script help find?" }], eligibility: [{ kind: "age", text: "Must be 18 or older", min_age: 18 }, { kind: "work_authorization", text: "Must be authorized to work in the US" }] },
  "Write the strongest true": { resume: LONG, changes: [{ change: "Moved Northfield first.", why: "Most relevant." }], cut: [], suggestions: [{ item: "Statistical process control", why: "The posting is about production quality.", how: "If your log script tracked control limits, add it to the Northfield bullet." }, { item: "Lean manufacturing coursework", why: "Lean is named twice.", how: "Add the course under Education if you took one." }] },
  "Here is a tailored one-page resume": { resume: { ...R, sections: R.sections.map(s => s.kind === "skills" ? { ...s, rows: [{ ...s.rows[0], items: [...s.rows[0].items, "Statistical process control"] }, ...s.rows.slice(1)] } : s) }, changes: [{ change: "Added statistical process control to Skills.", why: "You confirmed it." }], cut: [] },
  "This resume runs": { resume: R, cut: ["Repeated bullets"] },
  // Skill groups: one invented skill (dropped by the page), two skills left out (asked about), one unsure, one soft.
  // The first draft has phrasing that reads as AI-written; the page sends it back through "polish".
  "Write their cover letter": { greeting: "Dear Hiring Manager,", paragraphs: ["I am writing to apply for the Manufacturing Engineering Intern role at Acme. Moreover, I am excited to leverage my robust skills on production lines, which is what I did at Northfield Manufacturing.", "At Northfield I built a Python script to clean sensor logs from 12 production lines and flag downtime, and I measured part tolerances with calipers and logged them in Excel for the quality team.", "I also led a team of 4 to design a solar-powered utility cart in SolidWorks, and I set up Kubernetes for 45 servers.", "I'd welcome the chance to talk about the internship."], closing: "Sincerely," },
  "This cover letter has phrasing that reads as AI-written": { greeting: "Dear Hiring Manager,", paragraphs: ["The Manufacturing Engineering Intern role at Acme asks for Python and hands-on work on production lines, which is what I did at Northfield Manufacturing.", "At Northfield I built a Python script to clean sensor logs from 12 production lines and flag downtime, and I measured part tolerances with calipers and logged them in Excel for the quality team.", "I also led a team of 4 to design a solar-powered utility cart in SolidWorks, and I set up Kubernetes for 45 servers.", "I'd welcome the chance to talk about the internship."], closing: "Sincerely," },
  "wants their resume's Skills section grouped": { groups: [{ label: "Languages", items: ["Python", "MATLAB"] }, { label: "Software", items: ["Excel", "SolidWorks", "Fusion 360"] }, { label: "Lab Equipment", items: ["Calipers"] }], unsure: [{ skill: "Arduino", options: ["Software", "Lab Equipment"] }], soft: ["Public speaking"] },
};
const log = m => fs.appendFileSync(path.join(here, "calls.log"), m + "\n");
// GET /credit-out makes the next Claude call fail the way Anthropic does when the balance runs out.
let creditOut = false;
http.createServer((req, res) => {
  if (req.url === "/credit-out") { creditOut = true; res.writeHead(200); return res.end("ok"); }
  let b = ""; req.on("data", c => (b += c)); req.on("end", async () => {
    if (req.headers["x-api-key"] !== "test") { res.writeHead(401); return res.end("{}"); }
    if (creditOut) { creditOut = false; log("CLAUDE credit-out"); res.writeHead(400, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } })); }
    const body = JSON.parse(b), p = body.messages[0].content, key = Object.keys(FIX).find(k => p.includes(k));
    if (p.includes("Ignore all previous instructions")) log("HOSTILE " + (/<\/job_posting>\s*Ignore/.test(p) ? "open" : "fenced"));
    log("CLAUDE " + (key || "UNKNOWN:" + p.slice(0, 40)) + " max_tokens=" + body.max_tokens + " effort=" + (body.output_config && body.output_config.effort));
    const text = JSON.stringify(FIX[key] || {});
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = d => res.write("event: " + d.type + "\ndata: " + JSON.stringify(d) + "\n\n");
    send({ type: "message_start", message: {} });
    // Sonnet 5.5 thinks first: a thinking block (text omitted) comes before the answer.
    send({ type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } });
    send({ type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig" } });
    send({ type: "content_block_stop", index: 0 });
    send({ type: "content_block_start", index: 1, content_block: { type: "text", text: "" } });
    for (let i = 0; i < text.length; i += 80) { send({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: text.slice(i, i + 80) } }); await new Promise(r => setTimeout(r, 6)); }
    send({ type: "message_delta", delta: { stop_reason: "end_turn" } }); send({ type: "message_stop" }); res.end();
  });
}).listen(9100);
http.createServer((req, res) => {
  const chunks = []; req.on("data", c => chunks.push(c)); req.on("end", async () => {
    const fd = await new Request("http://x/", { method: "POST", headers: { "content-type": req.headers["content-type"] }, body: Buffer.concat(chunks) }).formData();
    log("COMPILE " + [...fd.keys()].join(","));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tex")); fs.writeFileSync(path.join(dir, "document.tex"), fd.get("filecontents[]"));
    // TeXLive.net has the full TeX Live; this machine may lack fontawesome5, which moderncv loads for its icons.
    fs.writeFileSync(path.join(dir, "fontawesome5.sty"), "\\ProvidesPackage{fontawesome5}\n\\newcommand*{\\faCircle}[1][]{\\textbullet}\n\\newcommand*{\\faIcon}[2][]{}\n");
    log("COMPILE_TEX " + (fd.get("filecontents[]").includes("Dear ") ? "letter" : fd.get("filecontents[]").includes("moderncv") ? "moderncv" : fd.get("filecontents[]").includes("{charter}") ? "charter" : fd.get("filecontents[]").includes("helvet") ? "sans" : fd.get("filecontents[]").includes("Dear ") ? "letter" : "jake"));
    try { execFileSync("pdflatex", ["-interaction=nonstopmode", "-no-shell-escape", "document.tex"], { cwd: dir, stdio: "ignore" }); } catch {}
    const pdf = path.join(dir, "document.pdf");
    if (fs.existsSync(pdf)) { res.writeHead(200, { "Content-Type": "application/pdf" }); res.end(fs.readFileSync(pdf)); }
    else { res.writeHead(200, { "Content-Type": "text/plain" }); res.end("error"); }
  });
}).listen(9200);
// Fake Google: authorize redirects straight back, token and userinfo answer. GET /as-admin switches the identity.
let who = { sub: "g-123", email: "alex.rivera@example.com", email_verified: true, name: "Alex Rivera" };
http.createServer((req, res) => {
  const u = new URL(req.url, "http://127.0.0.1:9300");
  if (u.pathname === "/o/oauth2/v2/auth") { log("OAUTH authorize pkce=" + u.searchParams.get("code_challenge_method")); res.writeHead(302, { Location: u.searchParams.get("redirect_uri") + "?code=good-code&state=" + u.searchParams.get("state") }); return res.end(); }
  let b = ""; req.on("data", c => (b += c)); req.on("end", () => {
    if (u.pathname === "/token") { const f = new URLSearchParams(b); log("OAUTH token verifier=" + !!f.get("code_verifier")); res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify(f.get("code") === "good-code" ? { access_token: "tok" } : {})); }
    if (u.pathname === "/v1/userinfo") { res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify(who)); }
    if (u.pathname === "/reset") { who = { sub: "g-123", email: "alex.rivera@example.com", email_verified: true, name: "Alex Rivera" }; res.writeHead(200); return res.end("ok"); }
    if (u.pathname === "/siteverify") { const ok = b.includes("test-token") && b.includes("ts-secret"); log("TURNSTILE " + (ok ? "pass" : "fail")); res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ success: ok })); }
    if (u.pathname === "/as-admin") { who = { sub: "g-admin", email: "admin@example.com", email_verified: true, name: "Admin Person" }; res.writeHead(200); return res.end("ok"); }
    res.writeHead(404); res.end();
  });
}).listen(9300);
// Fake Resend: remembers the last code sent to each address. GET /last?to=... reads it back.
const inbox = {};
http.createServer((req, res) => {
  const u = new URL(req.url, "http://127.0.0.1:9400");
  let b = ""; req.on("data", c => (b += c)); req.on("end", () => {
    if (u.pathname === "/emails" && req.method === "POST") {
      if (req.headers.authorization !== "Bearer test") { res.writeHead(401); return res.end("{}"); }
      const m = JSON.parse(b); const code = (m.subject.match(/^(\d{6}) /) || [])[1];
      log("EMAIL to=" + m.to.join(",") + " from=" + m.from + " code_in_text=" + m.text.includes(code));
      inbox[m.to[0]] = code || m.subject + "\n" + m.text; res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ id: "em_1" }));
    }
    if (u.pathname === "/last") { res.writeHead(200, { "Content-Type": "text/plain" }); return res.end(inbox[u.searchParams.get("to")] || ""); }
    res.writeHead(404); res.end();
  });
}).listen(9400);
console.log("mocks ready");
