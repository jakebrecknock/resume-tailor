// Spelling check for resumes, with an English dictionary (Hunspell en_US via nspell) loaded only when needed.
// It looks at ordinary words only: names, tools and acronyms (capitalized, mixed case, with digits or
// in the person's own skills and tools) are skipped, and the person can tell it to ignore a word.

let speller = null, loading = null;
async function load() {
  if (speller) return speller;
  if (!loading) loading = (async () => {
    const base = new URL("./vendor/", import.meta.url);
    const [{ default: nspell }, aff, dic] = await Promise.all([import("./vendor/nspell.js"), fetch(new URL("en.aff", base)).then(r => r.text()), fetch(new URL("en.dic", base)).then(r => r.text())]);
    speller = nspell(aff, dic);
    return speller;
  })();
  return loading;
}

// Everyday words on student resumes that the dictionary doesn't know.
const OK = new Set("app apps backend frontend dataset datasets workflow workflows codebase onboarding onboarded online offline email emails website websites webpage startup startups teammates coworkers cofounded co-founded fullstack devops api apis ui ux cad pcb pcbs gpa ta tas rsvp kpi kpis hackathon hackathons microcontroller microcontrollers firmware prototyped prototyping upcycled tooling github gitlab linkedin youtube tiktok instagram etc esp vs ai ml".split(" "));

// The person's own words (skills, tools, entry names) never count as misspelled.
function ownWords(r, extra = []) {
  const out = new Set();
  const add = t => String(t || "").toLowerCase().split(/[^a-z']+/).filter(Boolean).forEach(w => out.add(w));
  for (const s of (r && r.sections) || []) {
    for (const row of s.rows || []) { add(row.label); (row.items || []).forEach(add); }
    for (const e of s.entries || []) { add(e.heading); add(e.tools); add(e.location); }
  }
  extra.forEach(add);
  return out;
}

// Words to look at in one line of text: skip the ones that look like names, tools or acronyms.
function candidates(text) {
  const out = [];
  const toks = String(text).match(/[A-Za-z][A-Za-z'’-]*/g) || [];
  toks.forEach((t, i) => {
    for (const part of t.replace(/[’]/g, "'").split("-")) {
      const w = part.replace(/^'+|'+$/g, "").replace(/'s$/i, "");
      if (w.length < 3) continue;
      if (/[A-Z].*[A-Z]/.test(w) || /[a-z][A-Z]/.test(w)) continue;        // acronyms, camelCase
      if (/^[A-Z]/.test(w) && !(i === 0 && part === t.split("-")[0])) continue; // capitalized mid-sentence: a name
      out.push(w);
    }
  });
  return out;
}

// Findings in the same shape as the other checks. Each carries the word and up to three suggestions.
export async function spellCheck(r, { ignore = [], extra = [] } = {}) {
  if (!r) return [];
  const sp = await load();
  const mine = ownWords(r, extra), skip = new Set(ignore.map(w => String(w).toLowerCase()));
  const seen = new Set(), out = [];
  const look = (text, where) => {
    for (const w of candidates(text)) {
      const lw = w.toLowerCase();
      if (seen.has(lw) || OK.has(lw) || mine.has(lw) || skip.has(lw)) continue;
      if (sp.correct(w) || sp.correct(lw)) continue;
      seen.add(lw);
      const sugg = sp.suggest(lw).slice(0, 3);
      out.push({ level: "style", where, text, term: w, word: w, suggestions: sugg, msg: '"' + w + '" may be misspelled.' + (sugg.length ? " Did you mean " + sugg.map(s => '"' + s + '"').join(" or ") + "?" : ""), fix: "spell" });
    }
  };
  for (const s of r.sections || []) {
    if (s.kind === "skills") continue;
    for (const e of s.entries || []) {
      const where = [e.heading, e.subheading].filter(Boolean).join(", ");
      look(e.subheading, where);
      for (const b of e.bullets || []) look(b, where);
    }
  }
  return out;
}

// Replace a word everywhere it appears as a whole word, keeping a capital first letter where it had one.
export function replaceWord(r, from, to) {
  const re = new RegExp("\\b" + from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "gi");
  const fix = t => String(t).replace(re, m => (/^[A-Z]/.test(m) ? to.charAt(0).toUpperCase() + to.slice(1) : to));
  for (const s of r.sections || []) for (const e of s.entries || []) { if (e.subheading) e.subheading = fix(e.subheading); e.bullets = (e.bullets || []).map(fix); }
  return r;
}
export const letterWords = letter => [letter.greeting, ...(letter.paragraphs || [])].join(" ");
export async function spellCheckText(text, where, opts = {}) {
  return spellCheck({ sections: [{ kind: "other", title: where, entries: [{ heading: "", subheading: "", bullets: [text] }] }] }, opts);
}
