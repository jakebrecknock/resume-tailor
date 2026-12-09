// Enforces the hard rules on whatever the model returned. Shared, no DOM.
import { inDateOrder, sortByDate, datedSection } from "./dates.js";
const norm = s => String(s ?? "").toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9+#]/g, "");
// Enforce the hard rules in code, whatever the model returned.
// bank: experience the user added that isn't on the resume; those entries may be added too.
// orderWhy: [{ section, why }] from Claude, for sections it deliberately put out of date order.
// Returns notes too: order changes Claude explained, and skill groups it made that the base resume didn't have.
function enforce(orig, tail, allowedSkills, corpus, bank = [], { orderWhy = [] } = {}) {
  const warnings = [], notes = [];
  const out = { name: orig.name, contact: orig.contact, sections: [] };
  const full = s => String(s ?? "").toLowerCase().replace(/[^a-z0-9+#]/g, "");
  const allowFull = new Set(allowedSkills.map(full).filter(Boolean));
  const allowBase = new Map(allowedSkills.filter(x => norm(x)).map(x => [norm(x), String(x).trim()]));
  const corp = String(corpus).replace(/,/g, "");
  // Skills: only skills from the record; each skill once; new groups are kept but reported so the person can check them.
  const skillRows = (ts, os) => {
    const rows = [], seenIt = new Set(), known = new Set(((os && os.rows) || []).map(r => norm(r.label)));
    for (const row of ts.rows || []) {
      const items = [];
      for (const it of row.items || []) {
        let keep = null;
        if (allowFull.has(full(it))) keep = it;
        else if (allowBase.has(norm(it))) { keep = allowBase.get(norm(it)); warnings.push('Changed "' + it + '" back to "' + keep + '", the detail added wasn\'t verified'); }
        else warnings.push("Removed skill not in your resume or verified list: " + it);
        if (keep && !seenIt.has(full(keep))) { seenIt.add(full(keep)); items.push(keep); }
      }
      if (!items.length) continue;
      rows.push({ label: String(row.label ?? ""), items });
      if (!known.has(norm(row.label))) notes.push({ kind: "group", label: String(row.label ?? ""), items });
    }
    return rows;
  };
  for (const os of orig.sections || []) {
    const ts = (tail.sections || []).find(t => t.kind === os.kind && norm(t.title) === norm(os.title)) || (tail.sections || []).find(t => t.kind === os.kind);
    if (!ts) { out.sections.push(os); continue; }
    if (os.kind === "skills") {
      const rows = skillRows(ts, os);
      out.sections.push({ kind: "skills", title: os.title, rows: rows.length ? rows : os.rows });
      continue;
    }
    const ents = [];
    for (const te of ts.entries || []) {
      const oe = (os.entries || []).find(o => norm(o.heading) === norm(te.heading) && (os.kind === "projects" || norm(o.subheading) === norm(te.subheading)))
        || (os.entries || []).find(o => norm(o.heading) === norm(te.heading) && norm(o.date) === norm(te.date));
      const be = oe ? null : os.kind !== "education" && bank.find(o => norm(o.heading) === norm(te.heading) && (norm(o.subheading) === norm(te.subheading) || norm(o.date) === norm(te.date)));
      if (!oe && !be) { warnings.push("Removed an entry that isn't on your resume or in your added experience: " + [te.heading, te.subheading].filter(Boolean).join(", ")); continue; }
      const bullets = (te.bullets || []).map(String).filter(b => b.trim());
      for (const b of bullets) for (const num of b.match(/\d[\d,.]*%?/g) || []) {
        const k = num.replace(/,/g, "").replace(/\.$/, "");
        if (!corp.includes(k)) warnings.push('Check this number, it isn\'t in your resume or answers: "' + num + '" in "' + b.slice(0, 70) + '..."');
      }
      const src = oe || { heading: be.heading, subheading: be.subheading, date: be.date, location: be.location, tools: be.tools };
      ents.push({ ...src, bullets });
    }
    let list = ents.length ? ents : os.entries;
    // Most recent first is the convention. Claude may break it only with a stated reason; the person's own order is left alone.
    if (datedSection(os) && !inDateOrder(list) && inDateOrder(os.entries)) {
      const why = (orderWhy || []).find(x => x && String(x.why || "").trim().length >= 10 && (norm(x.section) === norm(os.title) || norm(x.section) === norm(os.kind)));
      if (why) notes.push({ kind: "order", section: os.title, why: String(why.why).trim() });
      else { list = sortByDate(list); warnings.push("Put " + os.title + " back in date order, most recent first. Claude moved entries out of order without giving a reason."); }
    }
    out.sections.push({ kind: os.kind, title: os.title, entries: list });
  }
  // A resume without a Skills section (for example one started from scratch) can still get one, from the record only.
  if (!(orig.sections || []).some(x => x.kind === "skills")) {
    const ts = (tail.sections || []).find(t => t.kind === "skills");
    const rows = ts ? skillRows(ts, null) : [];
    if (rows.length) out.sections.push({ kind: "skills", title: ts.title || "Skills", rows });
  }
  return { resume: out, warnings: [...new Set(warnings)], notes };
}

export { norm, enforce };
