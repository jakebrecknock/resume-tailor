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
  const contacts = (r.contact || []).filter(x => x && x.text && show[x.kind in show ? x.kind : "other"]).map(x => ({ text: x.text, href: x.kind === "email" ? safeUrl("mailto:" + String(x.text).replace(/^mailto:/i, "")) : x.kind === "phone" ? "" : safeUrl(x.url || x.text) }));
  return { name: r.name || "", headline: c.headline || "", about: c.about || "", entries, skills, contacts, sections: [...new Set(entries.map(e => e.section))] };
}
const contactsHTML = (d, cls = "contact") => '<p class="' + cls + '">' + d.contacts.map(x => x.href ? '<a href="' + h(x.href) + '">' + h(x.text) + "</a>" : "<span>" + h(x.text) + "</span>").join(" ") + "</p>";
const bulletsHTML = e => (e.blurb ? "<p>" + h(e.blurb) + "</p>" : "") + (e.bullets.length ? "<ul>" + e.bullets.map(b => "<li>" + h(b) + "</li>").join("") + "</ul>" : "");
const subLine = e => [e.sub, e.loc].filter(Boolean).map(h).join(", ");
const page = (d, css, body, script) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${h(d.name)}</title>
<meta name="description" content="${h(d.headline)}">
<style>*{box-sizing:border-box}a:focus-visible,button:focus-visible,input:focus-visible,[tabindex]:focus-visible{outline:3px solid currentColor;outline-offset:3px}${css}${RM}</style>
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
  const stops = d.sections.map(sec => '<li class="xfer"><span>' + h(sec) + "</span></li>" + d.entries.filter(e => e.section === sec).map(e => {
    const id = "s" + n++;
    return '<li class="stop"><button type="button" aria-expanded="true" aria-controls="' + id + '"><span class="dot" aria-hidden="true"></span><span class="nm">' + h(e.title) + '</span><span class="dt">' + h(e.date) + '</span></button><div class="info" id="' + id + '">' + (subLine(e) ? '<p class="sub">' + subLine(e) + "</p>" : "") + bulletsHTML(e) + "</div></li>";
  }).join("")).join("");
  const css = `:root{--line:${p.line};--bg:${p.bg};--ink:${p.ink};--dim:${p.dim}}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.55 "Helvetica Neue",Helvetica,Arial,sans-serif}
.sign{background:#16191d;color:#fff;padding:28px max(5vw,20px) 24px;display:flex;gap:18px;align-items:center;border-bottom:8px solid var(--line)}
.bul{flex:none;width:64px;height:64px;border-radius:50%;background:var(--line);color:#fff;display:grid;place-items:center;font-weight:700;font-size:34px}
.sign h1{margin:0;font-size:clamp(30px,6vw,54px);line-height:1.02;font-weight:700;letter-spacing:-.01em}
.sign p{margin:6px 0 0;color:#c9ced4;font-size:17px}
main{max-width:760px;margin:0 auto;padding:28px max(5vw,20px) 40px}
.about{font-size:19px;margin:0 0 10px}
.contact{display:flex;flex-wrap:wrap;gap:6px 18px;margin:0 0 28px}.contact a{color:var(--ink);text-decoration-color:var(--line);text-decoration-thickness:2px;text-underline-offset:3px}.contact span{color:var(--dim)}
.map{list-style:none;margin:0;padding:0 0 0 0;position:relative}
.map::before{content:"";position:absolute;left:15px;top:10px;bottom:10px;width:10px;border-radius:5px;background:var(--line)}
.xfer{position:relative;padding:22px 0 8px 52px;font-weight:700;font-size:15px;color:var(--dim)}
.xfer::before{content:"";position:absolute;left:6px;top:20px;width:28px;height:28px;border-radius:50%;background:var(--bg);border:5px solid #16191d}
.stop{position:relative}
.stop>button{all:unset;box-sizing:border-box;cursor:pointer;display:grid;grid-template-columns:40px minmax(0,1fr) auto;gap:4px 12px;align-items:center;width:100%;padding:10px 0;min-height:48px}
.dot{width:18px;height:18px;margin-left:11px;border-radius:50%;background:#fff;border:4px solid #16191d;position:relative;z-index:1;transition:transform .15s}
.stop>button[aria-expanded=true] .dot{transform:scale(1.35);background:var(--line)}
.nm{font-weight:700;font-size:19px}.dt{color:var(--dim);font-size:14px;white-space:nowrap}
.stop>button:hover .nm{text-decoration:underline;text-decoration-color:var(--line);text-decoration-thickness:3px;text-underline-offset:4px}
.info{padding:0 0 14px 52px}.info .sub{margin:0 0 6px;color:var(--dim)}.info p{margin:0 0 8px}.info ul{margin:0;padding-left:18px}.info li{margin:4px 0}
.conn{margin-top:36px}.conn h2{font-size:15px;color:var(--dim);margin:0 0 10px}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px;padding:0;list-style:none}.chips li{border:2px solid #16191d;border-radius:999px;padding:3px 12px;font-size:15px;background:#fff}
.foot{max-width:760px;margin:0 auto;padding:0 max(5vw,20px) 40px;color:var(--dim);font-size:13px}
@media(max-width:560px){.dt{grid-column:2;font-size:13px}.bul{width:48px;height:48px;font-size:26px}}`;
  const body = '<header class="sign"><div class="bul" aria-hidden="true">' + initial + "</div><div><h1>" + h(d.name) + "</h1>" + (d.headline ? "<p>" + h(d.headline) + "</p>" : "") + "</div></header><main>" +
    (d.about ? '<p class="about">' + h(d.about) + "</p>" : "") + contactsHTML(d) +
    '<ol class="map" aria-label="Experience, as stops on a line">' + stops + "</ol>" +
    (d.skills.length ? '<section class="conn"><h2>Connections</h2>' + d.skills.map(s => '<p style="margin:0 0 4px;font-weight:700">' + h(s.label) + '</p><ul class="chips">' + s.items.map(i => "<li>" + h(i) + "</li>").join("") + "</ul>").join("") + "</section>" : "") + "</main>";
  return page(d, css, body, TRANSIT_JS);
}

// ---------- 2. Blueprint: a drawing sheet; pick a skill to see where it was used ----------
const BLUEPRINT_JS = `(function(){var c=[].slice.call(document.querySelectorAll('.spec button')),e=[].slice.call(document.querySelectorAll('.detail')),s=document.getElementById('sel');function pick(b){var on=b.getAttribute('aria-pressed')!=='true';c.forEach(function(x){x.setAttribute('aria-pressed','false')});if(on)b.setAttribute('aria-pressed','true');var t=on?b.getAttribute('data-k'):'';var n=0;e.forEach(function(x){var hit=!t||x.getAttribute('data-t').indexOf(t)>=0;x.classList.toggle('dim',!hit);if(t&&hit)n++;});s.textContent=t?(b.textContent+': used in '+n+(n===1?' detail':' details')):'Select a skill to see where it was used.';}c.forEach(function(b){b.addEventListener('click',function(){pick(b)})});})();`;
function blueprint(d, p) {
  const details = d.entries.map((e, i) => '<article class="detail" data-t="' + h([e.title, e.sub, e.tools, ...e.bullets, e.blurb].join(" ").toLowerCase()) + '"><p class="tag">Detail ' + (i + 1) + ", " + h(e.section) + '</p><h3>' + h(e.title) + '</h3><p class="meta">' + [subLine(e), h(e.date)].filter(Boolean).join(" &nbsp;/&nbsp; ") + "</p>" + bulletsHTML(e) + "</article>").join("");
  const css = `:root{--bg:${p.bg};--ink:${p.ink};--dim:${p.dim};--acc:${p.acc};--grid:${p.grid}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Bahnschrift,"DIN Alternate","Segoe UI","Arial Narrow",Arial,sans-serif;background-image:linear-gradient(var(--grid) 1px,transparent 1px),linear-gradient(90deg,var(--grid) 1px,transparent 1px);background-size:24px 24px}
.sheet{max-width:1040px;margin:24px auto;border:2px solid var(--ink);outline:1px solid var(--ink);outline-offset:6px;padding:28px clamp(16px,4vw,40px) 32px;position:relative}
.top{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,300px);gap:24px;align-items:end;border-bottom:2px solid var(--ink);padding-bottom:20px}
h1{margin:0;font-size:clamp(34px,6vw,64px);line-height:1;font-weight:700;letter-spacing:.01em}
.head{margin:10px 0 0;font-size:18px;max-width:34em}
.tb{border:2px solid var(--ink);display:grid;grid-template-columns:auto 1fr;font-size:13px}
.tb span{padding:5px 8px;border-bottom:1px solid var(--ink)}.tb span:nth-child(odd){border-right:1px solid var(--ink);color:var(--dim)}.tb span:nth-last-child(-n+2){border-bottom:0}
.about{max-width:40em;font-size:17px;margin:20px 0 0}
.contact{display:flex;flex-wrap:wrap;gap:6px 20px;margin:12px 0 0}.contact a{color:var(--acc)}.contact span{color:var(--dim)}
.spec{margin:28px 0 8px}.spec h2,.dets h2{font-size:15px;margin:0 0 8px;color:var(--dim);font-weight:400}
.spec div{display:flex;flex-wrap:wrap;gap:8px}
.spec button{font:inherit;font-size:14px;color:var(--ink);background:transparent;border:1px solid var(--ink);padding:6px 12px;min-height:40px;cursor:pointer}
.spec button[aria-pressed=true]{background:var(--acc);border-color:var(--acc);color:var(--bg)}
#sel{min-height:1.5em;color:var(--dim);margin:6px 0 0}
.dets{margin-top:24px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:18px}
.detail{border:1px solid var(--ink);padding:14px 16px;position:relative;transition:opacity .2s}
.detail::before,.detail::after{content:"";position:absolute;width:12px;height:12px;border:2px solid var(--acc)}
.detail::before{top:-4px;left:-4px;border-right:0;border-bottom:0}.detail::after{bottom:-4px;right:-4px;border-left:0;border-top:0}
.detail.dim{opacity:.28}
.tag{margin:0;color:var(--acc);font-size:13px}.detail h3{margin:2px 0 2px;font-size:20px}.meta{margin:0 0 8px;color:var(--dim);font-size:14px}
.detail p{margin:0 0 8px}.detail ul{margin:0;padding-left:18px}.detail li{margin:4px 0}
.foot{max-width:1040px;margin:0 auto 28px;padding:0 20px;color:var(--dim);font-size:13px}
@media(max-width:700px){.top{grid-template-columns:1fr}.sheet{margin:12px;outline-offset:4px}}`;
  const today = new Date().toLocaleDateString("en-US", { month: "short", year: "numeric" });
  const body = '<div class="sheet"><div class="top"><div><h1>' + h(d.name) + "</h1>" + (d.headline ? '<p class="head">' + h(d.headline) + "</p>" : "") + '</div><div class="tb" aria-label="Title block"><span>Drawn by</span><span>' + h(d.name) + "</span><span>Sheet</span><span>1 of 1</span><span>Revised</span><span>" + h(today) + "</span></div></div>" +
    (d.about ? '<p class="about">' + h(d.about) + "</p>" : "") + contactsHTML(d) +
    (d.skills.length ? '<section class="spec"><h2>Specification</h2><div>' + d.skills.flatMap(s => s.items).map(i => '<button type="button" aria-pressed="false" data-k="' + h(String(i).toLowerCase()) + '">' + h(i) + "</button>").join("") + '</div><p id="sel" aria-live="polite">Select a skill to see where it was used.</p></section>' : "") +
    '<section class="dets"><h2>Details</h2><div class="grid">' + details + "</div></section></div>";
  return page(d, css, body, d.skills.length ? BLUEPRINT_JS : "");
}

// ---------- 3. Index cards: a card catalog drawer; flip through one card at a time ----------
const CARDS_JS = `(function(){var cs=[].slice.call(document.querySelectorAll('.card')),i=0,deck=document.querySelector('.deck'),n=document.getElementById('n'),sp=document.getElementById('spread');if(!cs.length)return;document.body.classList.add('js');function show(k){i=(k+cs.length)%cs.length;cs.forEach(function(c,j){c.hidden=deck.classList.contains('all')?false:j!==i;});n.textContent='Card '+(i+1)+' of '+cs.length;}document.getElementById('prev').onclick=function(){show(i-1)};document.getElementById('next').onclick=function(){show(i+1)};sp.onclick=function(){var on=deck.classList.toggle('all');sp.setAttribute('aria-pressed',on?'true':'false');show(i);};document.addEventListener('keydown',function(e){if(e.key==='ArrowRight')show(i+1);if(e.key==='ArrowLeft')show(i-1);});var x0=null;deck.addEventListener('touchstart',function(e){x0=e.touches[0].clientX},{passive:true});deck.addEventListener('touchend',function(e){if(x0===null)return;var dx=e.changedTouches[0].clientX-x0;if(Math.abs(dx)>40)show(i+(dx<0?1:-1));x0=null;});show(0);})();`;
function cards(d, p) {
  const all = [];
  if (d.about) all.push('<article class="card"><p class="hd">About</p><p>' + h(d.about) + "</p></article>");
  for (const e of d.entries) all.push('<article class="card"><p class="hd">' + h(e.title) + '</p><p class="meta">' + [subLine(e), h(e.date)].filter(Boolean).join("; ") + "</p>" + bulletsHTML(e) + "</article>");
  if (d.skills.length) all.push('<article class="card"><p class="hd">Skills</p>' + d.skills.map(s => "<p><b>" + h(s.label) + ":</b> " + s.items.map(h).join(", ") + "</p>").join("") + "</article>");
  const css = `:root{--desk:${p.desk};--rule:${p.rule};--red:${p.red};--label:${p.label}}
body{margin:0;background:var(--desk);color:#1d1d1f;font:17px/1.6 Georgia,"Times New Roman",serif}
.drawer{max-width:720px;margin:0 auto;padding:40px 20px 24px}
.plate{background:linear-gradient(160deg,#d9bd7f,#a88445 55%,#c9a964);border-radius:6px;padding:14px 22px;box-shadow:inset 0 1px 0 rgba(255,255,255,.55),0 3px 0 rgba(0,0,0,.35);text-align:center;color:#2c2210}
.plate h1{margin:0;font-size:clamp(28px,5.5vw,44px);line-height:1.1;font-weight:700}
.plate p{margin:4px 0 0;font-size:16px}
.contact{display:flex;flex-wrap:wrap;justify-content:center;gap:4px 18px;margin:14px 0 26px;color:var(--label)}.contact a{color:var(--label)}
.controls{display:none;gap:10px;align-items:center;justify-content:center;margin:0 0 16px;color:var(--label);font-size:15px}
.js .controls{display:flex}
.controls button{font:inherit;font-size:15px;background:rgba(255,255,255,.14);color:var(--label);border:1px solid currentColor;border-radius:4px;padding:6px 14px;min-height:44px;cursor:pointer}
.controls button[aria-pressed=true]{background:var(--label);color:var(--desk)}
#n{min-width:7.5em;text-align:center}
.deck{display:grid;gap:18px}
.card{background:#fffefb;border-radius:3px;padding:16px 22px 22px;min-height:300px;box-shadow:0 2px 0 rgba(0,0,0,.18),0 18px 30px -18px rgba(0,0,0,.6);background-image:linear-gradient(var(--red),var(--red)),repeating-linear-gradient(transparent 0 27px,var(--rule) 27px 28px);background-size:100% 2px,100% 100%;background-position:0 54px,0 56px;background-repeat:no-repeat,repeat-y;font-family:"American Typewriter","Courier Prime","Courier New",Courier,monospace;font-size:16px;line-height:28px}
.card .hd{margin:0 0 28px;font-size:20px;font-weight:700;line-height:24px}
.card .meta{margin:0;color:#555}.card p{margin:0}.card ul{margin:0;padding-left:20px}.card li{margin:0}
.foot{text-align:center;color:var(--label);font-size:13px;padding:10px 20px 36px;opacity:.8}`;
  const body = '<div class="drawer"><header class="plate"><h1>' + h(d.name) + "</h1>" + (d.headline ? "<p>" + h(d.headline) + "</p>" : "") + "</header>" + contactsHTML(d) +
    '<div class="controls"><button type="button" id="prev">Previous</button><span id="n" aria-live="polite"></span><button type="button" id="next">Next</button><button type="button" id="spread" aria-pressed="false">Spread out</button></div>' +
    '<div class="deck">' + all.join("") + "</div></div>";
  return page(d, css, body, CARDS_JS);
}

// ---------- 4. Field notebook: tabbed pages, one section per tab ----------
const NOTEBOOK_JS = `(function(){var t=[].slice.call(document.querySelectorAll('[role=tab]'));if(!t.length)return;function sel(k){t.forEach(function(x,j){var on=j===k;x.setAttribute('aria-selected',on?'true':'false');x.tabIndex=on?0:-1;document.getElementById(x.getAttribute('aria-controls')).hidden=!on;});}t.forEach(function(x,i){x.addEventListener('click',function(){sel(i)});x.addEventListener('keydown',function(e){var k=null;if(e.key==='ArrowDown'||e.key==='ArrowRight')k=(i+1)%t.length;if(e.key==='ArrowUp'||e.key==='ArrowLeft')k=(i-1+t.length)%t.length;if(k!==null){e.preventDefault();sel(k);t[k].focus();}});});sel(0);})();`;
function notebook(d, p) {
  const pages = [];
  if (d.about || d.contacts.length) pages.push({ name: "About", html: (d.about ? '<p class="lead">' + h(d.about) + "</p>" : "") + contactsHTML(d) });
  for (const sec of d.sections) pages.push({ name: sec, html: d.entries.filter(e => e.section === sec).map(e => '<div class="entry"><h3>' + h(e.title) + '</h3><p class="meta">' + [subLine(e), h(e.date)].filter(Boolean).join("; ") + "</p>" + bulletsHTML(e) + "</div>").join("") });
  if (d.skills.length) pages.push({ name: "Skills", html: d.skills.map(s => '<div class="entry"><h3>' + h(s.label) + "</h3><p>" + s.items.map(h).join(", ") + "</p></div>").join("") });
  const tabs = pages.map((pg, i) => '<button role="tab" id="t' + i + '" aria-controls="p' + i + '" aria-selected="' + (i === 0) + '" style="--c:' + p.tabs[i % p.tabs.length] + '">' + h(pg.name) + "</button>").join("");
  const panels = pages.map((pg, i) => '<section role="tabpanel" id="p' + i + '" aria-labelledby="t' + i + '" style="--c:' + p.tabs[i % p.tabs.length] + '"><h2>' + h(pg.name) + "</h2>" + pg.html + "</section>").join("");
  const css = `:root{--bg:${p.bg};--paper:${p.paper};--ink:${p.ink};--dim:${p.dim};--dot:${p.dot}}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.65 "Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Georgia,serif}
.book{max-width:900px;margin:32px auto;padding:0 16px;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start}
.paper{background:var(--paper);background-image:radial-gradient(var(--dot) 1.2px,transparent 1.3px);background-size:22px 22px;border-radius:4px 0 0 4px;box-shadow:0 20px 40px -24px rgba(0,0,0,.6);padding:34px clamp(18px,5vw,48px) 40px;min-height:560px;border-left:14px solid var(--ink)}
header{border-bottom:2px solid var(--ink);padding-bottom:16px;margin-bottom:22px}
h1{margin:0;font:700 clamp(32px,6vw,56px)/1.02 "Gill Sans","Gill Sans MT",Seravek,"Trebuchet MS",sans-serif}
header p{margin:8px 0 0;color:var(--dim);font-size:18px}
[role=tablist]{display:flex;flex-direction:column;gap:6px;padding-top:40px}
[role=tab]{font:600 15px/1.2 "Gill Sans","Gill Sans MT",Seravek,"Trebuchet MS",sans-serif;text-align:left;border:0;border-radius:0 8px 8px 0;background:var(--c);color:#fff;padding:12px 16px 12px 12px;min-height:44px;cursor:pointer;opacity:.78;max-width:170px}
[role=tab][aria-selected=true]{opacity:1;transform:translateX(6px)}
[role=tabpanel] h2{margin:0 0 14px;font:700 24px/1.2 "Gill Sans","Gill Sans MT",Seravek,"Trebuchet MS",sans-serif;color:var(--c)}
.lead{font-size:20px;margin:0 0 14px}
.contact{display:flex;flex-wrap:wrap;gap:6px 18px;margin:0}.contact a{color:var(--ink);text-decoration-color:var(--c, currentColor);text-underline-offset:3px}.contact span{color:var(--dim)}
.entry{padding:12px 0;border-top:1px dashed var(--dim)}.entry:first-of-type{border-top:0;padding-top:0}
.entry h3{margin:0;font-size:19px}.meta{margin:2px 0 6px;color:var(--dim);font-style:italic}.entry p{margin:0 0 6px}.entry ul{margin:0;padding-left:20px}.entry li{margin:3px 0}
.foot{max-width:900px;margin:0 auto 32px;padding:0 16px;color:var(--dim);font-size:13px}
@media(max-width:640px){.book{grid-template-columns:1fr}[role=tablist]{flex-direction:row;flex-wrap:wrap;padding:0;order:-1;margin-bottom:-2px}[role=tab]{border-radius:8px 8px 0 0;max-width:none}[role=tab][aria-selected=true]{transform:translateY(-3px)}.paper{border-left-width:8px;border-radius:0 0 4px 4px}}`;
  const body = '<div class="book"><div class="paper"><header><h1>' + h(d.name) + "</h1>" + (d.headline ? "<p>" + h(d.headline) + "</p>" : "") + "</header>" + panels + '</div><div role="tablist" aria-label="Notebook sections">' + tabs + "</div></div>";
  return page(d, css, body, NOTEBOOK_JS);
}

// ---------- 5. Years: scrub through time; big numerals, what was happening that year ----------
const YEARS_JS = `(function(){var r=document.getElementById('yr');if(!r)return;var big=document.getElementById('big'),es=[].slice.call(document.querySelectorAll('.ev'));document.body.classList.add('js');function go(){var y=+r.value;big.textContent=y;r.setAttribute('aria-valuetext',String(y));var n=0;es.forEach(function(e){var on=y>=+e.getAttribute('data-a')&&y<=+e.getAttribute('data-b');e.hidden=!on;if(on)n++;});document.getElementById('cnt').textContent=n?(n+(n===1?' thing':' things')+' going on in '+y):'Nothing listed for '+y;}r.addEventListener('input',go);go();})();`;
function years(d, p) {
  const dated = d.entries.filter(e => e.years);
  const lo = dated.length ? Math.min(...dated.map(e => e.years[0])) : new Date().getFullYear();
  const hi = dated.length ? Math.max(...dated.map(e => e.years[1])) : lo;
  const start = Math.min(hi, Math.max(lo, new Date().getFullYear())); // open on this year, not a future graduation year
  const ev = d.entries.map(e => '<article class="ev"' + (e.years ? ' data-a="' + e.years[0] + '" data-b="' + e.years[1] + '"' : ' data-a="0" data-b="9999"') + '><h3>' + h(e.title) + '</h3><p class="meta">' + [subLine(e), h(e.date)].filter(Boolean).join("; ") + "</p>" + bulletsHTML(e) + "</article>").join("");
  const css = `:root{--bg:${p.bg};--ink:${p.ink};--dim:${p.dim};--acc:${p.acc}}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.6 "Avenir Next","Avenir","Segoe UI",Roboto,sans-serif}
main{max-width:980px;margin:0 auto;padding:36px max(5vw,20px) 40px}
h1{margin:0;font:800 clamp(34px,6vw,60px)/1 "Avenir Next Condensed","Arial Narrow","Roboto Condensed",sans-serif;letter-spacing:-.01em}
.head{margin:8px 0 0;font-size:19px;max-width:34em}
.about{font-size:18px;max-width:38em;margin:18px 0 0}
.contact{display:flex;flex-wrap:wrap;gap:6px 18px;margin:12px 0 0}.contact a{color:var(--acc)}.contact span{color:var(--dim)}
.scrub{display:none;margin:34px 0 10px}.js .scrub{display:block}
#big{font:800 clamp(110px,26vw,260px)/.82 Impact,Haettenschweiler,"Arial Narrow Bold","Avenir Next Condensed",sans-serif;color:var(--acc);letter-spacing:-.03em;display:block}
.scrub label{display:block;color:var(--dim);font-size:15px;margin:10px 0 4px}
input[type=range]{width:100%;accent-color:var(--acc);height:36px}
.ends{display:flex;justify-content:space-between;color:var(--dim);font-size:14px}
#cnt{margin:6px 0 0;font-weight:600}
.evs{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,280px),1fr));gap:18px;margin-top:22px}
.ev{border-top:4px solid var(--acc);padding-top:10px}.ev h3{margin:0;font-size:20px}.meta{margin:2px 0 6px;color:var(--dim);font-size:15px}.ev p{margin:0 0 6px}.ev ul{margin:0;padding-left:18px}.ev li{margin:3px 0}
.skills{margin-top:36px}.skills h2{font-size:17px;margin:0 0 6px}.skills p{margin:0 0 6px}
.foot{max-width:980px;margin:0 auto 32px;padding:0 max(5vw,20px);color:var(--dim);font-size:13px}`;
  const body = "<main><h1>" + h(d.name) + "</h1>" + (d.headline ? '<p class="head">' + h(d.headline) + "</p>" : "") + (d.about ? '<p class="about">' + h(d.about) + "</p>" : "") + contactsHTML(d) +
    (dated.length && hi > lo ? '<div class="scrub"><span id="big" aria-hidden="true">' + start + '</span><label for="yr">Slide through the years</label><input type="range" id="yr" min="' + lo + '" max="' + hi + '" step="1" value="' + start + '"><div class="ends"><span>' + lo + "</span><span>" + hi + '</span></div><p id="cnt" aria-live="polite"></p></div>' : "") +
    '<div class="evs">' + ev + "</div>" +
    (d.skills.length ? '<section class="skills">' + d.skills.map(s => "<h2>" + h(s.label) + "</h2><p>" + s.items.map(h).join(", ") + "</p>").join("") + "</section>" : "") + "</main>";
  return page(d, css, body, dated.length && hi > lo ? YEARS_JS : "");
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
