// Personal-website generator. Five themes, each built on one idea from the real world, with its own
// type, colour, layout and a single interaction. Every site is one self-contained index.html:
// no outside files, no trackers, all user text escaped. Content is fully readable without JavaScript;
// the script only adds the interaction. Theme scripts are fixed strings (no user data inside them),
// so the tool page's Content Security Policy can allow them by hash in the preview.

const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = u => { const s = String(u || "").trim(); if (!s) return ""; if (/^mailto:[^\s<>"]+$/i.test(s)) return s; const v = /^https?:\/\//i.test(s) ? s : "https://" + s; try { const x = new URL(v); return x.protocol === "https:" || x.protocol === "http:" ? x.href : ""; } catch { return ""; } };
const RM = "@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}";

// ---------- shared data shaping ----------
function yearsOf(date) {
  const now = new Date().getFullYear();
  const ys = (String(date || "").match(/\b(19|20)\d{2}\b/g) || []).map(Number);
  if (/present|current|now/i.test(String(date))) ys.push(now);
  if (!ys.length) return null;
  return [Math.min(...ys), Math.max(...ys)];
}
// opts.bank: experience from the user's record that isn't on the resume; opts.show: which contact kinds to publish.
export const DEFAULT_SHOW = { email: true, phone: false, website: true, linkedin: true, github: true, other: true };
const BANK_TITLE = { experience: "Experience", projects: "Projects", other: "Activities" };
export function shape(resume, copy, opts = {}) {
  const r = resume || {}, c = copy || {};
  const show = { ...DEFAULT_SHOW, ...(opts.show || {}) };
  const blurbs = new Map((c.highlights || []).map(x => [String(x.title || "").toLowerCase(), x.blurb]));
  const entries = [];
  for (const s of r.sections || []) {
    if (!s || s.kind === "skills") continue;
    for (const e of s.entries || []) {
      if (!e || !e.heading) continue;
      entries.push({ section: s.title || "", kind: s.kind, title: e.heading, sub: e.subheading || "", date: e.date || "", loc: e.location || "", tools: e.tools || "", bullets: (e.bullets || []).filter(Boolean), blurb: blurbs.get(String(e.heading).toLowerCase()) || "", years: yearsOf(e.date) });
    }
  }
  // Experience the user added to their record joins the section of the same kind.
  for (const e of opts.bank || []) {
    if (!e || !e.heading || entries.some(x => x.title.toLowerCase() === String(e.heading).toLowerCase() && x.sub.toLowerCase() === String(e.subheading || "").toLowerCase())) continue;
    const sec = (r.sections || []).find(s => s && s.kind === e.kind);
    entries.push({ section: sec ? sec.title : BANK_TITLE[e.kind] || "Experience", kind: e.kind, title: e.heading, sub: e.subheading || "", date: e.date || "", loc: e.location || "", tools: e.tools || "", bullets: (e.bullets || []).filter(Boolean), blurb: blurbs.get(String(e.heading).toLowerCase()) || "", years: yearsOf(e.date) });
  }
  const skills = (c.skills && c.skills.length ? c.skills : (r.sections || []).filter(s => s && s.kind === "skills").flatMap(s => s.rows || [])).filter(x => x && (x.items || []).length);
  const contacts = (r.contact || []).filter(x => x && x.text && show[x.kind in show ? x.kind : "other"]).map(x => ({ kind: x.kind, text: x.text, label: contactLabel(x), href: x.kind === "email" ? safeUrl("mailto:" + String(x.text).replace(/^mailto:/i, "")) : x.kind === "phone" ? "" : safeUrl(x.url || x.text) }));
  return { name: r.name || "", headline: c.headline || "", about: c.about || "", entries, skills, contacts, sections: [...new Set(entries.map(e => e.section))] };
}
// Links read as what they are ("GitHub", "LinkedIn", a site's name), not as raw URLs.
function contactLabel(x) {
  const t = String(x.text || "").trim();
  if (x.kind === "linkedin") return "LinkedIn";
  if (x.kind === "github") return "GitHub";
  if (x.kind === "email" || x.kind === "phone") return t;
  return t.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");
}
const contactsHTML = (d, cls = "contact") => d.contacts.length ? '<ul class="' + cls + '" aria-label="Contact">' + d.contacts.map(x => "<li>" + (x.href ? '<a href="' + h(x.href) + '"' + (x.kind === "email" ? "" : ' rel="me noopener"') + ">" + h(x.label) + "</a>" : "<span>" + h(x.label) + "</span>") + "</li>").join("") + "</ul>" : "";
// A blurb is a one-line summary; bullets that say the same thing again are left out under it.
const wordsOf = s => String(s || "").toLowerCase().match(/[a-z0-9+#]+/g) || [];
function repeats(a, b) { const A = new Set(wordsOf(a)), B = wordsOf(b); if (!A.size || !B.length) return false; const n = B.filter(w => A.has(w)).length; return n / Math.min(A.size, B.length) >= 0.6; }
const bulletsHTML = e => {
  const bs = e.blurb ? e.bullets.filter(b => !repeats(e.blurb, b)) : e.bullets;
  return (e.blurb ? '<p class="blurb">' + h(e.blurb) + "</p>" : "") + (bs.length ? "<ul>" + bs.map(b => "<li>" + h(b) + "</li>").join("") + "</ul>" : "");
};
const subLine = e => [e.sub, e.loc].filter(Boolean).map(h).join(", ");
const page = (d, css, body, script, color = "") => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${h(d.name)}</title>
<meta name="description" content="${h(d.headline)}">${color ? '\n<meta name="theme-color" content="' + h(color) + '">' : ""}
<style>*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;text-rendering:optimizeLegibility;-webkit-font-smoothing:antialiased}ul.contact{list-style:none;margin:0;padding:0}img{max-width:100%}a:focus-visible,button:focus-visible,input:focus-visible,[tabindex]:focus-visible{outline:3px solid currentColor;outline-offset:3px}${css}${RM}</style>
</head>
<body>
${body}
<footer class="foot">&copy; ${new Date().getFullYear()} ${h(d.name)}</footer>
${script ? "<script>" + script + "</script>" : ""}
</body>
</html>
`;

// ---------- 1. Transit: your path as a subway line; tap a stop to open it ----------
const TRANSIT_JS = `(function(){var b=[].slice.call(document.querySelectorAll('.stop>button'));function set(x,on){x.setAttribute('aria-expanded',on?'true':'false');document.getElementById(x.getAttribute('aria-controls')).hidden=!on;}b.forEach(function(x,i){set(x,i===0);x.addEventListener('click',function(){var on=x.getAttribute('aria-expanded')!=='true';b.forEach(function(y){set(y,false)});set(x,on);});x.addEventListener('keydown',function(e){var k=e.key;if(k==='ArrowDown'||k==='ArrowRight'){e.preventDefault();b[Math.min(i+1,b.length-1)].focus();}if(k==='ArrowUp'||k==='ArrowLeft'){e.preventDefault();b[Math.max(i-1,0)].focus();}});});})();`;
function transit(d, p) {
  const initial = h((d.name.trim()[0] || "?").toUpperCase());
  let n = 0;
  const stops = d.sections.map(sec => '<li class="xfer"><span class="ring" aria-hidden="true"></span><span>' + h(sec) + "</span></li>" + d.entries.filter(e => e.section === sec).map(e => {
    const id = "s" + n++;
    return '<li class="stop"><button type="button" aria-expanded="true" aria-controls="' + id + '"><span class="dot" aria-hidden="true"></span><span class="nm">' + h(e.title) + (e.sub ? '<span class="sb">' + h(e.sub) + "</span>" : "") + '</span><span class="dt">' + h(e.date) + '</span></button><div class="info" id="' + id + '">' + (e.loc ? '<p class="sub">' + h(e.loc) + "</p>" : "") + bulletsHTML(e) + "</div></li>";
  }).join("")).join("");
  const css = `:root{--line:${p.line};--bg:${p.bg};--ink:${p.ink};--dim:${p.dim};--sign:#15181c}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.6 "Helvetica Neue",Helvetica,"Segoe UI",Arial,sans-serif}
.sign{background:var(--sign);color:#fff;border-bottom:10px solid var(--line)}
.sign-in{max-width:880px;margin:0 auto;padding:40px max(5vw,20px) 34px;display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 22px;align-items:center}
.bul{width:72px;height:72px;border-radius:50%;background:var(--line);color:#fff;display:grid;place-items:center;font-weight:700;font-size:38px;line-height:1}
.sign h1{margin:0;font-size:clamp(32px,6vw,58px);line-height:1;font-weight:700;letter-spacing:-.02em}
.sign .hl{margin:8px 0 0;color:#cfd4da;font-size:18px;max-width:36em}
.sign .contact{grid-column:2;display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.sign .contact a,.sign .contact span{display:inline-block;color:#fff;text-decoration:none;font-size:14px;padding:5px 12px;border:1px solid rgba(255,255,255,.4);border-radius:999px}
.sign .contact a:hover{background:#fff;color:var(--sign)}
main{max-width:880px;margin:0 auto;padding:36px max(5vw,20px) 48px}
.about{font-size:19px;line-height:1.6;margin:0 0 34px;max-width:38em}
.map{list-style:none;margin:0;padding:0;position:relative}
.map::before{content:"";position:absolute;left:17px;top:14px;bottom:18px;width:8px;border-radius:4px;background:var(--line)}
.xfer{position:relative;display:flex;align-items:center;gap:14px;padding:26px 0 6px;font-weight:700;font-size:15px;letter-spacing:.01em}
.xfer:first-child{padding-top:0}
.ring{flex:none;width:42px;height:26px;border-radius:13px;background:var(--bg);border:4px solid var(--sign);position:relative;z-index:1}
.stop{position:relative}
.stop>button{all:unset;box-sizing:border-box;cursor:pointer;display:grid;grid-template-columns:42px minmax(0,1fr) auto;gap:2px 14px;align-items:start;width:100%;padding:12px 0;min-height:48px}
.dot{width:16px;height:16px;margin:5px 0 0 13px;border-radius:50%;background:#fff;border:4px solid var(--sign);position:relative;z-index:1;transition:transform .15s,background .15s}
.stop>button[aria-expanded=true] .dot{transform:scale(1.3);background:var(--line)}
.nm{font-weight:700;font-size:19px;line-height:1.35}.sb{display:block;font-weight:400;font-size:15px;color:var(--dim)}
.dt{color:var(--dim);font-size:14px;white-space:nowrap;padding-top:3px;font-variant-numeric:tabular-nums}
.stop>button:hover .nm{text-decoration:underline;text-decoration-color:var(--line);text-decoration-thickness:3px;text-underline-offset:4px}
.info{padding:0 0 16px 56px;max-width:44em}.info .sub{margin:0 0 6px;color:var(--dim);font-size:15px}.info p{margin:0 0 8px}.info ul{margin:0;padding-left:18px}.info li{margin:5px 0}
.blurb{font-size:17px}
.conn{margin-top:46px;padding-top:24px;border-top:1px solid rgba(0,0,0,.12)}.conn h2{font-size:22px;margin:0 0 16px;letter-spacing:-.01em}
.conn h3{font-size:14px;color:var(--dim);font-weight:600;margin:0 0 8px}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 18px;padding:0;list-style:none}.chips li{border:1px solid rgba(0,0,0,.18);border-radius:999px;padding:4px 13px;font-size:15px;background:#fff}
.foot{max-width:880px;margin:0 auto;padding:0 max(5vw,20px) 40px;color:var(--dim);font-size:13px}.foot a{color:inherit}
@media(max-width:560px){.sign-in{grid-template-columns:1fr;padding-top:28px}.sign .contact{grid-column:1}.bul{width:52px;height:52px;font-size:28px}.stop>button{grid-template-columns:42px minmax(0,1fr)}.dt{grid-column:2;padding:0;font-size:13px}.info{padding-left:56px}}`;
  const body = '<header class="sign"><div class="sign-in"><div class="bul" aria-hidden="true">' + initial + "</div><div><h1>" + h(d.name) + "</h1>" + (d.headline ? '<p class="hl">' + h(d.headline) + "</p>" : "") + "</div>" + contactsHTML(d) + "</div></header><main>" +
    (d.about ? '<p class="about">' + h(d.about) + "</p>" : "") +
    '<ol class="map" aria-label="Experience, as stops on a line">' + stops + "</ol>" +
    (d.skills.length ? '<section class="conn"><h2>Connections</h2>' + d.skills.map(s => "<h3>" + h(s.label) + '</h3><ul class="chips">' + s.items.map(i => "<li>" + h(i) + "</li>").join("") + "</ul>").join("") + "</section>" : "") + "</main>";
  return page(d, css, body, TRANSIT_JS, "#15181c");
}

// ---------- 2. Blueprint: a drawing sheet; pick a skill to see where it was used ----------
const BLUEPRINT_JS = `(function(){var c=[].slice.call(document.querySelectorAll('.spec button')),e=[].slice.call(document.querySelectorAll('.detail')),s=document.getElementById('sel');function pick(b){var on=b.getAttribute('aria-pressed')!=='true';c.forEach(function(x){x.setAttribute('aria-pressed','false')});if(on)b.setAttribute('aria-pressed','true');var t=on?b.getAttribute('data-k'):'';var n=0;e.forEach(function(x){var hit=!t||x.getAttribute('data-t').indexOf(t)>=0;x.classList.toggle('dim',!hit);if(t&&hit)n++;});s.textContent=t?(b.textContent+': used in '+n+(n===1?' detail':' details')):'Select a skill to see where it was used.';}c.forEach(function(b){b.addEventListener('click',function(){pick(b)})});})();`;
function blueprint(d, p) {
  const details = d.entries.map((e, i) => '<article class="detail" data-t="' + h([e.title, e.sub, e.tools, ...e.bullets, e.blurb].join(" ").toLowerCase()) + '"><p class="tag">' + String(i + 1).padStart(2, "0") + " &nbsp;" + h(e.section) + '</p><h3>' + h(e.title) + '</h3><p class="meta">' + [subLine(e), h(e.date)].filter(Boolean).join(" &nbsp;/&nbsp; ") + "</p>" + (e.tools ? '<p class="tools">' + h(e.tools) + "</p>" : "") + bulletsHTML(e) + "</article>").join("");
  const css = `:root{--bg:${p.bg};--ink:${p.ink};--dim:${p.dim};--acc:${p.acc};--grid:${p.grid}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 Bahnschrift,"DIN Alternate","DIN 2014","Segoe UI","Helvetica Neue",Arial,sans-serif;background-image:linear-gradient(var(--grid) 1px,transparent 1px),linear-gradient(90deg,var(--grid) 1px,transparent 1px),linear-gradient(var(--grid) 1px,transparent 1px),linear-gradient(90deg,var(--grid) 1px,transparent 1px);background-size:120px 120px,120px 120px,24px 24px,24px 24px}
.sheet{max-width:1080px;margin:28px auto;border:2px solid var(--ink);outline:1px solid var(--ink);outline-offset:7px;padding:36px clamp(18px,4vw,44px) 36px}
.top{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,290px);gap:28px;align-items:end;padding-bottom:24px;border-bottom:2px solid var(--ink);position:relative}
.top::after{content:"";position:absolute;left:0;right:0;bottom:-9px;height:0;border-bottom:1px dashed var(--dim);opacity:.6}
h1{margin:0;font-size:clamp(36px,6.2vw,68px);line-height:.98;font-weight:700;letter-spacing:.005em}
.head{margin:12px 0 0;font-size:19px;max-width:32em;color:var(--ink)}
.tb{border:2px solid var(--ink);display:grid;grid-template-columns:auto 1fr;font-size:13px;line-height:1.4}
.tb span{padding:6px 9px;border-bottom:1px solid var(--ink)}.tb span:nth-child(odd){border-right:1px solid var(--ink);color:var(--dim)}.tb span:nth-last-child(-n+2){border-bottom:0}
.intro{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:16px 32px;align-items:start;margin-top:26px}
.about{max-width:40em;font-size:17px;margin:0}
.contact{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;max-width:360px}.contact a,.contact span{display:inline-block;font-size:14px;padding:5px 11px;border:1px solid var(--ink);color:var(--ink);text-decoration:none}.contact a:hover{background:var(--acc);border-color:var(--acc);color:var(--bg)}
.spec{margin:34px 0 0}.spec h2,.dets h2{font-size:14px;margin:0 0 10px;color:var(--dim);font-weight:400;letter-spacing:.04em}
.spec div{display:flex;flex-wrap:wrap;gap:8px}
.spec button{font:inherit;font-size:14px;color:var(--ink);background:transparent;border:1px solid var(--ink);padding:6px 12px;min-height:40px;cursor:pointer}
.spec button:hover{border-color:var(--acc);color:var(--acc)}
.spec button[aria-pressed=true]{background:var(--acc);border-color:var(--acc);color:var(--bg)}
#sel{min-height:1.5em;color:var(--dim);margin:8px 0 0;font-size:14px}
.dets{margin-top:30px}.grid{columns:3 290px;column-gap:20px}
.detail{break-inside:avoid;display:inline-block;width:100%;margin:0 0 20px;border:1px solid var(--ink);padding:16px 18px 14px;position:relative;transition:opacity .2s}
.detail::before,.detail::after{content:"";position:absolute;width:12px;height:12px;border:2px solid var(--acc)}
.detail::before{top:-4px;left:-4px;border-right:0;border-bottom:0}.detail::after{bottom:-4px;right:-4px;border-left:0;border-top:0}
.detail.dim{opacity:.25}
.tag{margin:0;color:var(--acc);font-size:13px;font-variant-numeric:tabular-nums}.detail h3{margin:4px 0 2px;font-size:21px;line-height:1.2}.meta{margin:0 0 8px;color:var(--dim);font-size:14px}
.tools{margin:0 0 8px;font-size:13px;color:var(--dim)}
.detail p{margin:0 0 8px}.detail ul{margin:0;padding-left:18px}.detail li{margin:4px 0}
.foot{max-width:1080px;margin:0 auto 30px;padding:0 24px;color:var(--dim);font-size:13px}.foot a{color:inherit}
@media(max-width:760px){.top,.intro{grid-template-columns:1fr}.contact{justify-content:flex-start}.sheet{margin:12px;outline-offset:4px}}`;
  const today = new Date().toLocaleDateString("en-US", { month: "short", year: "numeric" });
  const body = '<div class="sheet"><div class="top"><div><h1>' + h(d.name) + "</h1>" + (d.headline ? '<p class="head">' + h(d.headline) + "</p>" : "") + '</div><div class="tb" aria-label="Title block"><span>Drawn by</span><span>' + h(d.name) + "</span><span>Sheet</span><span>1 of 1</span><span>Revised</span><span>" + h(today) + "</span></div></div>" +
    '<div class="intro">' + (d.about ? '<p class="about">' + h(d.about) + "</p>" : "<span></span>") + contactsHTML(d) + "</div>" +
    (d.skills.length ? '<section class="spec"><h2>Specification</h2><div>' + d.skills.flatMap(s => s.items).map(i => '<button type="button" aria-pressed="false" data-k="' + h(String(i).toLowerCase()) + '">' + h(i) + "</button>").join("") + '</div><p id="sel" aria-live="polite">Select a skill to see where it was used.</p></section>' : "") +
    '<section class="dets"><h2>Details</h2><div class="grid">' + details + "</div></section></div>";
  return page(d, css, body, d.skills.length ? BLUEPRINT_JS : "", p.bg);
}

// ---------- 3. Index cards: a card-catalog drawer; spread them out or flip through one at a time ----------
const CARDS_JS = `(function(){var cs=[].slice.call(document.querySelectorAll('.card')),i=0,deck=document.querySelector('.deck'),n=document.getElementById('n'),sp=document.getElementById('spread');if(!cs.length)return;document.body.classList.add('js');function show(k){i=(k+cs.length)%cs.length;var all=deck.classList.contains('all');cs.forEach(function(c,j){c.hidden=all?false:j!==i;});n.textContent=all?(cs.length+' cards'):('Card '+(i+1)+' of '+cs.length);document.getElementById('prev').disabled=all;document.getElementById('next').disabled=all;}function mode(all){deck.classList.toggle('all',all);sp.setAttribute('aria-pressed',all?'true':'false');sp.textContent=all?'Flip through':'Spread out';show(i);}document.getElementById('prev').onclick=function(){show(i-1)};document.getElementById('next').onclick=function(){show(i+1)};sp.onclick=function(){mode(!deck.classList.contains('all'))};document.addEventListener('keydown',function(e){if(deck.classList.contains('all'))return;if(e.key==='ArrowRight')show(i+1);if(e.key==='ArrowLeft')show(i-1);});var x0=null;deck.addEventListener('touchstart',function(e){x0=e.touches[0].clientX},{passive:true});deck.addEventListener('touchend',function(e){if(x0===null||deck.classList.contains('all'))return;var dx=e.changedTouches[0].clientX-x0;if(Math.abs(dx)>40)show(i+(dx<0?1:-1));x0=null;});mode(window.matchMedia('(min-width: 760px)').matches);})();`;
function cards(d, p) {
  const all = [];
  if (d.about) all.push('<article class="card"><h2 class="hd">About</h2><p>' + h(d.about) + "</p></article>");
  for (const e of d.entries) all.push('<article class="card"><h2 class="hd">' + h(e.title) + '</h2><p class="meta">' + [subLine(e), h(e.date)].filter(Boolean).join("; ") + "</p>" + bulletsHTML(e) + '<p class="call">' + h(e.section) + "</p></article>");
  if (d.skills.length) all.push('<article class="card"><h2 class="hd">Skills</h2>' + d.skills.map(s => "<p><b>" + h(s.label) + ":</b> " + s.items.map(h).join(", ") + "</p>").join("") + "</article>");
  const css = `:root{--desk:${p.desk};--rule:${p.rule};--red:${p.red};--label:${p.label}}
html{background:var(--desk)}
body{margin:0;background:var(--desk);color:#1d1d1f;font:17px/1.6 Georgia,"Times New Roman",serif;background-image:radial-gradient(ellipse at top,rgba(255,255,255,.08),transparent 60%)}
.drawer{max-width:1000px;margin:0 auto;padding:44px 20px 24px}
.plate{max-width:620px;margin:0 auto;background:linear-gradient(160deg,#e2c98f,#ad8a4b 52%,#d1b273);border-radius:6px;padding:16px 26px 18px;box-shadow:inset 0 1px 0 rgba(255,255,255,.6),inset 0 -1px 0 rgba(0,0,0,.2),0 4px 0 rgba(0,0,0,.35);text-align:center;color:#2c2210;position:relative}
.plate::before,.plate::after{content:"";position:absolute;top:50%;width:9px;height:9px;margin-top:-4px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#f3e2b6,#6e5527);box-shadow:0 1px 0 rgba(0,0,0,.3)}.plate::before{left:10px}.plate::after{right:10px}
.plate h1{margin:0;font-size:clamp(28px,5.5vw,46px);line-height:1.1;font-weight:700;letter-spacing:.01em}
.plate p{margin:4px 0 0;font-size:16px}
.contact{display:flex;flex-wrap:wrap;justify-content:center;gap:8px 20px;margin:22px 0 22px;color:var(--label);font-size:16px}.contact a{color:var(--label);text-underline-offset:3px}
.controls{display:none;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap;margin:0 0 20px;color:var(--label);font-size:15px}
.js .controls{display:flex}
.controls button{font:inherit;font-size:15px;background:rgba(255,255,255,.12);color:var(--label);border:1px solid currentColor;border-radius:4px;padding:6px 14px;min-height:44px;cursor:pointer}
.controls button:disabled{opacity:.4;cursor:default}
.controls button[aria-pressed=true]{background:var(--label);color:var(--desk)}
#n{min-width:7.5em;text-align:center}
.deck{display:grid;gap:22px;max-width:620px;margin:0 auto}
.deck.all{max-width:none;grid-template-columns:repeat(auto-fill,minmax(min(100%,420px),1fr));align-items:start}
.card{background-color:#fffef9;border-radius:3px;padding:14px 22px 20px;min-height:280px;position:relative;box-shadow:0 1px 0 rgba(0,0,0,.2),0 18px 28px -18px rgba(0,0,0,.7);background-image:linear-gradient(var(--red),var(--red)),repeating-linear-gradient(to bottom,transparent 0 27px,var(--rule) 27px 28px);background-size:100% 2px,100% calc(100% - 70px);background-position:0 56px,0 70px;background-repeat:no-repeat;font:15px/28px "American Typewriter","Courier Prime","Courier New",Courier,monospace}
.card::after{content:"";position:absolute;left:50%;bottom:10px;width:14px;height:14px;margin-left:-7px;border-radius:50%;background:var(--desk);opacity:.85;box-shadow:inset 0 2px 3px rgba(0,0,0,.5)}
.card .hd{margin:0 0 28px;font:700 18px/28px "American Typewriter","Courier Prime","Courier New",Courier,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.card .meta{margin:0;color:#555}.card p{margin:0}.card ul{margin:0;padding-left:20px}.card li{margin:0}
.card .call{position:absolute;top:14px;right:22px;font-size:12px;line-height:28px;color:#8a8a8a}
.foot{text-align:center;color:var(--label);font-size:13px;padding:14px 20px 36px;opacity:.85}.foot a{color:inherit}`;
  const body = '<div class="drawer"><header class="plate"><h1>' + h(d.name) + "</h1>" + (d.headline ? "<p>" + h(d.headline) + "</p>" : "") + "</header>" + contactsHTML(d) +
    '<div class="controls"><button type="button" id="prev">Previous</button><span id="n" aria-live="polite"></span><button type="button" id="next">Next</button><button type="button" id="spread" aria-pressed="false">Spread out</button></div>' +
    '<div class="deck">' + all.join("") + "</div></div>";
  return page(d, css, body, CARDS_JS, p.desk);
}

// ---------- 4. Field notebook: tabbed pages, one section per tab ----------
const NOTEBOOK_JS = `(function(){var t=[].slice.call(document.querySelectorAll('[role=tab]'));if(!t.length)return;function sel(k){t.forEach(function(x,j){var on=j===k;x.setAttribute('aria-selected',on?'true':'false');x.tabIndex=on?0:-1;document.getElementById(x.getAttribute('aria-controls')).hidden=!on;});}t.forEach(function(x,i){x.addEventListener('click',function(){sel(i)});x.addEventListener('keydown',function(e){var k=null;if(e.key==='ArrowDown'||e.key==='ArrowRight')k=(i+1)%t.length;if(e.key==='ArrowUp'||e.key==='ArrowLeft')k=(i-1+t.length)%t.length;if(k!==null){e.preventDefault();sel(k);t[k].focus();}});});sel(0);})();`;
function notebook(d, p) {
  const pages = [];
  if (d.about || d.contacts.length) pages.push({ name: "About", html: (d.about ? '<p class="lead">' + h(d.about) + "</p>" : "") + contactsHTML(d) });
  for (const sec of d.sections) pages.push({ name: sec, html: d.entries.filter(e => e.section === sec).map(e => '<div class="entry"><div class="eh"><h3>' + h(e.title) + '</h3><span class="when">' + h(e.date) + '</span></div><p class="meta">' + subLine(e) + "</p>" + bulletsHTML(e) + "</div>").join("") });
  if (d.skills.length) pages.push({ name: "Skills", html: d.skills.map(s => '<div class="entry"><h3>' + h(s.label) + '</h3><ul class="tags">' + s.items.map(i => "<li>" + h(i) + "</li>").join("") + "</ul></div>").join("") });
  const tabs = pages.map((pg, i) => '<button role="tab" id="t' + i + '" aria-controls="p' + i + '" aria-selected="' + (i === 0) + '" style="--c:' + p.tabs[i % p.tabs.length] + '">' + h(pg.name) + "</button>").join("");
  const panels = pages.map((pg, i) => '<section role="tabpanel" id="p' + i + '" aria-labelledby="t' + i + '" style="--c:' + p.tabs[i % p.tabs.length] + '"><h2>' + h(pg.name) + "</h2>" + pg.html + "</section>").join("");
  const sans = `"Avenir Next","Gill Sans","Gill Sans MT",Seravek,"Segoe UI",Roboto,sans-serif`;
  const css = `:root{--bg:${p.bg};--paper:${p.paper};--ink:${p.ink};--dim:${p.dim};--dot:${p.dot}}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.65 "Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Charter,Georgia,serif}
.book{max-width:960px;margin:40px auto;padding:0 16px;display:grid;grid-template-columns:minmax(0,1fr) 176px;align-items:stretch}
.paper{background:var(--paper);background-image:radial-gradient(var(--dot) 1.1px,transparent 1.2px);background-size:22px 22px;background-position:11px 11px;border-radius:6px 0 0 6px;box-shadow:0 24px 44px -26px rgba(0,0,0,.55),0 1px 0 rgba(0,0,0,.08);padding:40px clamp(20px,5vw,56px) 44px;min-height:480px;border-left:16px solid var(--ink);position:relative}
.paper::before{content:"";position:absolute;left:-16px;top:0;bottom:0;width:16px;background:repeating-linear-gradient(to bottom,transparent 0 30px,rgba(255,255,255,.25) 30px 32px)}
header{border-bottom:2px solid var(--ink);padding-bottom:18px;margin-bottom:26px}
h1{margin:0;font:700 clamp(34px,6vw,58px)/1.02 ${sans};letter-spacing:-.015em}
header p{margin:10px 0 0;color:var(--dim);font-size:19px}
[role=tablist]{display:flex;flex-direction:column;gap:6px;padding-top:56px}
[role=tab]{font:600 15px/1.25 ${sans};text-align:left;border:0;border-radius:0 10px 10px 0;background:var(--c);color:#fff;padding:13px 16px 13px 14px;min-height:46px;cursor:pointer;filter:saturate(.75) brightness(.95);margin-left:-4px;box-shadow:inset 6px 0 6px -6px rgba(0,0,0,.4);transition:transform .15s,filter .15s}
[role=tab]:hover{filter:none}
[role=tab][aria-selected=true]{filter:none;transform:translateX(8px);box-shadow:none}
[role=tabpanel] h2{margin:0 0 16px;font:700 26px/1.2 ${sans};color:var(--c)}
.lead{font-size:20px;margin:0 0 18px}
.contact{display:flex;flex-wrap:wrap;gap:8px}.contact a,.contact span{display:inline-block;font:500 15px/1.3 ${sans};padding:6px 12px;border-radius:999px;background:var(--c,var(--ink));color:#fff;text-decoration:none}.contact a:hover{filter:brightness(1.12)}
.entry{padding:16px 0;border-top:1px dashed color-mix(in srgb,var(--dim) 60%,transparent)}.entry:first-of-type{border-top:0;padding-top:0}
.eh{display:flex;justify-content:space-between;gap:12px;align-items:baseline}
.entry h3{margin:0;font:700 19px/1.3 ${sans}}.when{flex:none;color:var(--dim);font:14px/1.3 ${sans}}.meta{margin:2px 0 8px;color:var(--dim);font-style:italic}.meta:empty{display:none}.entry p{margin:0 0 6px}.entry ul{margin:0;padding-left:20px}.entry li{margin:4px 0}
.tags{list-style:none;padding:0!important;display:flex;flex-wrap:wrap;gap:6px 8px;margin-top:6px!important}.tags li{margin:0!important;padding:2px 10px;border:1px solid var(--c);border-radius:4px;font-size:15px}
.foot{max-width:960px;margin:0 auto 32px;padding:0 16px;color:var(--dim);font-size:13px}.foot a{color:inherit}
@media(max-width:680px){.book{grid-template-columns:1fr;margin-top:20px}[role=tablist]{flex-direction:row;flex-wrap:wrap;gap:4px;padding:0;order:-1;margin:0 0 -2px 8px}[role=tab]{border-radius:8px 8px 0 0;margin:0;padding:10px 12px;min-height:44px;box-shadow:none}[role=tab][aria-selected=true]{transform:translateY(-4px)}.paper{border-left-width:8px;border-radius:0 0 6px 6px;min-height:0}.paper::before{display:none}.eh{flex-direction:column;gap:0}}`;
  const body = '<div class="book"><div class="paper"><header><h1>' + h(d.name) + "</h1>" + (d.headline ? "<p>" + h(d.headline) + "</p>" : "") + "</header>" + panels + '</div><div role="tablist" aria-label="Notebook sections">' + tabs + "</div></div>";
  return page(d, css, body, NOTEBOOK_JS, p.bg);
}

// ---------- 5. Years: scrub through time; big numerals, what was happening that year ----------
const YEARS_JS = `(function(){var r=document.getElementById('yr');if(!r)return;var big=document.getElementById('big'),es=[].slice.call(document.querySelectorAll('.ev')),ys=[].slice.call(document.querySelectorAll('.jump button'));document.body.classList.add('js');function go(){var y=+r.value;big.textContent=y;r.setAttribute('aria-valuetext',String(y));var n=0;es.forEach(function(e){var on=y>=+e.getAttribute('data-a')&&y<=+e.getAttribute('data-b');e.hidden=!on;if(on)n++;});ys.forEach(function(b){b.setAttribute('aria-pressed',+b.textContent===y?'true':'false')});document.getElementById('cnt').textContent=n?(n+(n===1?' thing':' things')+' going on in '+y):'Nothing listed for '+y;}r.addEventListener('input',go);ys.forEach(function(b){b.addEventListener('click',function(){r.value=b.textContent;go();})});go();})();`;
function years(d, p) {
  const dated = d.entries.filter(e => e.years);
  const lo = dated.length ? Math.min(...dated.map(e => e.years[0])) : new Date().getFullYear();
  const hi = dated.length ? Math.max(...dated.map(e => e.years[1])) : lo;
  const start = Math.min(hi, Math.max(lo, new Date().getFullYear())); // open on this year, not a future graduation year
  const ev = d.entries.map(e => '<article class="ev"' + (e.years ? ' data-a="' + e.years[0] + '" data-b="' + e.years[1] + '"' : ' data-a="0" data-b="9999"') + '><p class="when">' + h(e.date) + "</p><h3>" + h(e.title) + '</h3><p class="meta">' + subLine(e) + "</p>" + bulletsHTML(e) + "</article>").join("");
  const yrs = []; for (let y = lo; y <= hi && yrs.length < 30; y++) yrs.push(y);
  const css = `:root{--bg:${p.bg};--ink:${p.ink};--dim:${p.dim};--acc:${p.acc}}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.6 "Avenir Next",Avenir,"Segoe UI",Roboto,"Helvetica Neue",sans-serif}
main{max-width:1040px;margin:0 auto;padding:44px max(5vw,20px) 44px}
.top{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:18px 40px;align-items:end}
h1{margin:0;font:800 clamp(36px,6.4vw,68px)/.98 "Avenir Next Condensed","Avenir Next","Arial Narrow","Roboto Condensed",sans-serif;letter-spacing:-.02em}
.head{margin:10px 0 0;font-size:20px;max-width:32em;color:var(--dim)}
.about{font-size:19px;max-width:38em;margin:22px 0 0}
.contact{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end}.contact a,.contact span{display:inline-block;font-size:15px;font-weight:600;padding:7px 14px;border:2px solid var(--acc);color:var(--ink);text-decoration:none;border-radius:4px}.contact a:hover{background:var(--acc);color:var(--bg)}
.scrub{display:none;margin:40px 0 10px;padding-top:8px;border-top:1px solid color-mix(in srgb,var(--ink) 20%,transparent)}.js .scrub{display:block}
#big{font:800 clamp(120px,27vw,280px)/.8 "Avenir Next Condensed",Impact,Haettenschweiler,"Arial Narrow Bold",sans-serif;color:var(--acc);letter-spacing:-.04em;display:block;margin:10px 0 6px;font-variant-numeric:tabular-nums}
.scrub label{display:block;color:var(--dim);font-size:15px;margin:10px 0 4px}
input[type=range]{width:100%;accent-color:var(--acc);height:36px;margin:0;cursor:pointer}
.jump{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 0}
.jump button{font:inherit;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;background:transparent;color:var(--ink);border:1px solid color-mix(in srgb,var(--ink) 35%,transparent);border-radius:999px;padding:4px 12px;min-height:36px;cursor:pointer}
.jump button[aria-pressed=true]{background:var(--acc);border-color:var(--acc);color:var(--bg)}
#cnt{margin:14px 0 0;font-weight:600}
.evs{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:26px 22px;margin-top:22px}
.ev{border-top:4px solid var(--acc);padding-top:12px}.ev .when{margin:0;font-size:14px;font-weight:600;color:var(--acc)}.ev h3{margin:2px 0 0;font-size:21px;line-height:1.25}.meta{margin:2px 0 8px;color:var(--dim);font-size:15px}.meta:empty{display:none}.ev p{margin:0 0 6px}.ev ul{margin:0;padding-left:18px}.ev li{margin:4px 0}
.skills{margin-top:48px;padding-top:22px;border-top:1px solid color-mix(in srgb,var(--ink) 20%,transparent);display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:12px 28px}.skills h2{font-size:15px;margin:0 0 4px;color:var(--dim);font-weight:600}.skills p{margin:0}
.foot{max-width:1040px;margin:0 auto 32px;padding:0 max(5vw,20px);color:var(--dim);font-size:13px}.foot a{color:inherit}
@media(max-width:720px){.top{grid-template-columns:1fr}.contact{justify-content:flex-start}}`;
  const body = '<main><div class="top"><div><h1>' + h(d.name) + "</h1>" + (d.headline ? '<p class="head">' + h(d.headline) + "</p>" : "") + "</div>" + contactsHTML(d) + "</div>" + (d.about ? '<p class="about">' + h(d.about) + "</p>" : "") +
    (dated.length && hi > lo ? '<div class="scrub"><span id="big" aria-hidden="true">' + start + '</span><label for="yr">Slide through the years</label><input type="range" id="yr" min="' + lo + '" max="' + hi + '" step="1" value="' + start + '"><div class="jump" role="group" aria-label="Jump to a year">' + yrs.map(y => '<button type="button" aria-pressed="false">' + y + "</button>").join("") + '</div><p id="cnt" aria-live="polite"></p></div>' : "") +
    '<div class="evs">' + ev + "</div>" +
    (d.skills.length ? '<section class="skills" aria-label="Skills">' + d.skills.map(s => "<div><h2>" + h(s.label) + "</h2><p>" + s.items.map(h).join(", ") + "</p></div>").join("") + "</section>" : "") + "</main>";
  return page(d, css, body, dated.length && hi > lo ? YEARS_JS : "", p.bg);
}

export const THEMES = {
  transit: { name: "Line map", blurb: "Your path as a transit line. Tap a stop to open it.", build: transit, palettes: {
    red: { name: "Red line", line: "#d8352a", bg: "#f6f7f8", ink: "#16191d", dim: "#5d646c" },
    blue: { name: "Blue line", line: "#1d5fbf", bg: "#f4f6f9", ink: "#141a22", dim: "#5a6470" },
    green: { name: "Green line", line: "#178a4c", bg: "#f5f7f5", ink: "#141b16", dim: "#58645b" } } },
  blueprint: { name: "Blueprint", blurb: "A technical drawing sheet. Pick a skill to see where you used it.", build: blueprint, palettes: {
    blue: { name: "Blueprint", bg: "#12406f", ink: "#eaf2fc", dim: "#a9c3e3", acc: "#ffd166", grid: "rgba(255,255,255,.08)" },
    white: { name: "Whiteprint", bg: "#f5f8fc", ink: "#173a63", dim: "#5b7391", acc: "#d9481f", grid: "rgba(23,58,99,.07)" },
    graphite: { name: "Graphite", bg: "#e8e9ea", ink: "#25292d", dim: "#62686e", acc: "#0b6bcb", grid: "rgba(37,41,45,.07)" } } },
  cards: { name: "Index cards", blurb: "A card-catalog drawer. Flip through your experience one card at a time.", build: cards, palettes: {
    oak: { name: "Oak drawer", desk: "#5b3d26", rule: "#a9c9ea", red: "#e05a5a", label: "#f3e6cf" },
    slate: { name: "Slate desk", desk: "#2c3a40", rule: "#a9c9ea", red: "#e05a5a", label: "#e6eef0" },
    sage: { name: "Sage desk", desk: "#5e6b57", rule: "#b6cfe8", red: "#d9534f", label: "#f1f4ec" } } },
  notebook: { name: "Field notebook", blurb: "A notebook with colored tabs, one section per page.", build: notebook, palettes: {
    moss: { name: "Moss", bg: "#cfd8cc", paper: "#f3f6f0", ink: "#1f2a22", dim: "#5b6b5e", dot: "rgba(31,42,34,.16)", tabs: ["#2f6b4f", "#4f7d3a", "#1f5f7a", "#7a5a2f", "#6b3f69"] },
    sea: { name: "Sea", bg: "#c9d6dd", paper: "#f2f6f8", ink: "#162630", dim: "#566a77", dot: "rgba(22,38,48,.15)", tabs: ["#1f5f7a", "#2b7a78", "#3a5a9b", "#4f7d3a", "#7a3f5a"] },
    plum: { name: "Plum", bg: "#d8d0dc", paper: "#f7f4f8", ink: "#261a2a", dim: "#6b5a70", dot: "rgba(38,26,42,.14)", tabs: ["#6b3f69", "#3f4f8a", "#2f6b4f", "#8a4f2a", "#2b6a7a"] } } },
  years: { name: "Years", blurb: "Big numerals and a slider. Scrub through time to see what you were doing.", build: years, palettes: {
    teal: { name: "Deep teal", bg: "#0f4c5c", ink: "#eef5f4", dim: "#a7c6c5", acc: "#ffb703" },
    yellow: { name: "Signal yellow", bg: "#ffd23f", ink: "#1b1b1b", dim: "#4b4426", acc: "#1b1b1b" },
    violet: { name: "Violet", bg: "#2d1e4f", ink: "#f3efff", dim: "#b8abd8", acc: "#7ee0c3" } } }
};
export const THEME_SCRIPTS = [TRANSIT_JS, BLUEPRINT_JS, CARDS_JS, NOTEBOOK_JS, YEARS_JS];

export function buildSite(resume, copy, themeId, paletteId, opts = {}) {
  const t = THEMES[themeId] || THEMES.transit;
  const p = t.palettes[paletteId] || Object.values(t.palettes)[0];
  const html = t.build(shape(resume, copy, opts), p);
  return opts.credit ? html.replace('<footer class="foot">', '<footer class="foot">Made with <a href="' + h(opts.credit) + '" style="color:inherit">Resume Tailor</a>. ') : html;
}
export const scriptFor = themeId => ({ transit: TRANSIT_JS, blueprint: BLUEPRINT_JS, cards: CARDS_JS, notebook: NOTEBOOK_JS, years: YEARS_JS }[themeId] || TRANSIT_JS);
