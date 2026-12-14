// Builds Jake's Resume LaTeX from resume JSON. Shared by the page and the Worker, no DOM.
const PRE = String.raw`%-------------------------
% Resume in Latex
% Author : Jake Gutierrez
% Based off of: https://github.com/sb2nov/resume
% License : MIT
%------------------------

\documentclass[letterpaper,11pt]{article}

\usepackage{latexsym}
\usepackage[empty]{fullpage}
\usepackage{titlesec}
\usepackage{marvosym}
\usepackage[usenames,dvipsnames]{color}
\usepackage{verbatim}
\usepackage{enumitem}
\usepackage[hidelinks]{hyperref}
\usepackage{fancyhdr}
\usepackage[english]{babel}
\usepackage{tabularx}
\input{glyphtounicode}

\pagestyle{fancy}
\fancyhf{} % clear all header and footer fields
\fancyfoot{}
\renewcommand{\headrulewidth}{0pt}
\renewcommand{\footrulewidth}{0pt}

% Adjust margins
\addtolength{\oddsidemargin}{-0.5in}
\addtolength{\evensidemargin}{-0.5in}
\addtolength{\textwidth}{1in}
\addtolength{\topmargin}{-.5in}
\addtolength{\textheight}{1.0in}

\urlstyle{same}

\raggedbottom
\raggedright
\setlength{\tabcolsep}{0in}

% Sections formatting
\titleformat{\section}{
  \vspace{-4pt}\scshape\raggedright\large
}{}{0em}{}[\color{black}\titlerule \vspace{-5pt}]

% Ensure that generate pdf is machine readable/ATS parsable
\pdfgentounicode=1

%-------------------------
% Custom commands
\newcommand{\resumeItem}[1]{
  \item\small{
    {#1 \vspace{-2pt}}
  }
}

\newcommand{\resumeSubheading}[4]{
  \vspace{-2pt}\item
    \begin{tabular*}{0.97\textwidth}[t]{l@{\extracolsep{\fill}}r}
      \textbf{#1} & #2 \\
      \textit{\small#3} & \textit{\small #4} \\
    \end{tabular*}\vspace{-7pt}
}

\newcommand{\resumeSubSubheading}[2]{
    \item
    \begin{tabular*}{0.97\textwidth}{l@{\extracolsep{\fill}}r}
      \textit{\small#1} & \textit{\small #2} \\
    \end{tabular*}\vspace{-7pt}
}

\newcommand{\resumeProjectHeading}[2]{
    \item
    \begin{tabular*}{0.97\textwidth}{l@{\extracolsep{\fill}}r}
      \small#1 & #2 \\
    \end{tabular*}\vspace{-7pt}
}

\newcommand{\resumeSubItem}[1]{\resumeItem{#1}\vspace{-4pt}}

\renewcommand\labelitemii{$\vcenter{\hbox{\tiny$\bullet$}}$}

\newcommand{\resumeSubHeadingListStart}{\begin{itemize}[leftmargin=0.15in, label={}]}
\newcommand{\resumeSubHeadingListEnd}{\end{itemize}}
\newcommand{\resumeItemListStart}{\begin{itemize}}
\newcommand{\resumeItemListEnd}{\end{itemize}\vspace{-5pt}}

%-------------------------------------------
%%%%%%  RESUME STARTS HERE  %%%%%%%%%%%%%%%%%%%%%%%%%%%%
`;
const TEXMAP = {"\\":"\\textbackslash{}","{":"\\{","}":"\\}","$":"\\$","&":"\\&","#":"\\#","_":"\\_","%":"\\%","~":"\\textasciitilde{}","^":"\\textasciicircum{}","<":"\\textless{}",">":"\\textgreater{}","|":"\\textbar{}",
  "–":"--","—":"---","‘":"`","’":"'","“":"``","”":"''","…":"...","•":"-"," ":" ","−":"-","·":"-","→":"to"};
const esc = s => Array.from(String(s ?? "").normalize("NFC")).map(c => TEXMAP[c] ?? (c.codePointAt(0) > 0x17f || c.codePointAt(0) < 32 ? (c === "\n" || c === "\t" ? " " : "") : c)).join("").replace(/\s+/g, " ").trim();
const hrefOf = c => {
  let u = String(c.url || "").trim();
  if (!u) return "";
  if (c.kind === "email" && !/^mailto:/i.test(u)) u = "mailto:" + u.replace(/^mailto:/i, "");
  if (!/^(https?:\/\/|mailto:)/i.test(u)) u = "https://" + u.replace(/^\/+/, "");
  // Keep the characters real addresses use (percent-encoded names, ~home pages, #anchors, query strings);
  // %, # and & are escaped for LaTeX, everything else that could break out of \href is dropped.
  return u.replace(/[^A-Za-z0-9:\/._\-@+?=~%#&]/g, "").replace(/[%#&]/g, "\\$&");
};
// Templates the person can pick at the end. Jake's is the default. "sans" and "charter" are Jake's
// layout with another typeface; "banking" is moderncv's banking style (Xavier Danaux, LaTeX Project
// Public License). All are one column, with real text the way applicant tracking systems read it.
const TEMPLATES = [
  { id: "jake", name: "Jake's Resume", note: "Serif. The default" },
  { id: "sans", name: "Clean Sans", note: "Helvetica" },
  { id: "charter", name: "Charter", note: "A sturdier serif" },
  { id: "banking", name: "ModernCV", note: "Roomier, bold headings" }
];
const FONTS = {
  sans: String.raw`\usepackage[T1]{fontenc}
\usepackage[scaled]{helvet}
\renewcommand\familydefault{\sfdefault}
`,
  charter: String.raw`\usepackage[T1]{fontenc}
\usepackage{charter}
`
};
// The heading block (name and contact lines) shared by Jake-style resumes and cover letters.
function headingTex(r) {
  const L = ["\\begin{center}", "    \\textbf{\\Huge \\scshape " + esc(r.name) + "} \\\\ \\vspace{1pt}"];
  const parts = (r.contact || []).filter(c => c && c.text).map(c => ({ len: String(c.text).length + 3, tex: hrefOf(c) ? "\\href{" + hrefOf(c) + "}{\\underline{" + esc(c.text) + "}}" : esc(c.text) }));
  const lines = []; let cur = [], n = 0;
  for (const p of parts) { if (cur.length && n + p.len > 92) { lines.push(cur); cur = []; n = 0; } cur.push(p.tex); n += p.len; }
  if (cur.length) lines.push(cur);
  if (lines.length) L.push("    \\small " + lines.map(l => l.join(" $|$ ")).join(" \\\\\n    "));
  L.push("\\end{center}", "");
  return L;
}
const withFont = (pre, id) => (FONTS[id] ? pre.replace("\\input{glyphtounicode}", FONTS[id] + "\\input{glyphtounicode}") : pre);
// Fitting to one page: the server tries level 0, then 1, 2, 3 until the PDF is one page.
// 1: a little more room top and bottom. 2: also slightly tighter lines and section spacing. 3: also 10pt type.
// No level drops content or changes the layout's look.
export const FIT_LEVELS = 3;
const FIT = [
  "",
  "\\addtolength{\\topmargin}{-0.15in}\\addtolength{\\textheight}{0.3in}\n",
  "\\addtolength{\\topmargin}{-0.15in}\\addtolength{\\textheight}{0.3in}\n\\linespread{0.96}\\selectfont\n\\titlespacing*{\\section}{0pt}{6pt}{4pt}\n",
  "\\addtolength{\\topmargin}{-0.2in}\\addtolength{\\textheight}{0.4in}\n\\linespread{0.95}\\selectfont\n\\titlespacing*{\\section}{0pt}{5pt}{3pt}\n"
];
const fitLevel = f => Math.max(0, Math.min(FIT_LEVELS, parseInt(f, 10) || 0));
// pdflatex packs page objects into compressed streams by default; plain objects let the server count pages.
const PLAIN_PAGES = "\\pdfobjcompresslevel=0\n";
function fitPre(pre, fit) {
  const f = fitLevel(fit);
  let out = pre.replace("\\pdfgentounicode=1", "\\pdfgentounicode=1\n" + PLAIN_PAGES + FIT[f]);
  if (f === 3) out = out.replace("\\documentclass[letterpaper,11pt]{article}", "\\documentclass[letterpaper,10pt]{article}");
  return out;
}
function buildTex(r, { template = "jake", fit = 0 } = {}) {
  if (template === "banking") return buildModernCv(r, fit);
  const L = [fitPre(withFont(PRE, template), fit), "\\begin{document}", "", "%----------HEADING----------"];
  L.push(...headingTex(r));
  for (const s of r.sections || []) {
    L.push("%-----------" + esc(s.title).toUpperCase() + "-----------", "\\section{" + esc(s.title) + "}");
    if (s.kind === "skills") {
      const rows = (s.rows || []).filter(x => x && (x.items || []).length);
      L.push(" \\begin{itemize}[leftmargin=0.15in, label={}]", "    \\small{\\item{");
      L.push(rows.map(x => String(x.label || "").trim() ? "     \\textbf{" + esc(x.label) + "}{: " + esc((x.items || []).join(", ")) + "}" : "     " + esc((x.items || []).join(", "))).join(" \\\\\n"));
      L.push("    }}", " \\end{itemize}", "");
      continue;
    }
    const ents = (s.entries || []).filter(e => e && (e.heading || e.subheading));
    if (!ents.length) { L.push(""); continue; }
    L.push("  \\resumeSubHeadingListStart");
    for (const e of ents) {
      if (s.kind === "projects") {
        let hd = "\\textbf{" + esc(e.heading) + "}";
        if (e.subheading) hd += " $|$ \\emph{" + esc(e.subheading) + "}";
        if (e.tools) hd += " $|$ \\emph{" + esc(e.tools) + "}";
        L.push("    \\resumeProjectHeading", "      {" + hd + "}{" + esc(e.date) + "}");
      } else {
        L.push("    \\resumeSubheading", "      {" + esc(e.heading) + "}{" + esc(e.date) + "}", "      {" + esc(e.subheading) + "}{" + esc(e.location) + "}");
      }
      const b = (e.bullets || []).map(esc).filter(Boolean);
      if (b.length) { L.push("      \\resumeItemListStart"); for (const x of b) L.push("        \\resumeItem{" + x + "}"); L.push("      \\resumeItemListEnd"); }
    }
    L.push("  \\resumeSubHeadingListEnd", "");
  }
  L.push("\\end{document}", "");
  return L.join("\n");
}
// moderncv, banking style: same content, its own commands.
function buildModernCv(r, fit = 0) {
  const f = fitLevel(fit);
  const words = String(r.name || "").trim().split(/\s+/), last = words.length > 1 ? words.pop() : "", first = words.join(" ");
  const contact = (r.contact || []).filter(c => c && c.text).map(c => hrefOf(c) ? "\\href{" + hrefOf(c) + "}{" + esc(c.text) + "}" : esc(c.text));
  const L = [String.raw`%% ModernCV (banking style) by Xavier Danaux, LaTeX Project Public License 1.3c.
\documentclass[${f === 3 ? "10pt" : "11pt"},letterpaper]{moderncv}
\moderncvstyle{banking}
\moderncvcolor{black}
\usepackage[scale=${f ? "0.92" : "0.88"},top=${f ? "0.4in" : "0.5in"},bottom=${f ? "0.4in" : "0.5in"}]{geometry}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\input{glyphtounicode}
\pdfgentounicode=1
\pdfobjcompresslevel=0
${f >= 2 ? "\\linespread{0.95}\\selectfont" : "%"}
\setlength{\hintscolumnwidth}{0pt}`,
    "\\name{" + esc(first) + "}{" + esc(last) + "}", contact.length ? "\\extrainfo{" + contact.join(" $\\cdot$ ") + "}" : "", "\\begin{document}", "\\makecvtitle", ""];
  for (const s of r.sections || []) {
    L.push("\\section{" + esc(s.title) + "}");
    if (s.kind === "skills") {
      for (const x of (s.rows || []).filter(x => x && (x.items || []).length)) L.push("\\cvitem{" + esc(x.label || "") + "}{" + esc(x.items.join(", ")) + "}");
      L.push(""); continue;
    }
    for (const e of (s.entries || []).filter(e => e && (e.heading || e.subheading))) {
      const b = (e.bullets || []).map(esc).filter(Boolean);
      const desc = b.length ? "\\begin{itemize}" + b.map(x => "\\item " + x).join(" ") + "\\end{itemize}" : "";
      // Banking prints the third argument in bold on the first line and the second in italics below it.
      const sub = s.kind === "projects" ? [e.subheading, e.tools].filter(Boolean).join(", ") : e.subheading;
      L.push("\\cventry{" + esc(e.date) + "}{" + esc(sub) + "}{" + esc(e.heading) + "}{" + esc(e.location || "") + "}{}{" + desc + "}");
    }
    L.push("");
  }
  L.push("\\end{document}", "");
  return L.join("\n");
}

// A one-page cover letter with the same heading as the resume and the same typeface as the chosen template.
function buildLetterTex(letter, r, { template = "jake", date = "", fit = 0 } = {}) {
  const f = fitLevel(fit);
  const pre = withFont(String.raw`\documentclass[letterpaper,${f === 3 ? "10pt" : "11pt"}]{article}
\usepackage[margin=${f ? "0.85in" : "1in"},top=${f ? "0.6in" : "0.7in"}]{geometry}
\usepackage[hidelinks]{hyperref}
\usepackage[english]{babel}
\input{glyphtounicode}
\pdfgentounicode=1
\pdfobjcompresslevel=0
\pagestyle{empty}
\setlength{\parindent}{0pt}
\setlength{\parskip}{${f >= 2 ? "7pt" : "10pt"}}
\urlstyle{same}
`, template === "banking" ? "sans" : template);
  const L = [pre, "\\begin{document}", ...headingTex(r), "\\vspace{6pt}"];
  if (date) L.push(esc(date), "");
  L.push(esc(letter.greeting || "Dear Hiring Manager,"), "");
  for (const p of letter.paragraphs || []) if (String(p).trim()) L.push(esc(p), "");
  L.push(esc(letter.closing || "Sincerely,") + "\\\\[18pt]", esc(r.name), "", "\\end{document}", "");
  return L.join("\n");
}

// Rough height of the page in body lines; BUDGET is what Jake's template fits on one letter page.
const BUDGET = 58;
function estLines(r) {
  const plain = s => esc(s).replace(/\\[a-z]+\{\}|\\/gi, "");
  const contactLen = (r.contact || []).reduce((a, c) => a + String(c.text || "").length + 3, 0);
  let n = 3.2 + (contactLen > 92 ? 1 : 0);
  for (const s of r.sections || []) {
    n += 1.7;
    if (s.kind === "skills") { for (const x of s.rows || []) n += Math.ceil((plain(x.label).length + plain((x.items || []).join(", ")).length + 2) / 108); continue; }
    for (const e of s.entries || []) {
      n += s.kind === "projects" ? 1.1 : 2;
      for (const b of e.bullets || []) n += Math.ceil((plain(b).length + 2) / 104) * 0.95;
      n += 0.25;
    }
  }
  return Math.round(n * 10) / 10;
}

// Pages in a PDF that pdflatex wrote with plain page objects (see PLAIN_PAGES).
export function countPages(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < u.length; i += 65536) s += String.fromCharCode.apply(null, u.subarray(i, i + 65536));
  return (s.match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length;
}
export { PRE, esc, hrefOf, buildTex, buildLetterTex, estLines, BUDGET, TEMPLATES };
