// Application details: the questions every application form asks (age, work authorization...).
// They stay in the browser and the person's profile; they are never sent to Claude or put on a resume.
// The page compares them with the hard requirements Claude pulls out of a posting, and only warns: it never blocks.

// Yes/no details, in the order Home shows them. "kind" is what the gap report calls the matching requirement.
export const DETAILS = [
  { key: "workUS", kind: "work_authorization", label: "I'm authorized to work in the US" },
  { key: "noSponsor", kind: "sponsorship", label: "I won't need visa sponsorship" },
  { key: "license", kind: "drivers_license", label: "I have a valid driver's license" },
  { key: "transport", kind: "transportation", label: "I have reliable transportation" },
  { key: "relocate", kind: "relocation", label: "I'm willing to relocate" }
];

// Whole years old on a given day, from a "YYYY-MM-DD" birthday. Null if there's no valid birthday.
export function ageOn(birth, today = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birth || "");
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const t = [today.getFullYear(), today.getMonth() + 1, today.getDate()];
  const age = t[0] - y - (t[1] < mo || (t[1] === mo && t[2] < d) ? 1 : 0);
  return age >= 0 && age < 120 ? age : null;
}

// One note per requirement: "no" (not a fit), "ok" (meets it), "ask" (tell us) or "info" (shown as written).
export function eligibilityNotes(reqs, elig = {}, today = new Date()) {
  const out = [];
  for (const r of Array.isArray(reqs) ? reqs : []) {
    if (!r || typeof r.text !== "string" || !r.text.trim()) continue;
    if (r.kind === "age") {
      const min = Number(r.min_age), age = ageOn(elig.birth, today);
      if (!(min > 0 && min < 100)) { out.push({ ...r, state: "info" }); continue; }
      out.push({ ...r, min_age: min, age, state: age == null ? "ask" : age < min ? "no" : "ok" });
      continue;
    }
    const d = DETAILS.find(x => x.kind === r.kind);
    out.push(d ? { ...r, key: d.key, label: d.label, state: elig[d.key] ? "ok" : "ask" } : { ...r, state: "info" });
  }
  return out;
}
