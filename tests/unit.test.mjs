// Run: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os"; import path from "node:path";
import { buildTex, esc, estLines, BUDGET } from "../docs/latex.js";
import { enforce } from "../docs/rules.js";
import { parsePartial, parseFinal } from "../docs/partial-json.js";
import { checkExtraction, checkTailored, checkGap, flaggedTerms, reconcileGap } from "../docs/checks.js";
import { compareResumes } from "../docs/compare.js";
import { TASKS, SYSTEM } from "../worker/src/prompts.js";

const here = path.dirname(new URL(import.meta.url).pathname);
const R = JSON.parse(fs.readFileSync(path.join(here, "sample.json"), "utf8"));
const TEXT = fs.readFileSync(path.join(here, "sample.txt"), "utf8");
const clone = o => JSON.parse(JSON.stringify(o));
const hasTex = (() => { try { execFileSync("pdflatex", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })();

test("escapes every LaTeX special character", () => {
  assert.equal(esc("R&D_50% $5 #1 {x} ~ ^ \\"), "R\\&D\\_50\\% \\$5 \\#1 \\{x\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{}");
  assert.equal(esc("emoji 🚀 gone"), "emoji gone");
});

test("sample resume compiles to one page", { skip: !hasTex && "pdflatex not installed" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rt"));
  const nasty = clone(R); nasty.sections[1].entries[0].bullets.push("Cut costs 30% & saved $2,000 on R&D_C# {work} ~ ^ \\ “quotes” — dash");
  fs.writeFileSync(path.join(dir, "a.tex"), buildTex(nasty));
  execFileSync("pdflatex", ["-interaction=nonstopmode", "-halt-on-error", "a.tex"], { cwd: dir, stdio: "ignore" });
  const info = execFileSync("pdfinfo", [path.join(dir, "a.pdf")]).toString();
  assert.match(info, /Pages:\s+1/);
  assert.ok(estLines(R) < BUDGET);
});

test("streaming parser returns an object for every prefix", () => {
  const s = JSON.stringify({ resume: R, changes: [{ change: "x", why: "y \"q\" \\ z" }] });
  for (let i = 1; i <= s.length; i += 7) assert.equal(typeof parsePartial(s.slice(0, i)), "object");
  assert.deepEqual(parseFinal("```json\n{\"a\":1}\n```"), { a: 1 });
});

test("rules: restore titles, drop invented entries and unverified skills", () => {
  const t = clone(R);
  t.sections[1].entries[0].subheading = "Senior Engineer";
  t.sections[1].entries.push({ heading: "Google", subheading: "SWE Intern", date: "2025", location: "", bullets: ["x"] });
  t.sections[3].rows[0].items.unshift("Kubernetes", "Python (pandas)");
  const { resume, warnings } = enforce(R, t, R.sections[3].rows.flatMap(r => r.items), TEXT);
  assert.equal(resume.sections[1].entries[0].subheading, "Engineering Intern");
  assert.equal(resume.sections[1].entries.length, 2);
  assert.ok(!resume.sections[3].rows[0].items.includes("Kubernetes"));
  assert.ok(warnings.some(w => w.includes("Kubernetes")));
});

test("extraction check passes a faithful copy and catches invented text", () => {
  assert.deepEqual(checkExtraction(TEXT, R).filter(f => f.level === "error"), []);
  const bad = clone(R);
  bad.sections[1].entries[0].subheading = "Senior Engineering Intern";
  bad.sections[1].entries[1].bullets[0] = "Trained 40+ students on CNC milling and welding safety";
  bad.sections[3].rows[0].items.push("AutoCAD");
  const f = checkExtraction(TEXT, bad);
  assert.ok(f.some(x => x.text === "Senior Engineering Intern"));
  assert.ok(f.some(x => /CNC/.test(x.text)));
  assert.ok(f.some(x => x.text === "AutoCAD"));
});

test("tailored check flags new tools, posting-only terms, numbers, filler and length", () => {
  const t = clone(R);
  t.sections[1].entries[0].bullets = [
    "Automated sensor-log cleanup in Python and Tableau for 12 production lines, cutting downtime 35%",
    "Applied lean manufacturing to tolerance checks in Excel for the quality team",
    "Passionate, results-driven engineer who measured part tolerances with calipers and logged every result in Excel for the quality team across all production lines and shifts every single week so that the quality team could review trends at the end of each month"
  ];
  const f = checkTailored(R, t, { verified: [{ skill: "MATLAB", where: "class" }], posting: "We use lean manufacturing and Six Sigma.", sourceText: TEXT });
  const msg = f.map(x => x.level + ": " + x.msg).join("\n");
  assert.match(msg, /error: "Tableau"/);
  assert.match(msg, /error: The number "35%"/);
  assert.match(msg, /style: Filler word: "passionate"/);
  assert.match(msg, /style: Runs past two lines/);
  assert.ok(!/"Python"/.test(msg), "Python is on the resume, so it isn't flagged");
  assert.ok(flaggedTerms(f).includes("Tableau"));
  // Posting-only terms are "check", not "error".
  const t2 = clone(R); t2.sections[1].entries[0].bullets = ["Applied Lean manufacturing to tolerance checks"];
  const f2 = checkTailored(R, t2, { posting: "Lean manufacturing experience", sourceText: TEXT });
  assert.ok(f2.some(x => x.level === "check" && x.term === "Lean"));
});

test("tailored check is quiet on an unchanged resume and notes dropped entries", () => {
  assert.equal(checkTailored(R, R, { sourceText: TEXT }).length, 0);
  const t = clone(R); t.sections[1].entries.pop();
  assert.ok(checkTailored(R, t, { sourceText: TEXT }).some(x => /left out/.test(x.msg)));
});

test("gap check flags matches that aren't on the resume", () => {
  const f = checkGap(R, { matched: [{ item: "Python" }, { item: "Kubernetes" }] });
  assert.deepEqual(f.map(x => x.text), ["Kubernetes"]);
});

test("bank entries can be added; invented ones still can't", () => {
  const bank = [{ kind: "project", heading: "Wind Tunnel Rig", subheading: "Builder", date: "Fall 2025", location: "", tools: "Arduino", bullets: ["Built a small wind tunnel with a fan and Arduino airspeed sensor for a fluids class"] }];
  const t = clone(R);
  t.sections[2].entries.unshift({ heading: "Wind Tunnel Rig", subheading: "Lead Builder", date: "Fall 2025", location: "", bullets: ["Built a wind tunnel with an Arduino airspeed sensor"] });
  t.sections[2].entries.push({ heading: "Mars Rover", subheading: "Captain", date: "2024", bullets: ["x"] });
  const { resume, warnings } = enforce(R, t, [], TEXT, bank);
  const names = resume.sections[2].entries.map(e => e.heading + "/" + e.subheading);
  assert.ok(names.includes("Wind Tunnel Rig/Builder"), "bank entry kept with its exact subheading");
  assert.ok(!names.some(n => n.startsWith("Mars Rover")));
  assert.ok(warnings.some(w => w.includes("Mars Rover")));
  const f = checkTailored(R, resume, { sourceText: TEXT, bank });
  assert.ok(!f.some(x => x.level === "error"), "bank words count as the student's own: " + JSON.stringify(f));
});

test("the tool page runs only its own scripts and has no website step", () => {
  const page = fs.readFileSync(path.join(here, "..", "docs", "index.html"), "utf8");
  assert.match(page, /script-src 'self' https:\/\/cdnjs\.cloudflare\.com;/);
  assert.ok(!/website|personal site/i.test(page.replace(/Jake Brecknock's site/g, "")), "no website feature on the page");
  assert.ok(!("site" in TASKS), "no website prompt");
});

test("gap: items Claude calls missing but that are in the record move to matched", () => {
  const gap = { matched: [], possibly_true: [{ item: "Excel" }, { item: "Strong communication skills" }, { item: "Python or Java" }], not_true: [{ item: "Python programming" }, { item: "Tableau" }, { item: "SolidWorks (CSWA certification)" }, { item: "Python, Kubernetes" }, { item: "3D printing" }] };
  const { gap: g, moved } = reconcileGap(R, gap, [], [{ skill: "Teamwork", where: "" }]);
  assert.deepEqual(moved.map(m => m.item).sort(), ["3D printing", "Excel", "Python or Java", "Python programming"].sort());
  assert.equal(moved.find(m => m.item === "Excel").where, "Skills (Tools)");
  assert.deepEqual(g.not_true.map(x => x.item), ["Tableau", "SolidWorks (CSWA certification)", "Python, Kubernetes"]);
  assert.deepEqual(g.possibly_true.map(x => x.item), ["Strong communication skills"]);
  // A substring is not a match: "Lean" isn't in "clean".
  const r2 = clone(R); r2.sections[1].entries[0].bullets = ["Wrote a script to clean logs"];
  assert.equal(reconcileGap(r2, { matched: [], possibly_true: [], not_true: [{ item: "Lean" }] }).moved.length, 0);
});

test("compare marks reworded, new, cut, added, moved and skill changes", () => {
  const t = clone(R);
  const ex = t.sections[1]; ex.entries.reverse();
  const e = ex.entries[ex.entries.length - 1];
  e.bullets[0] = e.bullets[0].replace(/^\w+/, "Automated") + ", saving review time";
  e.bullets.splice(1, 1); e.bullets.push("A completely different new line");
  t.sections[3].rows[0].items.push("Git"); t.sections[3].rows[0].items = t.sections[3].rows[0].items.filter(x => x !== "MATLAB");
  t.sections[2].entries.unshift({ heading: "Wind Tunnel Rig", subheading: "Builder", date: "Fall 2025", tools: "Arduino", bullets: ["Built a wind tunnel"] });
  const c = compareResumes(R, t, { bank: [{ heading: "Wind Tunnel Rig", subheading: "Builder" }] });
  assert.deepEqual(c.counts, { reworded: 1, newBullets: 1, cutBullets: 1, addedEntries: 1, leftOut: 0, moved: 2, skillsAdded: 1, skillsRemoved: 1 });
  assert.match(c.right, /<ins>Automated<\/ins>/);
  assert.match(c.right, /Added from your record/);
  assert.match(c.left, /<del>MATLAB<\/del>/);
  const same = compareResumes(R, clone(R));
  assert.ok(Object.values(same.counts).every(v => v === 0));
  assert.ok(!/<script/i.test(compareResumes({ ...R, name: "<script>x</script>" }, R).left));
});

// The original resume-tailor skill is the rulebook. These guard its rules in the prompts.
test("prompts keep the original skill's rules", () => {
  const d = { resume: R, bank: [], verified: [{ skill: "Python", where: "" }], facts: [], job: "Posting text", yes: [], no: ["Kubernetes"], gap: {}, budget: 58, now: 50, text: "x", note: "x", major: "EE", additions: [], over: 3 };
  const tailor = TASKS.tailor.build(d), gap = TASKS.gap.build(d), extract = TASKS.extract.build(d), skills = TASKS.skills.build(d);
  assert.match(SYSTEM, /trace to the person's own record/);
  for (const rule of [/Never invent experience, tools, numbers, titles, dates, employers/, /Don't upgrade/, /Use a number only if it appears in the record/, /Keep the resume's section titles and section order/, /most relevant to this job first/, /strong action verb, what they did, the tool or method, and the result/, /Mirror the posting's wording only where it truthfully describes/, /Skills section: lead with what the posting asks for/, /No filler/, /One page/, /List every cut/, /never put these on the resume/])
    assert.match(tailor, rule);
  for (const rule of [/required qualifications, preferred qualifications, tools/, /"matched"/, /"possibly_true"/, /"not_true"/, /honest, specific way to build it/, /Never suggest wording that implies they already have it/])
    assert.match(gap, rule);
  assert.match(extract, /Copy every fact exactly as written/);
  assert.match(extract, /Do not fix, improve, reword/);
  for (const g of ["Software", "Analysis methods", "Technical / hands-on", "Soft skills"]) assert.ok(skills.includes(g));
  // Big data goes first and the instructions last, and nothing from the page can become instructions.
  assert.ok(tailor.indexOf("<job_posting>") < tailor.indexOf("Hard rules"));
  for (const [name, t] of Object.entries(TASKS)) { assert.ok(t.maxTokens >= 6000, name); assert.ok(["low", "medium", "high"].includes(t.effort), name); }
});

import { cleanName } from "../worker/src/names.js";
test("account names: real names pass, tidied", () => {
  for (const [raw, want] of [["  Alex   Rivera ", "Alex Rivera"], ["Zoë O’Brien", "Zoë O'Brien"], ["Mary-Kate Olsen", "Mary-Kate Olsen"], ["José García", "José García"], ["李小龙", "李小龙"], ["J. R. Smith", "J. R. Smith"], ["J.R. Smith", "J.R. Smith"],
    ["Emily Dickinson", "Emily Dickinson"], ["John Hancock", "John Hancock"], ["Don Draper", "Don Draper"], ["Sean Spicer", "Sean Spicer"], ["Cassandra Butt", "Cassandra Butt"], ["Assad Khan", "Assad Khan"]])
    assert.deepEqual(cleanName(raw), { ok: true, name: want }, raw);
});
test("account names: junk, links and symbols are refused", () => {
  for (const raw of ["", "A", "x".repeat(61), "alex@example.com", "www.site.com", "mysite.io", "<script>", "Alex123", "Aaaaaa", "Al--ex", "@@", "a b c d e f g", "😀 Smile", 42, null])
    assert.equal(cleanName(raw).ok, false, String(raw));
});
test("account names: swearing, slurs and fake staff names are refused", () => {
  for (const raw of ["Fuck You", "f u c k", "Shithead Jones", "Big Dick", "Admin", "Claude Support", "Anthropic", "Mr Nazi", "Bitchy Pants", "FÜCK", "Test"])
    assert.deepEqual(cleanName(raw), { ok: false, error: "name_not_allowed" }, raw);
});

import { dateRange, inDateOrder, sortByDate } from "../docs/dates.js";
import { checkBase, styleChecks } from "../docs/checks.js";
import { blankResume, tidy, contactUrl } from "../docs/editor.js";
test("dates: common resume formats are read", () => {
  const ym = x => (x === Infinity ? "now" : Math.floor(x / 12) + "-" + (x % 12 + 1));
  const r = s => { const d = dateRange(s); return d && [ym(d.start), ym(d.end)]; };
  assert.deepEqual(r("June 2026 – Aug 2026"), ["2026-6", "2026-8"]);
  assert.deepEqual(r("Sept 2025 - Present"), ["2025-9", "now"]);
  assert.deepEqual(r("05/2024 - 08/2024"), ["2024-5", "2024-8"]);
  assert.deepEqual(r("Expected May 2028"), ["2028-5", "2028-5"]);
  assert.deepEqual(r("2022-2024"), ["2022-1", "2024-12"]);
  assert.deepEqual(r("Summer ’24"), ["2024-7", "2024-7"]);
  assert.equal(dateRange(""), null);
  assert.equal(dateRange("Dean's List"), null);
});
test("dates: reverse chronological order is checked and restored", () => {
  const E = [{ date: "Spring 2026" }, { date: "Sept 2025 - Present" }, { date: "" }, { date: "June 2026 - Aug 2026" }];
  assert.equal(inDateOrder(E), false);
  assert.deepEqual(sortByDate(E).map(e => e.date), ["Sept 2025 - Present", "June 2026 - Aug 2026", "", "Spring 2026"]);
  assert.equal(inDateOrder(sortByDate(E)), true);
});
test("enforce: entries Claude moves out of date order go back unless it gives a reason", () => {
  const base = { name: "A", contact: [], sections: [{ kind: "experience", title: "Experience", entries: [
    { heading: "Cafe", subheading: "Barista", date: "Jan 2026 - Present", bullets: ["Made coffee"] },
    { heading: "Lab", subheading: "Intern", date: "June 2025 - Aug 2025", bullets: ["Ran tests"] }] }] };
  const swapped = { ...base, sections: [{ ...base.sections[0], entries: [base.sections[0].entries[1], base.sections[0].entries[0]] }] };
  const a = enforce(base, swapped, [], "", []);
  assert.deepEqual(a.resume.sections[0].entries.map(e => e.heading), ["Cafe", "Lab"]);
  assert.ok(a.warnings.some(w => /back in date order/.test(w)));
  const b = enforce(base, swapped, [], "", [], { orderWhy: [{ section: "Experience", why: "The lab internship is the one directly relevant to this engineering role." }] });
  assert.deepEqual(b.resume.sections[0].entries.map(e => e.heading), ["Lab", "Cafe"]);
  assert.ok(b.notes.some(n => n.kind === "order" && /directly relevant/.test(n.why)));
  const c = enforce(base, swapped, [], "", [], { orderWhy: [{ section: "Experience", why: "ok" }] });
  assert.deepEqual(c.resume.sections[0].entries.map(e => e.heading), ["Cafe", "Lab"], "a one-word reason isn't a reason");
  const own = { ...swapped }; // the person's own resume is out of order: their choice is kept
  assert.deepEqual(enforce(own, swapped, [], "", []).resume.sections[0].entries.map(e => e.heading), ["Lab", "Cafe"]);
});
test("enforce: skills land once, new groups are reported, and a resume without Skills can get them", () => {
  const base = { name: "A", contact: [], sections: [{ kind: "skills", title: "Skills", rows: [{ label: "Languages", items: ["Python"] }] }] };
  const t = { ...base, sections: [{ kind: "skills", title: "Skills", rows: [{ label: "Languages", items: ["Python", "C++"] }, { label: "Lab Equipment", items: ["Oscilloscope", "Python"] }] }] };
  const r = enforce(base, t, ["Python", "C++", "Oscilloscope"], "", []);
  assert.deepEqual(r.resume.sections[0].rows, [{ label: "Languages", items: ["Python", "C++"] }, { label: "Lab Equipment", items: ["Oscilloscope"] }]);
  assert.deepEqual(r.notes.filter(n => n.kind === "group").map(n => n.label), ["Lab Equipment"]);
  const none = { name: "A", contact: [], sections: [{ kind: "experience", title: "Experience", entries: [] }] };
  const r2 = enforce(none, { ...none, sections: [...none.sections, { kind: "skills", title: "Skills", rows: [{ label: "Software", items: ["Excel", "Photoshop"] }] }] }, ["Excel"], "", []);
  assert.deepEqual(r2.resume.sections.find(s => s.kind === "skills").rows, [{ label: "Software", items: ["Excel"] }]);
});
test("prompts: order, skill groups and writing rules are in every rewrite", () => {
  const t = TASKS.tailor.build({ resume: {}, verified: [], job: "x", gap: {}, yes: [], no: [] });
  for (const k of ["reverse chronological", "order_exceptions", "new group", "past tense", '"I"']) assert.ok(t.includes(k), k);
  assert.ok(TASKS.revise.build({ resume: {}, additions: [] }).includes("conventional label"));
  assert.ok(TASKS.trim.build({ resume: {} }).includes("keep the order"));
  const g = TASKS.group.build({ skills: ["Python"], rows: [], major: "Biology" });
  assert.ok(g.includes("unsure") && g.includes("spelled exactly as given") && g.includes("majoring in Biology"));
});
test("base resume checks: date order, missing email, ungrouped skills, mixed date styles", () => {
  const r = { name: "A", contact: [{ kind: "phone", text: "555" }], sections: [
    { kind: "experience", title: "Experience", entries: [{ heading: "Old", date: "January 2023 - May 2023" }, { heading: "New", date: "Sept 2025 - Present" }] },
    { kind: "skills", title: "Skills", rows: [{ label: "", items: ["Python", "Excel"] }] }] };
  const f = checkBase(r);
  assert.ok(f.some(x => x.fix === "sort" && x.si === 0));
  assert.ok(f.some(x => /no email/.test(x.msg)));
  assert.ok(f.some(x => x.fix === "group"));
  assert.ok(f.some(x => /different styles/.test(x.msg)));
  assert.equal(checkBase(blankResume()).filter(x => x.fix === "group").length, 1);
});
test("style checks: I/my, present tense in a finished role, repeated verbs, mixed periods", () => {
  const r = { sections: [{ kind: "experience", title: "Experience", entries: [
    { heading: "Lab", date: "June 2024 - Aug 2024", bullets: ["Manage the lab inventory.", "Built a tracker I still use", "Built a sensor rig", "Built a test plan"] }] }] };
  const msgs = styleChecks(r, new Date(2026, 0, 1)).map(x => x.msg).join(" | ");
  assert.match(msgs, /past tense/); assert.match(msgs, /leave out "I"/); assert.match(msgs, /3 bullets start with "built"/); assert.match(msgs, /end with a period/);
});
test("from scratch: blank template tidies down to what was filled in", () => {
  const r = blankResume(); r.name = "Sam Lee"; r.contact[0].text = "sam@example.com"; r.sections[1].entries[0].heading = "Cafe"; r.sections[3].rows[0].items = ["Excel"];
  tidy(r);
  assert.equal(r.contact.length, 1); assert.equal(r.sections[0].entries.length, 0); assert.equal(r.sections[1].entries.length, 1); assert.deepEqual(r.sections[3].rows, [{ label: "", items: ["Excel"] }]);
  assert.equal(contactUrl("email", "sam@example.com"), "mailto:sam@example.com"); assert.equal(contactUrl("linkedin", "linkedin.com/in/sam"), "https://linkedin.com/in/sam"); assert.equal(contactUrl("phone", "555"), "");
  assert.ok(!buildTex(r).includes("\\textbf{}"));
});
