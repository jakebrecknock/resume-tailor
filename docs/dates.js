// Reads the dates on resume entries ("June 2026 – Aug 2026", "Sept 2025 - Present", "Fall 2025",
// "Expected May 2028", "2024") so entries can be kept in reverse chronological order: most recent first.
// Shared by the page, the checks and the tests. No DOM.

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const SEASONS = { winter: 0, spring: 3, summer: 6, fall: 9, autumn: 9 };
const NOW = /\b(present|current|currently|now|ongoing|today)\b/i;

// One point in time as a month count (year * 12 + month), or null if no year is written.
function point(s, end) {
  const t = String(s || "").toLowerCase();
  if (NOW.test(t)) return Infinity;
  const y = t.match(/\b(19|20)\d{2}\b/) || t.match(/['’](\d{2})\b/);
  if (!y) return null;
  const year = y[0].length === 4 ? +y[0] : 2000 + +y[1];
  const num = t.match(/\b(\d{1,2})\s*\/\s*(?:19|20)?\d{2}\b/);
  let m = num && +num[1] >= 1 && +num[1] <= 12 ? +num[1] - 1 : null;
  if (m === null) { const w = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?/); if (w) m = MONTHS[w[1]]; }
  if (m === null) { const w = t.match(/\b(winter|spring|summer|fall|autumn)\b/); if (w) m = SEASONS[w[1]]; }
  if (m === null) m = end ? 11 : 0; // a bare year: the whole year
  return year * 12 + m;
}

// { start, end } for an entry's date text, or null if it has no readable date.
export function dateRange(text) {
  const s = String(text || "").trim();
  if (!s) return null;
  const parts = s.split(/\s+(?:–|—|-|to|until)\s+|\s*[–—]\s*|(?<=\d)\s*-\s*(?=[A-Za-z(]|\d{4}|present)/i).filter(x => x.trim());
  const a = point(parts[0], parts.length < 2), b = parts.length > 1 ? point(parts[parts.length - 1], true) : a;
  if (a === null && b === null) return null;
  return { start: a ?? b, end: b ?? a };
}

// Later end date first; for the same end date, the later start first.
const later = (x, y) => (y.end - x.end) || (y.start - x.start);

// Is this list of entries in reverse chronological order? Entries without a readable date are skipped.
export function inDateOrder(entries) {
  const d = (entries || []).map(e => dateRange(e && e.date)).filter(Boolean);
  for (let i = 1; i < d.length; i++) if (later(d[i - 1], d[i]) > 0) return false;
  return true;
}

// The same entries in reverse chronological order. Entries without a readable date stay where they were.
export function sortByDate(entries) {
  const list = entries || [];
  const dated = list.map((e, i) => ({ e, i, d: dateRange(e && e.date) })).filter(x => x.d);
  const sorted = dated.slice().sort((x, y) => later(x.d, y.d) || x.i - y.i);
  const out = list.slice();
  dated.forEach((slot, k) => { out[slot.i] = sorted[k].e; });
  return out;
}

// Sections whose entries carry dates (everything but Skills).
export const datedSection = s => s && s.kind !== "skills" && Array.isArray(s.entries);
