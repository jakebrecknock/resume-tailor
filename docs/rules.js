// Enforces the hard rules on whatever the model returned. Shared, no DOM.
const norm = s => String(s ?? "").toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9+#]/g, "");
// Enforce the hard rules in code, whatever the model returned.
// bank: experience the user added that isn't on the resume; those entries may be added too.
function enforce(orig, tail, allowedSkills, corpus, bank = []) {
  const warnings = [];
  const out = { name: orig.name, contact: orig.contact, sections: [] };
  const full = s => String(s ?? "").toLowerCase().replace(/[^a-z0-9+#]/g, "");
  const allowFull = new Set(allowedSkills.map(full).filter(Boolean));
  const allowBase = new Map(allowedSkills.filter(x => norm(x)).map(x => [norm(x), String(x).trim()]));
  const corp = String(corpus).replace(/,/g, "");
  for (const os of orig.sections || []) {
    const ts = (tail.sections || []).find(t => t.kind === os.kind && norm(t.title) === norm(os.title)) || (tail.sections || []).find(t => t.kind === os.kind);
    if (!ts) { out.sections.push(os); continue; }
    if (os.kind === "skills") {
      const rows = [];
      for (const row of ts.rows || []) {
        const items = [];
        for (const it of row.items || []) {
          if (allowFull.has(full(it))) items.push(it);
          else if (allowBase.has(norm(it))) { items.push(allowBase.get(norm(it))); warnings.push('Changed "' + it + '" back to "' + allowBase.get(norm(it)) + '", the detail added wasn\'t verified'); }
          else warnings.push("Removed skill not in your resume or verified list: " + it);
        }
        const seenIt = new Set(), uniq = items.filter(x => !seenIt.has(full(x)) && seenIt.add(full(x)));
        if (uniq.length) rows.push({ label: row.label, items: uniq });
      }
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
    out.sections.push({ kind: os.kind, title: os.title, entries: ents.length ? ents : os.entries });
  }
  return { resume: out, warnings: [...new Set(warnings)] };
}

export { norm, enforce };
