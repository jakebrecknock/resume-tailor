// Phrasing that reads as AI-written, found with the detector from the avoid-ai-writing project by
// Conor Bronsdon (MIT License, vendored in ./vendor/ai-writing.js). Loaded only when a cover letter is shown.
let detector = null;
async function load() {
  if (!detector) detector = (await import("./vendor/ai-writing.js")).default;
  return detector;
}

// Checks that judge long documents (rhythm, formatting, headings) don't apply to a four-paragraph letter.
const SKIP = new Set(["uniformity", "formatting", "title-case-header", "bullet-np-list", "hashtag-stuff", "tier3", "tier3-phrase", "tier3-phrase-cluster"]);
// What makes the page send a letter back for a cleanup pass: the strong signals, not single soft words.
const STRONG = new Set(["tier1", "template-phrase", "chatbot", "sycophantic", "transition", "em-dash", "formulaic-opener", "significance-inflation", "filler", "hedge-stack", "generic-conclusion", "false-concession"]);

export async function aiWritingIssues(text) {
  const d = await load();
  const r = d.analyzeText(String(text || ""), { contextMode: "general" });
  const seen = new Set();
  return (r.issues || []).filter(i => !SKIP.has(i.type)).filter(i => { const k = i.type + "|" + String(i.text).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .map(i => ({ type: i.type, label: (d.TYPE_LABELS && d.TYPE_LABELS[i.type]) || i.type, text: String(i.text || ""), suggestion: i.suggestion ? String(i.suggestion) : "", severity: i.severity || "medium" }));
}
export const needsPolish = issues => issues.some(i => STRONG.has(i.type) || i.severity === "critical" || i.severity === "high");
export const letterPlain = c => [c.greeting, ...(c.paragraphs || []), c.closing].filter(Boolean).join("\n\n");

// Findings in the same shape as the page's other checks.
export function issueFindings(issues, where = "Cover letter") {
  return issues.map(i => ({ level: "style", where, text: "", msg: i.label + ': "' + i.text + '".' + (i.suggestion ? " Try: " + i.suggestion + "." : "") }));
}
