// Prompts live on the server so the Worker can't be used as an open Claude proxy:
// the page sends a task name and its data, never a prompt.

const SHAPE = `{"name": string,
 "contact": [{"kind": "email"|"phone"|"website"|"linkedin"|"github"|"other", "text": string, "url": string}],
 "sections": [section, ...]}
A section is one of:
 {"kind": "education"|"experience"|"other", "title": string, "entries": [{"heading": string, "subheading": string, "date": string, "location": string, "bullets": [string]}]}
 {"kind": "projects", "title": string, "entries": [{"heading": string, "subheading": string, "tools": string, "date": string, "bullets": [string]}]}
 {"kind": "skills", "title": string, "rows": [{"label": string, "items": [string]}]}`;

export const SYSTEM = "You are the engine of a resume tailoring tool. Reply with only the JSON the user asks for: no prose, no Markdown, no code fences. Never invent facts about the person.";

const J = o => JSON.stringify(o);
const str = (v, max) => { if (typeof v !== "string") throw new Error("expected text"); return v.slice(0, max); };
const obj = (v, max) => { const s = J(v ?? null); if (s.length > max) throw new Error("data too large"); return v; };
const num = (v, d) => (Number.isFinite(+v) ? Math.max(0, Math.min(200, +v)) : d);

// maxTokens is a cap on thinking plus the answer (Claude Sonnet 5.5 thinks before answering);
// you pay only for what's used. effort sets how much thinking each step gets.
export const TASKS = {
  extract: {
    maxTokens: 16000, effort: "low",
    build: d => `Convert this resume into JSON. Copy every fact exactly as written: names, titles, employers, schools, dates, locations, numbers, bullet wording and spelling. Do not fix, improve, reword, merge, split or drop anything, and add nothing that is not in the text. The text came from a PDF, so rejoin words broken across lines and ignore page numbers and symbols used as bullet markers.

Reply with only one JSON object of this shape:
${SHAPE}

Keep the resume's own section titles and order. Education: heading = school, subheading = degree line. Experience (jobs, positions): heading = organization, subheading = job title. Projects: heading = project name, subheading = role. Activities or other sections use "other". Use "" for anything missing. Text under an entry that isn't a bullet becomes a bullet. "url" is the full link when the contact text is a web address (with https://) or an email (mailto:), else "".

Resume text:
"""
${str(d.text, 40000)}
"""`
  },
  fix: {
    maxTokens: 16000, effort: "low",
    build: d => `Here is a resume as JSON and a correction from its owner. Apply only the correction and keep everything else exactly the same. Never add anything the owner didn't state. Reply with only the corrected JSON object, same shape.

Correction: ${str(d.note, 2000)}

JSON:
${J(obj(d.resume, 60000))}`
  },
  skills: {
    maxTokens: 6000, effort: "low",
    build: d => `List the tools, skills and keywords that internship and entry-level job postings for a student majoring in ${str(d.major || "their field", 200)} most often ask for. Use four groups: "Software", "Analysis methods", "Technical / hands-on", "Soft skills". Give 8 to 14 per group, most requested first, each a short name the way postings write it (e.g. "Python", "Oscilloscope", "Technical writing").
Reply with only JSON: {"groups": [{"name": string, "skills": [string]}]}`
  },
  gap: {
    maxTokens: 16000, effort: "medium",
    build: d => `You compare a student's full record with a job posting and report gaps. Be honest: never treat something as matched unless the record shows it.

The record is: their resume, experience they added that isn't on the resume (the experience bank), their verified skills, and details they've confirmed before.

1. From the posting, pull out the required qualifications, preferred qualifications, tools/languages/equipment, and repeated keywords, using the posting's exact wording.
2. Sort every required item, preferred item and tool into exactly one list:
 - "matched": shown in the record. Say where (section and entry, or "experience bank" or "verified skills").
 - "possibly_true": not in the record, but the record makes it plausible. Write one short question asking the student to confirm it and say where they used it.
 - "not_true": no evidence in the record. Give one honest, specific way to build it (a course type, a small project, a certification, a club). Never suggest wording that implies they have it.
3. "strengthen": up to 5 questions that would make the most relevant entries stronger for this job, by drawing out true specifics the record doesn't have yet: numbers (how many, how often, how much time or money), scope (who used it, team size), tools, and results. Ask about one entry per question, name the entry exactly as "heading, subheading", and never suggest an answer.

Reply with only JSON:
{"role": string, "company": string, "required": [string], "preferred": [string], "tools": [string], "keywords": [string],
 "matched": [{"item": string, "where": string}],
 "possibly_true": [{"item": string, "question": string}],
 "not_true": [{"item": string, "how_to_build": string}],
 "strengthen": [{"entry": string, "question": string}]}

Resume (JSON):
${J(obj(d.resume, 60000))}

Experience bank (JSON):
${J(obj(d.bank || [], 30000))}

Verified skills (skill and where used):
${J(obj(d.verified, 20000))}

Confirmed details:
${J(obj(d.facts || [], 20000))}

Job posting:
"""
${str(d.job, 30000)}
"""`
  },
  tailor: {
    maxTokens: 24000, effort: "medium",
    build: d => {
      const g = obj(d.gap, 30000) || {};
      return `Write the strongest true one-page resume for this student and this job posting. This is not a light edit of their current resume: choose, order and write the content that best proves they fit the job, using only things they have actually done. Return the same JSON shape as the resume.

What you may use (the student's record):
- Their current resume.
- The experience bank: real experience they added that isn't on the resume yet.
- Their verified skills (skill and where used).
- Confirmed details: specifics they confirmed, such as numbers, scope and results.
- Items they confirmed for this job.

Hard rules:
- Never invent experience, tools, numbers, titles, dates, employers, schools, course names or awards. Every claim must trace to the record.
- Every entry's heading, subheading, date and location must be copied exactly from the resume or the experience bank.
- You may add an entry from the experience bank to the section that fits it, and you may drop entries that are weaker for this job. Keep education and contact details.
- Never add or imply the "not confirmed" items.
- Don't upgrade the level of anything (a class project is not production work; "helped" doesn't become "led").
- Numbers only if they appear in the record. Never estimate or round up.
- Keep the resume's section titles and order. Within a section, put the most relevant entries, bullets and skills first.
- Each bullet is one or two lines (at most about 200 characters): strong action verb, what they did, the tool or method, and the result. Use confirmed details to make bullets specific. Mirror the posting's wording only where it truthfully describes what the student did.
- Skills section: lead with what the posting asks for that the student has. Drop low-relevance items if space is tight.
- Plain, specific wording. No filler such as "results-driven", "passionate", "dynamic", "leveraged".
- One page: the page holds about ${num(d.budget, 58)} lines of text and the current resume uses about ${num(d.now, 50)}. Cut the weakest, least relevant bullets to fit and list each cut.

Write the "resume" key first. Reply with only JSON:
{"resume": <resume object, same shape as below>, "changes": [{"change": string, "why": string}], "cut": [string]}

Resume (JSON):
${J(obj(d.resume, 60000))}

Experience bank (JSON):
${J(obj(d.bank || [], 30000))}

Verified skills (skill and where used):
${J(obj(d.verified, 20000))}

Confirmed details:
${J(obj(d.facts || [], 20000))}

Confirmed for this job (item and where used):
${J(obj(d.yes, 10000))}

Not confirmed, never add:
${J(obj(d.no, 10000))}

What the posting asks for:
${J({ required: g.required, preferred: g.preferred, tools: g.tools, keywords: g.keywords })}

Job posting:
"""
${str(d.job, 30000)}
"""`;
    }
  },
  site: {
    maxTokens: 8000, effort: "medium",
    build: d => `Write the text for a one-page personal website for this student, using only their record below, and pick the design theme that fits them best.

Writing rules:
- Never invent anything. Every sentence must trace to the record; use numbers only if they appear in it.
- Plain, specific words in first person, the way the student would say it to a recruiter. Name real things they did instead of describing themselves.
- No filler or slogans ("passionate", "driven", "results-oriented", "dynamic", "innovative", "lifelong learner"), no exclamation marks, no emoji.
- Sentence case. Don't put single words in bold or quotes for emphasis.
${d.focus ? "- They want the site to support: " + str(d.focus, 200) + ". Lead with what's most relevant to that.\n" : ""}
Themes (pick the one whose idea suits the student's field and record, not a default):
- "transit": their path as a transit line; works for anyone with several roles over time.
- "blueprint": a technical drawing sheet; suits engineering, architecture, physical science, hardware.
- "cards": a library card-catalog drawer; suits humanities, education, writing, research, library and museum work.
- "notebook": a field notebook with tabs; suits biology, environmental science, health, field and lab work.
- "years": big year numerals and a time slider; suits business, economics, communications, or a record that spans several years.

Reply with only JSON:
{"theme": "transit"|"blueprint"|"cards"|"notebook"|"years",
 "palette": string (for transit: "red"|"blue"|"green"; blueprint: "blue"|"white"|"graphite"; cards: "oak"|"slate"|"sage"; notebook: "moss"|"sea"|"plum"; years: "teal"|"yellow"|"violet"),
 "why": string (one sentence: why this theme fits them),
 "headline": string (one line, under 80 characters, what they study or do),
 "about": string (2 or 3 sentences),
 "highlights": [{"title": string (copied from an entry heading), "subtitle": string (copied from its subheading), "date": string (copied), "blurb": string (one or two sentences)}] (3 to 6, strongest first),
 "skills": [{"label": string, "items": [string]}] (only skills in the record)}

Resume (JSON):
${J(obj(d.resume, 60000))}

Experience bank (JSON):
${J(obj(d.bank || [], 30000))}

Verified skills:
${J(obj(d.verified, 20000))}

Confirmed details:
${J(obj(d.facts || [], 20000))}`
  },
  trim: {
    maxTokens: 16000, effort: "low",
    build: d => `This resume runs past one page (about ${num(d.over, 5)} lines too long${d.pages > 1 ? ", it compiled to " + num(d.pages, 2) + " pages" : ""}). Cut the weakest, least relevant bullets (or shorten long ones) until it fits. Do not add or reword anything else, and keep every entry's heading, subheading, date and location unchanged.
Write the "resume" key first. Reply with only JSON: {"resume": <same shape>, "cut": [string]}

${J(obj(d.resume, 60000))}`
  }
};
