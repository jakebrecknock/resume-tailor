// Prints the CSP hashes for the website themes' scripts. If you edit a theme script in docs/site.js,
// run `node tests/csp-hashes.mjs --write` to update docs/index.html (the unit tests check they match).
import crypto from "node:crypto"; import fs from "node:fs"; import path from "node:path";
import { THEME_SCRIPTS } from "../docs/site.js";
export const hashes = THEME_SCRIPTS.map(s => "'sha256-" + crypto.createHash("sha256").update(s, "utf8").digest("base64") + "'");
if (process.argv[1] && process.argv[1].endsWith("csp-hashes.mjs")) {
  console.log(hashes.join(" "));
  if (process.argv.includes("--write")) {
    const p = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "docs", "index.html");
    const html = fs.readFileSync(p, "utf8").replace(/script-src 'self' https:\/\/cdnjs\.cloudflare\.com[^;]*;/, "script-src 'self' https://cdnjs.cloudflare.com " + hashes.join(" ") + ";");
    fs.writeFileSync(p, html); console.log("updated docs/index.html");
  }
}
