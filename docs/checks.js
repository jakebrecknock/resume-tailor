// Mistake checks on what Claude returns. Shared by the page and tests, no DOM.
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

// Step 4: review the tailored resume against the original, your answers and the posting.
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
  const tEntries = new Set((t.sections || []).flatMap(s => (s.entries || []).map(e => squash(e.heading) + "|" + squash(e.subheading))));
  for (const { s, e } of origEntries) if (!tEntries.has(squash(e.heading) + "|" + squash(e.subheading))) out.push({ level: "check", where: s, text: [e.heading, e.subheading].filter(Boolean).join(", "), msg: "This entry was left out of the tailored version." });
  // One finding per term per bullet.
  const uniq = new Map();
  for (const f of out) uniq.set(f.level + f.where + f.text + (f.term || f.msg), f);
  const order = { error: 0, check: 1, style: 2 };
  return [...uniq.values()].sort((a, b) => order[a.level] - order[b.level]);
}

export const flaggedTerms = findings => [...new Set(findings.filter(f => f.term && f.level !== "style").map(f => f.term))];
