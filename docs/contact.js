// The contact lines at the top of a resume: what they are, how many fit, and which links a job calls for.
// Shared by the page and the tests. No DOM.

// Five lines fit on two lines of Jake's heading; more than three links and recruiters stop clicking.
export const MAX_LINES = 5, MAX_LINKS = 3;
export const KINDS = [["email", "Email"], ["phone", "Phone"], ["location", "City, state"], ["linkedin", "LinkedIn"], ["github", "GitHub"], ["website", "Portfolio or website"], ["other", "Other link"]];
export const PLACEHOLDER = { email: "name@example.com", phone: "(555) 010-2030", location: "Madison, WI", linkedin: "linkedin.com/in/yourname", github: "github.com/yourname", website: "yourname.com", other: "orcid.org/0000-0000-0000-0000" };
export const isLink = kind => !["email", "phone", "location"].includes(kind);
const filled = c => c && String(c.text || "").trim();

export function contactCounts(contact = []) {
  const lines = contact.filter(filled).length, links = contact.filter(c => filled(c) && isLink(c.kind)).length;
  const all = contact.length, allLinks = contact.filter(c => c && isLink(c.kind)).length;
  return { lines, links, canAddLine: all < MAX_LINES, canAddLink: all < MAX_LINES && allLinks < MAX_LINKS };
}
// Email and a LinkedIn profile are what recruiters look for first. Strongly suggested, never required.
export function missingBasics(contact = []) {
  const has = k => contact.some(c => c && c.kind === k && filled(c));
  return ["email", "linkedin"].filter(k => !has(k));
}

// The cap, applied by the server to anything it stores or compiles: extra lines are dropped in order.
export function capContact(list = []) {
  let links = 0; const out = [];
  for (const c of list) { if (out.length >= MAX_LINES) break; if (c && isLink(c.kind)) { if (links >= MAX_LINKS) continue; links++; } out.push(c); }
  return out;
}

// Links worth adding for this job, read from the posting and the person's major. Never adds anything itself.
const RULES = [
  { kind: "github", label: "GitHub", test: /\b(software|developer|programm\w*|coding|python|javascript|typescript|java|c\+\+|c#|react|node\.?js|sql|data scien\w*|machine learning|computer science|git(hub)?|api|backend|frontend|full[- ]stack)\b/i,
    why: "The posting asks for code. A GitHub profile with a project or two lets a reviewer see it." },
  { kind: "website", label: "Portfolio", test: /\b(ux|ui|graphic|visual design|product design|designer|portfolio|illustrat\w*|photograph\w*|film|video|animation|architect\w*|journalis\w*|copywrit\w*|creative)\b/i,
    why: "Design and creative roles expect to see your work. A portfolio link is usually the first thing opened." },
  { kind: "website", label: "Project portfolio", test: /\b(cad|solidworks|autocad|fusion 360|prototyp\w*|fabricat\w*|mechanical|hardware|robotics|machin(ing|ist))\b/i,
    why: "Hardware roles like seeing builds. A page with photos and drawings of your projects backs up your bullets." },
  { kind: "other", label: "Google Scholar or ORCID", test: /\b(research(er)?|publication|published|publish|peer[- ]reviewed|scientist|ph\.?d)\b/i,
    why: "Research roles look for publications. A Google Scholar or ORCID link lists yours." }
];
export function suggestLinks({ posting = "", major = "", contact = [] } = {}) {
  const text = posting + " " + major, have = new Set(contact.filter(filled).map(c => c.kind)), counts = contactCounts(contact);
  if (!counts.canAddLink) return [];
  const out = [];
  for (const r of RULES) {
    if (!r.test.test(text) || have.has(r.kind) || out.some(o => o.kind === r.kind)) continue;
    out.push({ kind: r.kind, label: r.label, why: r.why });
  }
  return out.slice(0, Math.max(0, MAX_LINKS - counts.links));
}

// A link's address from what was typed; an email gets mailto:, a phone or location none.
export function contactUrl(kind, text) {
  const t = String(text || "").trim();
  if (!t) return "";
  if (kind === "email") return /@/.test(t) ? "mailto:" + t.replace(/^mailto:/i, "") : "";
  if (!isLink(kind)) return "";
  return /^https?:\/\//i.test(t) ? t : /\./.test(t) ? "https://" + t : "";
}
