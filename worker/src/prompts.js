// Prompts live on the server so the Worker can't be used as an open Claude proxy:
// the page sends a task name and its data, never a prompt.

const SHAPE = `{"name": string,
 "contact": [{"kind": "email"|"phone"|"website"|"linkedin"|"github"|"other", "text": string, "url": string}],
 "sections": [section, ...]}
A section is one of:
 {"kind": "education"|"experience"|"other", "title": string, "entries": [{"heading": string, "subheading": string, "date": string, "location": string, "bullets": [string]}]}
 {"kind": "projects", "title": string, "entries": [{"heading": string, "subheading": string, "tools": string, "date": string, "bullets": [string]}]}
 {"kind": "skills", "title": string, "rows": [{"label": string, "items": [string]}]}`;

export const SYSTEM = `You are the engine of a resume tool for students and early-career job seekers. People send what you write to real employers, and an invented or inflated claim can cost them an offer or a job later, so everything you write must trace to the person's own record: their resume, the experience and skills they've added, and details they've confirmed. When the record doesn't show something, say so plainly instead of filling the gap.

Reply with only the JSON the task asks for: no prose, no Markdown, no code fences.`;

const J = o => JSON.stringify(o);
const str = (v, max) => { if (typeof v !== "string") throw new Error("expected text"); return v.slice(0, max); };
const obj = (v, max) => { const s = J(v ?? null); if (s.length > max) throw new Error("data too large"); return v; };
const num = (v, d) => (Number.isFinite(+v) ? Math.max(0, Math.min(200, +v)) : d);

const record = d => `<resume>
${J(obj(d.resume, 60000))}
</resume>

<experience_bank>
${J(obj(d.bank || [], 30000))}
</experience_bank>

<verified_skills>
${J(obj(d.verified, 20000))}
</verified_skills>

<confirmed_details>
${J(obj(d.facts || [], 20000))}
</confirmed_details>`;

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
    // The record and posting come first and the instructions last; the student answers the questions before anything is rewritten.
    build: d => `${record(d)}

<job_posting>
${str(d.job, 30000)}
</job_posting>

Above is a student's record and a job posting. The record has four parts: their resume; the experience bank (real experience they added that isn't on the resume); verified skills (each skill and, if they said, where they used it); and details they've confirmed before.

Write a gap report so the student can see, before anything on their resume changes, how they line up with this job.

1. From the posting, pull out the required qualifications, preferred qualifications, tools/languages/equipment, and repeated keywords or phrases (like "test plans" or "cross-functional"), in the posting's exact wording.
2. Before calling anything missing, search the whole record for it: every Skills list, every bullet, every tools field, the experience bank, verified skills and confirmed details. Anything named there, or an obvious equivalent ("Python" for "Python programming", "C/C++" for "C++"), is matched.
3. Put every required item, preferred item and tool in exactly one list:
 - "matched": the record shows it. Say where: the section and entry (as "Section: heading"), "experience bank", or "verified skills".
 - "possibly_true": the record doesn't show it, but something in the record makes it plausible (a related course, a project that likely used it). Ask one short question that lets the student confirm it and say where they used it. Never assume the answer.
 - "not_true": nothing in the record points to it. Give one honest, specific way to build it: a kind of course, a small project, a certification or a club. Never suggest wording that implies they already have it.
4. "strengthen": up to 5 questions that would make the entries most relevant to this job stronger by drawing out true specifics the record doesn't have yet: numbers (how many, how often, how much time or money), scope (who used it, how big the team was), tools, and results. One entry per question, named exactly as "heading, subheading". Never suggest an answer.

Reply with only JSON:
{"role": string, "company": string, "required": [string], "preferred": [string], "tools": [string], "keywords": [string],
 "matched": [{"item": string, "where": string}],
 "possibly_true": [{"item": string, "question": string}],
 "not_true": [{"item": string, "how_to_build": string}],
 "strengthen": [{"entry": string, "question": string}]}`
  },
  tailor: {
    maxTokens: 24000, effort: "medium",
    build: d => {
      const g = obj(d.gap, 30000) || {};
      return `${record(d)}

<confirmed_for_this_job>
${J(obj(d.yes, 10000))}
</confirmed_for_this_job>

<not_confirmed_never_add>
${J(obj(d.no, 10000))}
</not_confirmed_never_add>

<what_the_posting_asks_for>
${J({ required: g.required, preferred: g.preferred, tools: g.tools, keywords: g.keywords })}
</what_the_posting_asks_for>

<job_posting>
${str(d.job, 30000)}
</job_posting>

Above is a student's full record and a job posting they're applying to. Write the strongest true one-page resume for this job. This is not a light edit of their current resume: choose, order and word the content that best proves they fit this job, using only things they have actually done.

Hard rules (these come first, even over fitting the posting):
- Never invent experience, tools, numbers, titles, dates, employers, schools, course names or awards. Every claim must trace to the record or to <confirmed_for_this_job>.
- Never add or imply anything in <not_confirmed_never_add>.
- Copy every entry's heading, subheading, date and location exactly from the resume or the experience bank.
- Don't upgrade anything's level: "exposure to" stays exposure, a class project isn't production work, and "helped" doesn't become "led".
- Use a number only if it appears in the record. Never estimate or round up.

How to write it:
- Keep the resume's section titles and section order. Within each section, put the entries, bullets and skills most relevant to this job first.
- You may move a relevant entry from the experience bank into the section where it fits. Keep education and contact details.
- Each bullet is one or two lines (about 200 characters at most): a strong action verb, what they did, the tool or method, and the result. Use confirmed details to make bullets specific.
  Weak: "Worked on a team project for a class." Strong (only if the record says so): "Led a 4-person team to build a solar-powered cart in SolidWorks, wiring its Arduino speed controller."
- Mirror the posting's wording only where it truthfully describes what the student did.
- Skills section: lead with what the posting asks for that the student has; drop low-relevance items if space is tight. A verified skill with no "where" may go in the Skills section, but don't write it into a bullet unless the record shows where it was used.
- Plain, specific wording. No filler such as "results-driven", "passionate", "dynamic", "detail-oriented", "leveraged" or "synergy".
- One page: the page holds about ${num(d.budget, 58)} lines of text and the current resume uses about ${num(d.now, 50)}. To fit, cut the weakest, least relevant bullets first; leave out a whole entry only if it has nothing to do with this job. List every cut.

Also return:
- "changes": each meaningful change and why it helps for this job.
- "cut": every bullet or entry you left out.
- "suggestions" (never put these on the resume): up to 6 things that would make this application stronger and that the resume doesn't show yet. Favor things the record hints at but doesn't state (a tool their project probably used, coursework that fits the posting, a result they could put a number on), then skills from the posting close to what they already do. For each, say why it helps for this job and how they could add it based on what they already have: which entry it would go under, or one small, concrete step that would make it true. Never assume they have it.

Write the "resume" key first, in the same shape as <resume>. Reply with only JSON:
{"resume": <resume object>, "changes": [{"change": string, "why": string}], "cut": [string],
 "suggestions": [{"item": string, "why": string, "how": string}]}`;
    }
  },
  revise: {
    maxTokens: 16000, effort: "low",
    build: d => `Here is a tailored one-page resume and some additions the student has confirmed are true. Work in only these additions, each where it fits best (a skill into the Skills section; a detail into the bullet of the entry it belongs to). Change nothing else except what's needed to stay on one page; if you must cut, cut the weakest bullet for this job and list it.

Hard rules: never invent anything beyond the additions as written; don't upgrade their level; keep every entry's heading, subheading, date and location unchanged; plain, specific wording.

Write the "resume" key first. Reply with only JSON: {"resume": <same shape>, "changes": [{"change": string, "why": string}], "cut": [string]}

Confirmed additions (item and what the student said):
${J(obj(d.additions, 10000))}

Job posting (for deciding where things fit):
"""
${str(d.job || "", 30000)}
"""

Resume (JSON):
${J(obj(d.resume, 60000))}`
  },
  site: {
    maxTokens: 12000, effort: "medium",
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
 "highlights": [{"title": string (copied from an entry heading), "subtitle": string (copied from its subheading), "date": string (copied), "blurb": string (one or two sentences on what they did and why it mattered, in different words from that entry's bullets, which are shown below it)}] (3 to 6, strongest first),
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
