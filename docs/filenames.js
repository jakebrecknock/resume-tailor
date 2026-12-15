// Download names the way recruiters file them: "Resume - Last, First" and "Company Cover Letter - Last, First".
const clean = s => String(s || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim();

// "Alex J. Rivera Jr." -> "Rivera, Alex". After a comma: "Jane Doe, RN" drops the credential;
// "Rivera, Alex" is already last-first. One word stays as it is; no name gives "".
export function lastFirst(name) {
  const [before, ...after] = clean(name).split(","), rest = after.join(" ").trim();
  if (rest && before.trim() && !/\s/.test(before.trim())) return before.trim() + ", " + rest.split(" ")[0];
  const w = before.replace(/\s+(jr|sr|ii|iii|iv)\.?$/i, "").split(" ").filter(Boolean);
  return w.length > 1 ? w[w.length - 1] + ", " + w[0] : w[0] || "";
}
export const resumeFile = name => "Resume" + (lastFirst(name) ? " - " + lastFirst(name) : "");
export const letterFile = (name, company) => [clean(company).slice(0, 60), "Cover Letter"].filter(Boolean).join(" ") + (lastFirst(name) ? " - " + lastFirst(name) : "");
