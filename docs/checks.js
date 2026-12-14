// Mistake checks on what Claude returns. Shared by the page and tests, no DOM.
import { dateRange, inDateOrder, datedSection } from "./dates.js";
// Each finding: { level: "error" | "check" | "style", where, text, msg, term? }
//   error = probably wrong (not in your resume or answers), check = confirm it's true, style = wording rule.

const flat = s => String(s ?? "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9+#%$]+/g, " ").trim();
const squash = s => flat(s).replace(/ /g, "");
const words = s => flat(s).split(" ").filter(Boolean);

const STOP = new Set("a an and the of to in on for with by at from as or is are was were be been it its this that these those i my me we our you your he she they them their his her into over under per via using use used than then also not no yes all any each both more most other such only own same so too very can will just about after before during between through up down out off again further once here there when where why how what which who whom while because until against among within without across around".split(" "));
// Common resume verbs and words that start bullets or appear anywhere; never flagged as new facts.
const COMMON = new Set("built build developed develop created create designed design implemented implement led lead managed manage worked work wrote write analyzed analyze improved improve reduced reduce increased increase supported support maintained maintain tested test deployed deploy collaborated collaborate coordinated coordinate organized organize planned plan trained train assisted assist reviewed review researched research presented present delivered deliver automated automate integrated integrate optimized optimize documented document launched launch established establish founded found co-founded cofounded drove drive streamlined streamline resolved resolve handled handle served serve taught teach mentored mentor prepared prepare produced produce ran run conducted conduct performed perform applied apply team teams project projects system systems data users user customers clients students members using including such new key multiple various daily weekly monthly".split(" "));
const FILLER = ["results-driven", "results driven", "passionate", "dynamic", "synergy", "synergies", "leveraged", "leverage", "go-getter", "detail-oriented self-starter", "self-starter", "rockstar", "ninja", "guru", "thought leader", "best-in-class", "world-class", "cutting-edge", "hardworking team player", "proven track record"];

// Terms worth checking: capitalized words (not the first word), acronyms, and tech-looking tokens.
function terms(bullet) {
  const out = [];
  const toks = String(bullet).match(/[A-Za-z][A-Za-z0-9+#.\-/]*[A-Za-z0-9+#]|[A-Za-z]/g) || [];
  toks.forEach((t, i) => {
    const plain = t.replace(/[.\-/]+$/, "");
    const tech = /[0-9+#]/.test(plain) || /[a-z][A-Z]/.test(plain) || /^[A-Z]{2,}s?$/.test(plain) || /\./.test(plain.slice(1));
    const cap = /^[A-Z]/.test(plain) && i > 0;
    if ((tech || cap) && plain.length > 1 && !STOP.has(plain.toLowerCase()) && !COMMON.has(plain.toLowerCase())) out.push(plain);
  });
  return [...new Set(out)];
}

const numKey = n => String(n).replace(/,/g, "").replace(/\.$/, "").toLowerCase();
function corpusOf(...parts) {
  const text = parts.map(p => (typeof p === "string" ? p : JSON.stringify(p ?? ""))).join(" \n ");
  const w = words(text);
  // Single words and runs of up to 3 words glued together, so "Node.js" matches "node js" but "lean" doesn't match "clean".
  const grams = new Set();
  for (let i = 0; i < w.length; i++) { let g = ""; for (let k = i; k < Math.min(i + 3, w.length); k++) { g += w[k]; grams.add(g); } }
  return { set: new Set(w), grams, nums: new Set((text.match(/\d[\d,.]*%?/g) || []).flatMap(n => [numKey(n), numKey(n).replace(/%$/, "")])) };
}
const known = (c, term) => { const w = words(term); return w.length > 0 && (w.every(x => c.set.has(x)) || c.grams.has(squash(term))); };

// Step 1: does the extracted resume match the PDF text it came from?
export function checkExtraction(sourceText, r) {
  const out = [];
  if (!r || !sourceText) return out;
  const src = corpusOf(sourceText);
  const srcSquash = squash(sourceText);
  const has = s => !squash(s) || srcSquash.includes(squash(s));
  if (r.name && !has(r.name)) out.push({ level: "error", where: "Name", text: r.name, msg: "This name isn't in your PDF text." });
  for (const s of r.sections || []) {
    if (s.kind === "skills") {
      for (const row of s.rows || []) for (const it of row.items || []) if (!has(it) && !known(src, it)) out.push({ level: "error", where: s.title, text: it, msg: "This skill isn't in your PDF text." });
      continue;
    }
    for (const e of s.entries || []) {
      const label = [e.heading, e.subheading].filter(Boolean).join(", ");
      for (const k of ["heading", "subheading", "date", "location", "tools"]) if (e[k] && !has(e[k]) && !known(src, e[k])) out.push({ level: "error", where: label, text: e[k], msg: "Not found in your PDF text." });
      for (const b of e.bullets || []) {
        const w = words(b).filter(x => x.length > 2);
        const miss = w.filter(x => !src.set.has(x));
        if (w.length && miss.length / w.length > 0.15) out.push({ level: "error", where: label, text: b, msg: "This bullet doesn't match your PDF closely. Words not in the PDF: " + [...new Set(miss)].slice(0, 6).join(", ") + "." });
      }
    }
  }
  return out;
}

// Step 3: is everything Claude called "matched" actually on the resume?
export function checkGap(r, gap, bank = [], verified = []) {
  const res = corpusOf(r, bank, verified);
  return (gap && gap.matched || []).filter(m => m && m.item && !known(res, m.item)).map(m => ({ level: "check", where: "Gap report", text: m.item, msg: "Marked as matched, but these words aren't in your resume or record. Make sure it really is." }));
}

// Step 3: Claude sometimes calls something missing that is in the record (e.g. "Python" sitting in
// the Skills list). Every "possibly true" and "missing" item is searched for in the whole record;
// found ones move to "matched" with where they were found. Matching is on whole words and phrases.
const FLUFF = new Set("experience experienced with in of knowledge proficiency proficient familiarity familiar understanding working strong solid basic good excellent ability skills skill using use and or the a an hands-on hands on programming language languages coding scripting".split(" "));
function keyWords(item) { return words(item).filter(w => !FLUFF.has(w)); }
function phraseIn(c, ws) { if (!ws.length) return false; if (ws.length === 1) return c.set.has(ws[0]) || c.grams.has(ws[0]); return c.grams.has(ws.join("")); }
// "Python or Java" needs either; "Python, Java" needs both; a plain phrase must appear as written.
function foundIn(c, item) {
  const raw = String(item || "");
  const alts = raw.split(/\s+or\s+|\//i).map(x => x.trim()).filter(Boolean);
  const all = x => x.split(/,|\s+and\s+|&/i).map(y => keyWords(y)).filter(ws => ws.length).every(ws => phraseIn(c, ws));
  const anyAlt = alts.length > 1 && alts.some(a => keyWords(a).length && all(a));
  const parts = raw.split(/,|\s+and\s+|&/i).map(y => keyWords(y)).filter(ws => ws.length);
  if (!parts.length || parts.some(ws => ws.length > 3)) return false;
  return anyAlt || all(raw);
}
function whereFound(item, r, bank, verified) {
  const hit = x => foundIn(corpusOf(x), item);
  const secs = (r && r.sections) || [];
  for (const s of secs.filter(x => x.kind === "skills")) for (const row of s.rows || []) if (hit(row.items || [])) return s.title + (row.label ? " (" + row.label + ")" : "");
  for (const s of secs.filter(x => x.kind !== "skills")) for (const e of s.entries || []) if (hit([e.heading, e.subheading, e.tools, ...(e.bullets || [])])) return s.title + ": " + [e.heading, e.subheading].filter(Boolean).join(", ");
  for (const e of bank || []) if (hit([e.heading, e.subheading, e.tools, ...(e.bullets || [])])) return "Your added experience: " + e.heading;
  const v = (verified || []).find(v => hit([v.skill]));
  if (v) return "Your skills" + (v.where ? " (" + v.where + ")" : "");
  return "";
}
export function reconcileGap(r, gap, bank = [], verified = [], facts = []) {
  if (!gap) return { gap, moved: [] };
  const record = corpusOf(r, bank, verified, facts);
  const moved = [];
  const keep = list => (list || []).filter(x => {
    if (!x || !x.item || !foundIn(record, x.item)) return true;
    moved.push({ item: x.item, where: whereFound(x.item, r, bank, verified) || "Your record" });
    return false;
  });
  const g = { ...gap, possibly_true: keep(gap.possibly_true), not_true: keep(gap.not_true) };
  g.matched = [...(gap.matched || []), ...moved];
  return { gap: g, moved };
}

// Step 4: review the tailored resume against the original, your answers and the posting.
// Blanks a writer leaves to fill in: [number], X%, TBD, (add metric).
const PLACEHOLDER = /\[[^\]]{0,40}\]|\bX{1,3}%|\b(?:TBD|TODO|N\/A)\b|\((?:add|insert)[^)]{0,30}\)/i;
export function checkTailored(orig, t, { verified = [], yes = [], posting = "", sourceText = "", bank = [], facts = [] } = {}) {
  const out = [];
  if (!orig || !t) return out;
  const mine = corpusOf(sourceText, orig, verified, yes, bank, facts);
  const post = corpusOf(posting);
  const origBullets = new Set();
  const origEntries = [];
  for (const s of orig.sections || []) for (const e of s.entries || []) { origEntries.push({ s: s.title, e }); for (const b of e.bullets || []) origBullets.add(squash(b)); }
  const seen = new Set();
  for (const s of t.sections || []) {
    const items = s.kind === "skills" ? (s.rows || []).flatMap(r => (r.items || []).map(i => ({ where: s.title, text: i, isSkill: true }))) : (s.entries || []).flatMap(e => (e.bullets || []).map(b => ({ where: [e.heading, e.subheading].filter(Boolean).join(", "), text: b })));
    for (const it of items) {
      const lower = String(it.text).toLowerCase();
      if (!it.isSkill) {
        const key = squash(it.text);
        if (seen.has(key)) out.push({ level: "style", where: it.where, text: it.text, msg: "This bullet appears twice." });
        seen.add(key);
        const ph = it.text.match(PLACEHOLDER);
        if (ph) out.push({ level: "error", where: it.where, text: it.text, term: ph[0], msg: 'A blank was left to fill in: "' + ph[0] + '". Replace it with the real detail or remove it.' });
        if (it.text.length > 220) out.push({ level: "style", where: it.where, text: it.text, msg: "Runs past two lines (" + it.text.length + " characters). Aim for under 200." });
        for (const f of FILLER) if (lower.includes(f)) out.push({ level: "style", where: it.where, text: it.text, msg: 'Filler word: "' + f + '".', term: f });
        if (origBullets.has(key)) continue;
      }
      const ts = it.isSkill ? [it.text] : terms(it.text);
      for (const term of ts) {
        if (known(mine, term)) continue;
        if (known(post, term)) out.push({ level: "check", where: it.where, text: it.text, term, msg: '"' + term + '" comes from the job posting, not your resume or answers. Keep it only if it\'s true for you.' });
        else out.push({ level: "error", where: it.where, text: it.text, term, msg: '"' + term + '" isn\'t in your resume, verified skills or answers.' });
      }
      if (!it.isSkill) for (const num of it.text.match(/\d[\d,.]*%?/g) || []) {
        if (!mine.nums.has(numKey(num))) out.push({ level: "error", where: it.where, text: it.text, term: num, msg: 'The number "' + num + '" isn\'t in your resume or answers.' });
      }
    }
  }
  out.push(...styleChecks(t));
  const tEntries = new Set((t.sections || []).flatMap(s => (s.entries || []).map(e => squash(e.heading) + "|" + squash(e.subheading))));
  for (const { s, e } of origEntries) if (!tEntries.has(squash(e.heading) + "|" + squash(e.subheading))) out.push({ level: "check", where: s, text: [e.heading, e.subheading].filter(Boolean).join(", "), msg: "This entry was left out of the tailored version." });
  // One finding per term per bullet.
  const uniq = new Map();
  for (const f of out) uniq.set(f.level + f.where + f.text + (f.term || f.msg), f);
  const order = { error: 0, check: 1, style: 2 };
  return [...uniq.values()].sort((a, b) => order[a.level] - order[b.level]);
}

export const flaggedTerms = findings => [...new Set(findings.filter(f => f.term && f.level !== "style").map(f => f.term))];

// Writing conventions recruiters notice: no "I", past tense for roles that ended, varied opening verbs,
// bullets that all end the same way. These are "style" findings: worth fixing, never wrong facts.
const PRESENT = new Set("build develop create design implement lead manage work write analyze improve reduce increase support maintain test deploy collaborate coordinate organize plan train assist review research deliver automate integrate optimize document launch establish drive streamline resolve handle serve teach mentor prepare produce run conduct perform apply oversee answer process monitor operate".split(" "));
const isPresent = w => PRESENT.has(w) || (/s$/.test(w) && (PRESENT.has(w.slice(0, -1)) || PRESENT.has(w.replace(/es$/, ""))));
export function styleChecks(r, now = new Date()) {
  const out = [], firsts = new Map(), bullets = [];
  const thisMonth = now.getFullYear() * 12 + now.getMonth();
  for (const s of (r && r.sections) || []) {
    if (!datedSection(s)) continue;
    for (const e of s.entries || []) {
      const where = [e.heading, e.subheading].filter(Boolean).join(", "), d = dateRange(e.date);
      const ended = d && d.end !== Infinity && d.end < thisMonth;
      for (const b of e.bullets || []) {
        const text = String(b).trim(); if (!text) continue;
        bullets.push(text);
        if (/\b(I|I'm|I've|my|me|myself)\b/.test(text)) out.push({ level: "style", where, text, msg: 'Resumes leave out "I", "my" and "me". Start with the verb instead.' });
        const first = (words(text)[0] || "");
        if (ended && s.kind !== "education" && isPresent(first)) out.push({ level: "style", where, text, msg: 'This role has ended, so past tense reads right ("' + first + '" is present tense).' });
        if (first) firsts.set(first, (firsts.get(first) || 0) + 1);
      }
    }
  }
  for (const [w, n] of firsts) if (n >= 3 && !STOP.has(w)) out.push({ level: "style", where: "Whole resume", text: "", msg: n + ' bullets start with "' + w + '". Vary the opening verbs so each one stands out.' });
  const dots = bullets.filter(b => /[.!]$/.test(b)).length;
  if (dots && dots < bullets.length) out.push({ level: "style", where: "Whole resume", text: "", msg: dots + " of " + bullets.length + " bullets end with a period. End them all the same way." });
  return out;
}

// The base resume (read from a PDF or written from scratch): structure worth fixing before tailoring.
// Each note may carry a fix the page can apply: "sort" (put a section in date order) or "group" (group the skills).
const FULL = /\b(january|february|march|april|august|september|october|november|december)\b/i;
const ABBR = /\b(jan|feb|mar|apr|aug|sept?|oct|nov|dec)\b\.?/i;
const NUMERIC = /\b\d{1,2}\s*\/\s*(19|20)?\d{2}\b/;
export function checkBase(r) {
  const out = [];
  if (!r) return out;
  if (!String(r.name || "").trim()) out.push({ level: "check", where: "Name", text: "", msg: "Your name is missing at the top." });
  if (!(r.contact || []).some(c => c && c.kind === "email" && String(c.text || "").trim())) out.push({ level: "check", where: "Contact", text: "", msg: "There's no email address. Add one so employers can reach you." });
  const secs = r.sections || [];
  secs.forEach((s, si) => {
    if (datedSection(s) && !inDateOrder(s.entries)) out.push({ level: "check", where: s.title, text: "", msg: "Not in date order. Recruiters expect the most recent first and may wonder why it isn't.", fix: "sort", si });
    if (datedSection(s)) for (const e of s.entries || []) if (String(e.heading || "").trim() && !String(e.date || "").trim()) out.push({ level: "style", where: s.title, text: e.heading, msg: "This entry has no dates." });
  });
  const styles = new Set();
  for (const s of secs) for (const e of s.entries || []) { const d = String(e.date || ""); if (FULL.test(d)) styles.add("full"); if (ABBR.test(d)) styles.add("short"); if (NUMERIC.test(d)) styles.add("numbers"); }
  if (styles.size > 1) out.push({ level: "style", where: "Dates", text: "", msg: "Dates are written in different styles (" + [...styles].map(x => ({ full: "months spelled out", short: "short month names", numbers: "numbers" })[x]).join(", ") + "). Pick one and use it everywhere." });
  const sk = secs.find(s => s.kind === "skills"), rows = (sk && sk.rows) || [], count = rows.reduce((n, x) => n + (x.items || []).length, 0);
  if (!sk || !count) out.push({ level: "style", where: "Skills", text: "", msg: "There's no Skills section yet. Recruiters scan it first; group your skills to add one.", fix: "group" });
  else if (rows.some(x => !String(x.label || "").trim()) || (rows.length === 1 && count >= 8)) out.push({ level: "style", where: "Skills", text: "", msg: "Your skills aren't grouped. Groups like Languages, Software and Lab Equipment are easier to scan.", fix: "group" });
  return out;
}

// The cover letter: anything about the student must come from the record; the posting may be quoted.
export function checkLetter(letter, { record = [], posting = "" } = {}) {
  const out = [];
  if (!letter) return out;
  const mine = corpusOf(...record), post = corpusOf(posting);
  (letter.paragraphs || []).forEach((p, i) => {
    const where = "Paragraph " + (i + 1), lower = String(p).toLowerCase();
    for (const term of terms(p)) if (!known(mine, term) && !known(post, term)) out.push({ level: "error", where, text: p, term, msg: '"' + term + '" isn\'t in your record or the job posting.' });
    for (const num of String(p).match(/\d[\d,.]*%?/g) || []) if (!mine.nums.has(numKey(num)) && !post.nums.has(numKey(num))) out.push({ level: "error", where, text: p, term: num, msg: 'The number "' + num + '" isn\'t in your record or the posting.' });
    for (const f of FILLER) if (lower.includes(f)) out.push({ level: "style", where, text: p, term: f, msg: 'Filler word: "' + f + '".' });
  });
  const words = (letter.paragraphs || []).join(" ").split(/\s+/).filter(Boolean).length;
  if (words > 400) out.push({ level: "style", where: "Whole letter", text: "", msg: words + " words. Aim for 250 to 350 so it fits on one page and gets read." });
  return out;
}

// How well the record covers the posting, as plain counts. An item counts when the gap report matched it,
// the student confirmed it, or the record itself names it.
export function matchSummary(gap, { yes = [], resume = null, bank = [], verified = [], facts = [] } = {}) {
  if (!gap) return null;
  const rec = corpusOf(resume, bank, verified, facts);
  const said = [...(gap.matched || []).map(m => m && m.item), ...yes.map(y => y && y.item)].filter(Boolean).map(x => flat(x));
  const has = item => { const f = flat(item); return said.some(s => s && (s === f || s.includes(f) || f.includes(s))) || foundIn(rec, item); };
  const count = list => { const l = (list || []).filter(Boolean); return { met: l.filter(has).length, of: l.length }; };
  return { required: count(gap.required), preferred: count(gap.preferred) };
}
export function matchText(m) {
  if (!m) return "";
  const part = (c, what) => c.of ? c.met + " of " + c.of + " " + what : "";
  const bits = [part(m.required, "required"), part(m.preferred, "preferred")].filter(Boolean);
  return bits.length ? "Matches " + bits.join(" and ") + (bits.length > 1 || m.required.of ? " qualifications" : "") : "";
}
