// Run: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os"; import path from "node:path";
import { buildTex, esc, estLines, BUDGET } from "../docs/latex.js";
import { enforce } from "../docs/rules.js";
import { parsePartial, parseFinal } from "../docs/partial-json.js";
import { checkExtraction, checkTailored, checkGap, flaggedTerms } from "../docs/checks.js";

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

import { buildSite, THEMES } from "../docs/site.js";
import { hashes } from "./csp-hashes.mjs";

test("every website theme and palette builds, escapes user text, and has no outside resources", () => {
  const evil = clone(R);
  evil.name = 'Alex <script>alert(1)</script> "Rivera"';
  evil.sections[1].entries[0].bullets.push('<img src=x onerror=alert(1)> & stuff');
  evil.contact.push({ kind: "website", text: "javascript:alert(1)", url: "javascript:alert(1)" });
  const copy = { headline: "Mechanical engineering student", about: "I build <b>things</b>.", highlights: [{ title: "Solar Cart", blurb: "Led a team of 4." }] };
  const bank = [{ kind: "projects", heading: "Wind Tunnel Rig", subheading: "Builder", date: "Fall 2025", bullets: ["Built a wind tunnel"] }];
  for (const [id, t] of Object.entries(THEMES)) for (const pal of Object.keys(t.palettes)) {
    const html = buildSite(evil, copy, id, pal, { bank, show: { phone: false } });
    assert.ok(html.startsWith("<!DOCTYPE html>"), id);
    assert.ok(!html.includes("<script>alert(1)"), id + " escapes name");
    assert.ok(!html.includes("<img src=x"), id + " escapes bullets");
    assert.ok(!/href="javascript:/i.test(html), id + " blocks javascript: links");
    assert.ok(!/(src|href)="https?:\/\/(?!github\.com\/alexrivera)/.test(html.replace(/href="https:\/\/[^"]*"/g, m => m.includes("javascript") ? m : 'href="ok"')), id + " loads nothing from outside");
    assert.ok(!html.includes("(555) 010-2030"), id + " hides the phone number when asked");
    assert.ok(html.includes("Wind Tunnel Rig"), id + " includes experience from the record");
    assert.ok(!/text-transform:\s*uppercase/.test(html), id + " avoids all-caps labels");
  }
});

test("tool page CSP allows exactly the theme scripts", () => {
  const page = fs.readFileSync(path.join(here, "..", "docs", "index.html"), "utf8");
  for (const hsh of hashes) assert.ok(page.includes(hsh), "missing " + hsh + " (run node tests/csp-hashes.mjs --write)");
});
