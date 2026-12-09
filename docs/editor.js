// Edit a resume by hand: every field, bullet and skill, with move up/down, remove and add.
// Works on the resume JSON in place and calls onChange(resume, structural) after each edit.
const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const FIELDS = [["heading", "Name or organization"], ["subheading", "Role or degree"], ["date", "Dates"], ["location", "Location"]];
const KINDS = [["email", "Email"], ["phone", "Phone"], ["linkedin", "LinkedIn"], ["github", "GitHub"], ["website", "Website"], ["other", "Other"]];
const SECTION_KINDS = [["experience", "Experience (jobs, internships)"], ["projects", "Projects"], ["education", "Education"], ["other", "Activities, leadership or research"]];
// Links for contact lines, from what was typed.
export function contactUrl(kind, text) {
  const t = String(text || "").trim();
  if (!t) return "";
  if (kind === "email") return /@/.test(t) ? "mailto:" + t : "";
  if (kind === "phone" || kind === "other") return "";
  return /^https?:\/\//i.test(t) ? t : /\./.test(t) ? "https://" + t : "";
}
const blankEntry = kind => (kind === "projects" ? { heading: "", subheading: "", tools: "", date: "", bullets: [""] } : { heading: "", subheading: "", date: "", location: "", bullets: [""] });

export function mountEditor(box, resume, { lockHeadings = false, onChange = () => {} } = {}) {
  // The spoken name starts with the words on the button (so voice control works) and adds which item it acts on.
  const btn = (act, path, label, aria) => { const a = String(aria || "").replace(/\s+/g, " ").trim(); const name = !a || a.toLowerCase().startsWith(label.toLowerCase()) ? a || label : label + " (" + a + ")";
    return '<button type="button" class="ed-btn" data-act="' + act + '" data-path="' + path + '" aria-label="' + h(name) + '">' + label + "</button>"; };
  function render() {
    const r = resume;
    let o = '<div class="ed-contact"><label class="f">Name<input type="text" data-f="name" value="' + h(r.name) + '"' + (lockHeadings ? " readonly" : "") + "></label>";
    if (!lockHeadings) {
      o += '<div class="ed-contacts"><span class="ed-f">Contact lines</span>' + (r.contact || []).map((c, ci) =>
        '<div class="ed-crow"><select data-f="ckind" data-path="' + ci + '" aria-label="Kind of contact line ' + (ci + 1) + '">' + KINDS.map(([k, lab]) => '<option value="' + k + '"' + (c.kind === k ? " selected" : "") + ">" + lab + "</option>").join("") + "</select>" +
        '<input type="text" data-f="ctext" data-path="' + ci + '" value="' + h(c.text) + '" aria-label="Contact line ' + (ci + 1) + '" placeholder="' + h(({ email: "e.g. name@example.com", phone: "e.g. (555) 010-2030", linkedin: "e.g. linkedin.com/in/yourname", github: "e.g. github.com/yourname", website: "e.g. yourname.com" })[c.kind] || "") + '">' + btn("cDel", String(ci), "Remove", "Remove contact line " + (ci + 1)) + "</div>").join("") +
        btn("cAdd", "0", "Add a contact line", "Add a contact line") + "</div>";
    }
    o += "</div>";
    (r.sections || []).forEach((s, si) => {
      o += '<div class="ed-sec">' + (lockHeadings ? "<h4>" + h(s.title) + "</h4>" : '<div class="ed-sec-head"><label class="ed-f"><span>Section title</span><input type="text" data-f="stitle" data-path="' + si + '" value="' + h(s.title) + '"></label><div class="ed-ctl">' + btn("sUp", String(si), "Up", "Move " + s.title + " section up") + btn("sDown", String(si), "Down", "Move " + s.title + " section down") + btn("sDel", String(si), "Remove section", "Remove the " + s.title + " section") + "</div></div>");
      if (s.kind === "skills") {
        (s.rows || []).forEach((row, ri) => {
          o += '<div class="ed-row"><input type="text" data-f="label" data-path="' + si + "." + ri + '" value="' + h(row.label) + '" aria-label="Skill group name"><textarea rows="2" data-f="items" data-path="' + si + "." + ri + '" aria-label="Skills in ' + h(row.label) + ', separated by commas">' + h((row.items || []).join(", ")) + "</textarea>" +
            '<div class="ed-ctl">' + btn("rowUp", si + "." + ri, "Up", "Move " + row.label + " up") + btn("rowDown", si + "." + ri, "Down", "Move " + row.label + " down") + btn("rowDel", si + "." + ri, "Remove", "Remove " + row.label) + "</div></div>";
        });
        o += btn("rowAdd", String(si), "Add a skill group", "Add a skill group");
      } else {
        (s.entries || []).forEach((e, ei) => {
          const p = si + "." + ei;
          o += '<div class="ed-entry"><div class="ed-head">';
          if (lockHeadings) o += "<b>" + h(e.heading) + "</b>" + (e.subheading ? ", " + h(e.subheading) : "") + ' <span class="dim small">' + h(e.date) + "</span>";
          else o += FIELDS.concat(s.kind === "projects" ? [["tools", "Tools"]] : []).map(([k, lab]) => '<label class="ed-f"><span>' + lab + '</span><input type="text" data-f="' + k + '" data-path="' + p + '" value="' + h(e[k]) + '"></label>').join("");
          o += '</div><div class="ed-ctl">' + btn("entUp", p, "Move entry up", "Move " + e.heading + " up") + btn("entDown", p, "Move entry down", "Move " + e.heading + " down") + btn("entDel", p, "Remove entry", "Remove " + e.heading) + "</div>";
          (e.bullets || []).forEach((b, bi) => {
            const bp = p + "." + bi;
            o += '<div class="ed-bullet"><textarea rows="2" data-f="bullet" data-path="' + bp + '" aria-label="Bullet ' + (bi + 1) + " for " + h(e.heading) + '">' + h(b) + '</textarea><div class="ed-ctl">' + btn("bUp", bp, "Up", "Move bullet up") + btn("bDown", bp, "Down", "Move bullet down") + btn("bDel", bp, "Remove", "Remove bullet") + "</div></div>";
          });
          o += btn("bAdd", p, "Add a bullet", "Add a bullet to " + (e.heading || "this entry")) + "</div>";
        });
        if (!lockHeadings) o += btn("eAdd", String(si), "Add an entry", "Add an entry to " + s.title);
      }
      o += "</div>";
    });
    if (!lockHeadings) o += '<div class="ed-add"><label class="ed-f" for="edNewKind"><span>Add a section</span></label><div class="ed-ctl"><select id="edNewKind" aria-label="Kind of section to add">' + SECTION_KINDS.map(([k, lab]) => '<option value="' + k + '">' + lab + "</option>").join("") + '<option value="skills">Skills</option></select>' + btn("sAdd", "0", "Add section", "Add a section") + "</div></div>";
    box.innerHTML = o;
  }
  const at = path => path.split(".").map(Number);
  const move = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return false; [arr[i], arr[j]] = [arr[j], arr[i]]; return true; };
  box.oninput = e => {
    const t = e.target, f = t.dataset.f; if (!f) return;
    if (f === "name") { resume.name = t.value; return onChange(resume, false); }
    if (f === "ctext" || f === "ckind") { const c = resume.contact[+t.dataset.path]; if (f === "ctext") c.text = t.value; else c.kind = t.value; c.url = contactUrl(c.kind, c.text); return onChange(resume, false); }
    if (f === "stitle") { resume.sections[+t.dataset.path].title = t.value; return onChange(resume, false); }
    const [si, ei, bi] = at(t.dataset.path), s = resume.sections[si];
    if (f === "label") s.rows[ei].label = t.value;
    else if (f === "items") s.rows[ei].items = t.value.split(",").map(x => x.trim()).filter(Boolean);
    else if (f === "bullet") s.entries[ei].bullets[bi] = t.value;
    else s.entries[ei][f] = t.value;
    onChange(resume, false);
  };
  box.onchange = e => { if (e.target.dataset.f === "ckind") box.oninput(e); };
  box.onclick = e => {
    const b = e.target.closest(".ed-btn"); if (!b) return;
    const [si, ei, bi] = at(b.dataset.path), s = (resume.sections || [])[si];
    let changed = true;
    switch (b.dataset.act) {
      case "cAdd": (resume.contact = resume.contact || []).push({ kind: "email", text: "", url: "" }); break;
      case "cDel": resume.contact.splice(si, 1); break;
      case "sUp": changed = move(resume.sections, si, -1); break;
      case "sDown": changed = move(resume.sections, si, 1); break;
      case "sDel": if (b.dataset.sure) resume.sections.splice(si, 1); else { b.dataset.sure = "1"; b.textContent = "Press again to remove the section"; b.setAttribute("aria-label", b.textContent); changed = false; } break;
      case "sAdd": { const k = box.querySelector("#edNewKind").value, title = { experience: "Experience", projects: "Projects", education: "Education", other: "Activities", skills: "Skills" }[k];
        (resume.sections = resume.sections || []).push(k === "skills" ? { kind: "skills", title, rows: [{ label: "", items: [] }] } : { kind: k, title, entries: [blankEntry(k)] }); break; }
      case "eAdd": (s.entries = s.entries || []).push(blankEntry(s.kind)); break;
      case "rowUp": changed = move(s.rows, ei, -1); break;
      case "rowDown": changed = move(s.rows, ei, 1); break;
      case "rowDel": s.rows.splice(ei, 1); break;
      case "rowAdd": (s.rows = s.rows || []).push({ label: "Skills", items: [] }); break;
      case "entUp": changed = move(s.entries, ei, -1); break;
      case "entDown": changed = move(s.entries, ei, 1); break;
      case "entDel": if (b.dataset.sure) s.entries.splice(ei, 1); else { b.dataset.sure = "1"; b.textContent = "Press again to remove"; b.setAttribute("aria-label", b.textContent); changed = false; } break;
      case "bUp": changed = move(s.entries[ei].bullets, bi, -1); break;
      case "bDown": changed = move(s.entries[ei].bullets, bi, 1); break;
      case "bDel": s.entries[ei].bullets.splice(bi, 1); break;
      case "bAdd": (s.entries[ei].bullets = s.entries[ei].bullets || []).push(""); break;
    }
    if (!changed) return;
    // Drop empty bullets left behind, then redraw.
    render(); onChange(resume, true);
    if (b.dataset.act === "eAdd" || b.dataset.act === "sAdd") { const ins = box.querySelectorAll('input[data-f="heading"]'); if (ins.length) ins[ins.length - 1].focus(); }
    if (b.dataset.act === "cAdd") { const ins = box.querySelectorAll('input[data-f="ctext"]'); if (ins.length) ins[ins.length - 1].focus(); }
    if (b.dataset.act === "bAdd") { const tas = box.querySelectorAll('textarea[data-path^="' + si + "." + ei + '."]'); if (tas.length) tas[tas.length - 1].focus(); }
  };
  render();
}

// Remove bullets the user left empty before saving or compiling.
// Also drops blank contact lines, blank entries and empty skill groups (a resume started from scratch has some).
export function tidy(resume) {
  resume.contact = (resume.contact || []).filter(c => c && String(c.text || "").trim());
  for (const s of resume.sections || []) {
    for (const e of s.entries || []) e.bullets = (e.bullets || []).map(b => String(b).trim()).filter(Boolean);
    if (s.entries) s.entries = s.entries.filter(e => ["heading", "subheading", "date", "location", "tools"].some(k => String(e[k] || "").trim()) || e.bullets.length);
    if (s.rows) s.rows = s.rows.map(r => ({ ...r, items: (r.items || []).map(i => String(i).trim()).filter(Boolean) })).filter(r => r.items.length);
  }
  return resume;
}

// A resume to fill in from scratch: the usual student sections, in the usual order.
export function blankResume() {
  return { name: "", contact: [{ kind: "email", text: "", url: "" }, { kind: "phone", text: "", url: "" }, { kind: "linkedin", text: "", url: "" }],
    sections: [{ kind: "education", title: "Education", entries: [blankEntry("education")] }, { kind: "experience", title: "Experience", entries: [blankEntry("experience")] },
      { kind: "projects", title: "Projects", entries: [blankEntry("projects")] }, { kind: "skills", title: "Skills", rows: [{ label: "", items: [] }] }] };
}
