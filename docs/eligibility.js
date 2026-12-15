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

// The Terms' minimum age for an account. A birthday under it is refused, never stored.
export const MIN_AGE = 16;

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

const US = /\b(US|U\.S\.?|USA|U\.S\.A\.?|United States|America)\b/;

// One note per requirement: "no" (not a fit), "ok" (meets it), "ask" (tell us) or "info" (shown as written).
export function eligibilityNotes(reqs, elig = {}, today = new Date()) {
  const out = [];
  for (const r of Array.isArray(reqs) ? reqs : []) {
    if (!r || typeof r.text !== "string" || !r.text.trim()) continue;
    // Only these fields go on: the list comes from Claude reading a posting, which may be hostile.
    const text = r.text.trim().slice(0, 300);
    if (r.kind === "age") {
      const min = Number(r.min_age), age = ageOn(elig.birth, today);
      if (!(min > 0 && min < 100)) { out.push({ kind: "age", text, state: "info" }); continue; }
      out.push({ kind: "age", text, min_age: min, age, state: age == null ? "ask" : age < min ? "no" : "ok" });
      continue;
    }
    // The saved answer is about the US, so another country's work rule is only shown, not matched.
    const kind = r.kind === "work_authorization" && !US.test(text) ? "other" : r.kind;
    const d = DETAILS.find(x => x.kind === kind);
    out.push(d ? { kind, text, key: d.key, label: d.label, state: elig[d.key] ? "ok" : "ask" } : { kind: "other", text, state: "info" });
  }
  return out;
}
