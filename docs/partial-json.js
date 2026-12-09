// Parses JSON that is still being streamed: closes an open string and open brackets,
// and if that fails, backs up to the last complete value. Returns null if nothing usable yet.
export function parsePartial(text) {
  const i = String(text || "").indexOf("{");
  if (i < 0) return null;
  const s = text.slice(i);
  const stack = [], cuts = [];
  let inStr = false, esc = false;
  for (let k = 0; k < s.length; k++) {
    const c = s[k];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{" || c === "[") { stack.push(c === "{" ? "}" : "]"); cuts.push({ pos: k + 1, cl: [...stack].reverse().join("") }); }
    else if (c === "}" || c === "]") {
      stack.pop();
      if (!stack.length) { try { return JSON.parse(s.slice(0, k + 1)); } catch { return null; } }
    } else if (c === ",") cuts.push({ pos: k, cl: [...stack].reverse().join("") });
  }
  const tryParse = t => { try { return JSON.parse(t); } catch { return undefined; } };
  // A trailing backslash would escape our closing quote.
  let tail = s;
  if (inStr && esc) tail = tail.slice(0, -1);
  let r = tryParse(tail + (inStr ? '"' : "") + [...stack].reverse().join(""));
  if (r !== undefined) return r;
  for (let j = cuts.length - 1; j >= 0; j--) {
    r = tryParse(s.slice(0, cuts[j].pos) + cuts[j].cl);
    if (r !== undefined) return r;
  }
  return null;
}

// Reads the final answer: the whole reply, a fenced block, or first "{" to last "}".
export function parseFinal(text) {
  const t = String(text || "").trim();
  try { return JSON.parse(t); } catch {}
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) { try { return JSON.parse(fence[1]); } catch {} }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch {} }
  return null;
}
