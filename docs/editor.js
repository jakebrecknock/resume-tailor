// Edit a resume by hand: every field, bullet and skill, with move up/down, remove and add.
// Works on the resume JSON in place and calls onChange(resume, structural) after each edit.
const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const FIELDS = [["heading", "Name or organization"], ["subheading", "Role or degree"], ["date", "Dates"], ["location", "Location"]];

export function mountEditor(box, resume, { lockHeadings = false, onChange = () => {} } = {}) {
  const btn = (act, path, label, aria) => '<button type="button" class="ed-btn" data-act="' + act + '" data-path="' + path + '" aria-label="' + h(aria) + '">' + label + "</button>";
  function render() {
    const r = resume;
    let o = '<div class="ed-contact"><label class="f">Name<input type="text" data-f="name" value="' + h(r.name) + '"' + (lockHeadings ? " readonly" : "") + "></label></div>";
    (r.sections || []).forEach((s, si) => {
      o += '<div class="ed-sec"><h4>' + h(s.title) + "</h4>";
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
          o += btn("bAdd", p, "Add a bullet", "Add a bullet to " + e.heading) + "</div>";
        });
      }
      o += "</div>";
    });
    box.innerHTML = o;
  }
  const at = path => path.split(".").map(Number);
  const move = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return false; [arr[i], arr[j]] = [arr[j], arr[i]]; return true; };
  box.oninput = e => {
    const t = e.target, f = t.dataset.f; if (!f) return;
    if (f === "name") { resume.name = t.value; return onChange(resume, false); }
    const [si, ei, bi] = at(t.dataset.path), s = resume.sections[si];
    if (f === "label") s.rows[ei].label = t.value;
    else if (f === "items") s.rows[ei].items = t.value.split(",").map(x => x.trim()).filter(Boolean);
    else if (f === "bullet") s.entries[ei].bullets[bi] = t.value;
    else s.entries[ei][f] = t.value;
    onChange(resume, false);
  };
  box.onclick = e => {
    const b = e.target.closest(".ed-btn"); if (!b) return;
    const [si, ei, bi] = at(b.dataset.path), s = resume.sections[si];
    let changed = true;
    switch (b.dataset.act) {
      case "rowUp": changed = move(s.rows, ei, -1); break;
      case "rowDown": changed = move(s.rows, ei, 1); break;
      case "rowDel": s.rows.splice(ei, 1); break;
      case "rowAdd": (s.rows = s.rows || []).push({ label: "Skills", items: [] }); break;
      case "entUp": changed = move(s.entries, ei, -1); break;
      case "entDown": changed = move(s.entries, ei, 1); break;
      case "entDel": if (b.dataset.sure) s.entries.splice(ei, 1); else { b.dataset.sure = "1"; b.textContent = "Press again to remove"; changed = false; } break;
      case "bUp": changed = move(s.entries[ei].bullets, bi, -1); break;
      case "bDown": changed = move(s.entries[ei].bullets, bi, 1); break;
      case "bDel": s.entries[ei].bullets.splice(bi, 1); break;
      case "bAdd": (s.entries[ei].bullets = s.entries[ei].bullets || []).push(""); break;
    }
    if (!changed) return;
    // Drop empty bullets left behind, then redraw.
    render(); onChange(resume, true);
    if (b.dataset.act === "bAdd") { const tas = box.querySelectorAll('textarea[data-path^="' + si + "." + ei + '."]'); if (tas.length) tas[tas.length - 1].focus(); }
  };
  render();
}

// Remove bullets the user left empty before saving or compiling.
export function tidy(resume) {
  for (const s of resume.sections || []) for (const e of s.entries || []) e.bullets = (e.bullets || []).map(b => String(b).trim()).filter(Boolean);
  return resume;
}
