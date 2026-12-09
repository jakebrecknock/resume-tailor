// Side-by-side comparison of the original and tailored resume, with every change marked.
// Pure: takes two resume objects, returns HTML for each side plus counts. No DOM.
//   Left (original): removed words and cut bullets struck through; entries left out marked.
//   Right (tailored): new words highlighted; new bullets, added entries and moved entries tagged.

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const key = s => String(s ?? "").toLowerCase().replace(/[^a-z0-9+#]+/g, "");
const entryKey = e => key(e.heading) + "|" + key(e.subheading);
const toks = s => String(s ?? "").split(/\s+/).filter(Boolean);
const wkey = t => t.toLowerCase().replace(/[^a-z0-9+#%$]+/g, "");

// Longest common subsequence over words; returns which words of each side are shared.
function lcs(a, b) {
  const A = a.map(wkey), B = b.map(wkey), n = A.length, m = B.length;
  const d = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) d[i][j] = A[i] === B[j] ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1]);
  const keepA = new Array(n).fill(false), keepB = new Array(m).fill(false);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (A[i] === B[j]) { keepA[i] = keepB[j] = true; i++; j++; } else if (d[i + 1][j] >= d[i][j + 1]) i++; else j++;
  }
  return { keepA, keepB, same: d[0][0] };
}
// Runs of changed words are wrapped once, so a rewritten phrase reads as one mark.
function marked(words, keep, tag) {
  let o = "", run = [];
  const flush = () => { if (run.length) { o += (o ? " " : "") + "<" + tag + ">" + esc(run.join(" ")) + "</" + tag + ">"; run = []; } };
  words.forEach((w, i) => { if (keep[i]) { flush(); o += (o ? " " : "") + esc(w); } else run.push(w); });
  flush();
  return o;
}
const similarity = (a, b) => { const A = toks(a), B = toks(b); if (!A.length || !B.length) return 0; return (2 * lcs(A, B).same) / (A.length + B.length); };

// Pairs each tailored bullet with the original bullet it most likely came from.
function pairBullets(ob, tb) {
  const pairs = [];
  for (let i = 0; i < ob.length; i++) for (let j = 0; j < tb.length; j++) { const s = similarity(ob[i], tb[j]); if (s >= 0.35) pairs.push([s, i, j]); }
  pairs.sort((x, y) => y[0] - x[0]);
  const oTo = new Map(), tTo = new Map();
  for (const [, i, j] of pairs) if (!oTo.has(i) && !tTo.has(j)) { oTo.set(i, j); tTo.set(j, i); }
  return { oTo, tTo };
}

const head = (e, kind) => {
  if (kind === "projects") return '<div class="r"><div><b>' + esc(e.heading) + "</b>" + (e.subheading ? " | <i>" + esc(e.subheading) + "</i>" : "") + (e.tools ? " | <i>" + esc(e.tools) + "</i>" : "") + "</div><span>" + esc(e.date) + "</span></div>";
  return '<div class="r"><b>' + esc(e.heading) + "</b><span>" + esc(e.date) + '</span></div><div class="r"><i>' + esc(e.subheading) + "</i><span><i>" + esc(e.location) + "</i></span></div>";
};
const tag = (cls, text) => '<span class="cmp-tag ' + cls + '">' + esc(text) + "</span>";

export function compareResumes(orig, tail, { bank = [] } = {}) {
  const n = { reworded: 0, newBullets: 0, cutBullets: 0, addedEntries: 0, leftOut: 0, moved: 0, skillsAdded: 0, skillsRemoved: 0 };
  if (!orig || !tail) return { left: "", right: "", counts: n };
  const bankKeys = new Set((bank || []).map(entryKey));
  const top = r => '<p class="nm">' + esc(r.name) + '</p><p class="ct">' + (r.contact || []).filter(Boolean).map(c => esc(c.text)).join(" | ") + "</p>";
  let L = top(orig), R = top(tail);
  const secKey = s => key(s.title) || s.kind;
  const tSecs = new Map((tail.sections || []).map(s => [secKey(s), s]));
  const oSecs = new Map((orig.sections || []).map(s => [secKey(s), s]));

  // Left side, in the original's order.
  for (const os of orig.sections || []) {
    const ts = tSecs.get(secKey(os));
    L += "<h4>" + esc(os.title) + "</h4>";
    if (os.kind === "skills") {
      const tRows = new Map(((ts && ts.rows) || []).map(r => [key(r.label), r]));
      for (const row of os.rows || []) {
        const kept = new Set((((tRows.get(key(row.label)) || {}).items) || []).map(key));
        const allT = new Set(((ts && ts.rows) || []).flatMap(r => (r.items || []).map(key)));
        L += '<div class="sk"><b>' + esc(row.label) + "</b>: " + (row.items || []).map(i => (kept.has(key(i)) || allT.has(key(i)) ? esc(i) : (n.skillsRemoved++, "<del>" + esc(i) + "</del>"))).join(", ") + "</div>";
      }
      continue;
    }
    const tEntries = new Map(((ts && ts.entries) || []).map(e => [entryKey(e), e]));
    for (const e of os.entries || []) {
      const te = tEntries.get(entryKey(e));
      if (!te) { n.leftOut++; L += '<div class="e gone">' + tag("out", "Left out") + head(e, os.kind) + "<ul>" + (e.bullets || []).map(b => "<li><del>" + esc(b) + "</del></li>").join("") + "</ul></div>"; continue; }
      const ob = e.bullets || [], tb = te.bullets || [];
      const { oTo } = pairBullets(ob, tb);
      L += '<div class="e">' + head(e, os.kind) + "<ul>" + ob.map((b, i) => {
        if (!oTo.has(i)) { n.cutBullets++; return '<li class="gone"><del>' + esc(b) + "</del></li>"; }
        const t = tb[oTo.get(i)]; if (key(t) === key(b)) return "<li>" + esc(b) + "</li>";
        const A = toks(b); return "<li>" + marked(A, lcs(A, toks(t)).keepA, "del") + "</li>";
      }).join("") + "</ul></div>";
    }
  }

  // Right side, in the tailored order.
  for (const ts of tail.sections || []) {
    const os = oSecs.get(secKey(ts));
    R += "<h4>" + esc(ts.title) + "</h4>";
    if (ts.kind === "skills") {
      const allO = new Set(((os && os.rows) || []).flatMap(r => (r.items || []).map(key)));
      for (const row of ts.rows || []) R += '<div class="sk"><b>' + esc(row.label) + "</b>: " + (row.items || []).map(i => (allO.has(key(i)) ? esc(i) : (n.skillsAdded++, "<ins>" + esc(i) + "</ins>"))).join(", ") + "</div>";
      continue;
    }
    const oEntries = ((os && os.entries) || []);
    const oMap = new Map(oEntries.map(e => [entryKey(e), e]));
    // Order among entries both versions share, to spot moves.
    const shared = (ts.entries || []).filter(e => oMap.has(entryKey(e))).map(entryKey);
    const oOrder = oEntries.map(entryKey).filter(k => shared.includes(k));
    for (const te of ts.entries || []) {
      const k = entryKey(te), oe = oMap.get(k);
      if (!oe) {
        n.addedEntries++;
        R += '<div class="e added">' + tag("add", bankKeys.has(k) ? "Added from your record" : "Added") + head(te, ts.kind) + "<ul>" + (te.bullets || []).map(b => "<li><ins>" + esc(b) + "</ins></li>").join("") + "</ul></div>";
        continue;
      }
      const was = oOrder.indexOf(k), now = shared.indexOf(k);
      let mv = "";
      if (was !== now) { n.moved++; mv = tag("move", now < was ? "Moved up" : "Moved down"); }
      const ob = oe.bullets || [], tb = te.bullets || [];
      const { tTo } = pairBullets(ob, tb);
      R += '<div class="e">' + mv + head(te, ts.kind) + "<ul>" + tb.map((b, j) => {
        if (!tTo.has(j)) { n.newBullets++; return '<li class="new"><ins>' + esc(b) + "</ins></li>"; }
        const o = ob[tTo.get(j)]; if (key(o) === key(b)) return "<li>" + esc(b) + "</li>";
        n.reworded++; const B = toks(b); return "<li>" + marked(B, lcs(toks(o), B).keepB, "ins") + "</li>";
      }).join("") + "</ul></div>";
    }
  }
  return { left: L, right: R, counts: n };
}
