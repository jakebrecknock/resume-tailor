// Word (.docx) versions of the resume and the cover letter, built in the browser from the same JSON.
// The layout follows Jake's template: centered name, ruled section headings, dates on the right,
// real bulleted lists, one font. Plain text and real headings, so applicant tracking systems read it.
import { zipFiles } from "./zip.js";

const x = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const FONT = { jake: "Times New Roman", charter: "Georgia", sans: "Arial", banking: "Times New Roman" };
const RIGHT = 10800; // the text width in twips: 8.5in page, 0.5in margins

const run = (t, o = {}) => "<w:r><w:rPr>" + (o.b ? "<w:b/>" : "") + (o.i ? "<w:i/>" : "") + (o.caps ? "<w:smallCaps/>" : "") + (o.sz ? '<w:sz w:val="' + o.sz + '"/><w:szCs w:val="' + o.sz + '"/>' : "") + '</w:rPr><w:t xml:space="preserve">' + x(t) + "</w:t></w:r>";
const tab = "<w:r><w:tab/></w:r>";
const para = (runs, o = {}) => "<w:p><w:pPr>" + (o.style ? '<w:pStyle w:val="' + o.style + '"/>' : "") + (o.num ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : "") +
  (o.tabs ? '<w:tabs><w:tab w:val="right" w:pos="' + RIGHT + '"/></w:tabs>' : "") + (o.rule ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="000000"/></w:pBdr>' : "") +
  '<w:spacing w:before="' + (o.before || 0) + '" w:after="' + (o.after || 0) + '"/>' + (o.center ? '<w:jc w:val="center"/>' : "") + "</w:pPr>" + runs + "</w:p>";

function heading(r) {
  const contact = (r.contact || []).filter(c => c && String(c.text || "").trim()).map(c => c.text).join("  |  ");
  return para(run(r.name, { b: true, caps: true, sz: 48 }), { center: true }) + (contact ? para(run(contact, { sz: 19 }), { center: true, after: 120 }) : "");
}
function body(r) {
  let o = heading(r);
  for (const s of r.sections || []) {
    o += para(run(s.title, { caps: true, sz: 24 }), { rule: true, before: 140, after: 60 });
    if (s.kind === "skills") {
      for (const row of (s.rows || []).filter(w => w && (w.items || []).length)) o += para((String(row.label || "").trim() ? run(row.label + ": ", { b: true, sz: 20 }) : "") + run(row.items.join(", "), { sz: 20 }), { after: 20 });
      continue;
    }
    for (const e of (s.entries || []).filter(e => e && (e.heading || e.subheading))) {
      if (s.kind === "projects") o += para(run(e.heading, { b: true, sz: 21 }) + (e.subheading ? run(" | " + e.subheading, { i: true, sz: 21 }) : "") + (e.tools ? run(" | " + e.tools, { i: true, sz: 21 }) : "") + tab + run(e.date, { sz: 21 }), { tabs: true, before: 60 });
      else {
        o += para(run(e.heading, { b: true, sz: 21 }) + tab + run(e.date, { sz: 21 }), { tabs: true, before: 60 });
        if (e.subheading || e.location) o += para(run(e.subheading, { i: true, sz: 20 }) + tab + run(e.location, { i: true, sz: 20 }), { tabs: true });
      }
      for (const b of (e.bullets || []).map(b => String(b).trim()).filter(Boolean)) o += para(run(b, { sz: 20 }), { num: true });
    }
  }
  return o;
}

const STYLES = font => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="' + x(font) + '" w:hAnsi="' + x(font) + '" w:cs="' + x(font) + '"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>';
const NUMBERING = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="540" w:hanging="220"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';
function pack(inner, { font = "Times New Roman", margin = 720, title = "" } = {}) {
  const doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + inner +
    '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="' + margin + '" w:right="' + margin + '" w:bottom="' + margin + '" w:left="' + margin + '" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>';
  const files = [
    { name: "[Content_Types].xml", text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>' },
    { name: "_rels/.rels", text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
    { name: "docProps/core.xml", text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + x(title) + "</dc:title></cp:coreProperties>" },
    { name: "word/_rels/document.xml.rels", text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>' },
    { name: "word/document.xml", text: doc },
    { name: "word/styles.xml", text: STYLES(font) },
    { name: "word/numbering.xml", text: NUMBERING }
  ];
  return zipFiles(files, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
}

export function resumeDocx(r, { template = "jake" } = {}) { return pack(body(r), { font: FONT[template] || FONT.jake, title: (r.name || "Resume") + " resume" }); }
export function letterDocx(letter, r, { template = "jake", date = "" } = {}) {
  let o = heading(r) + para("", { after: 120 });
  if (date) o += para(run(date), { after: 200 });
  o += para(run(letter.greeting || "Dear Hiring Manager,"), { after: 200 });
  for (const p of letter.paragraphs || []) if (String(p).trim()) o += para(run(p), { after: 200 });
  o += para(run(letter.closing || "Sincerely,"), { after: 480 }) + para(run(r.name));
  return pack(o, { font: FONT[template] || FONT.jake, margin: 1440, title: (r.name || "") + " cover letter" });
}
// The text Word would show, for tests and for copying.
export const _test = { body };
