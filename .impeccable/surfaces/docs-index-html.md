---
version: 1
slug: "docs-index-html"
primary_target: "docs/index.html"
related_targets: ["docs/admin.html","docs/privacy.html","docs/terms.html"]
---

# Resume Tailor: whole site (tool, admin, legal pages)

Scope: docs/index.html (Home + steps 1-4, dialogs), docs/admin.html, docs/privacy.html, docs/terms.html.
Mode: Operate (legal pages: Read).
Audience: college students and early-career people, any major, on a laptop late in the day before a deadline; returning users manage many applications.
Job: get an honest gap report and the strongest true one-page resume per job; track applications.
Constraints: static HTML/CSS/vanilla JS, strict CSP, self-hosted fonts, keep every id and behavior app.js and tests use; WCAG 2.1 AA light and dark; flags, cuts and "not true" are never buried; professional and sharp, never the generic AI-app look (user rejected two earlier looks as "AI generated").

## Direction contract

THESIS: The resume is a printed plate and the app is the quiet sheet it is mounted on: one grotesque, black ink, hairlines, nothing else competing. Refuses the AI resume app (gradients, sparkles, soft rounded cards, cream-and-serif) and the retired lab notebook (grid paper, margin rule, costume green).

OWN-WORLD: Near-white uncoated sheet #F5F4F6 (cooler panel layer #EEF0EE), ink #16181A, hairlines #C9C7C4 at 1px, one periwinkle seal #DCDDF3 / ink #3B3F8F used only for "on your record" verification and the current selection. Truth states stay semantic: matched (ink, solid), check (amber tint), not true (red, struck). Hanken Grotesk for everything at 400/600; Atkinson Hyperlegible Mono only for data (dates, counts, step numbers, page-fill). Zero radius, 1px rules, filled-ink primary buttons, outlined secondary, no shadows except the resume plate. Dark: ink sheet #121315, paper text #ECEBEE, same seal.

STORY: The visitor sees a plain top bar (wordmark, Home, steps 1-4, account), reads what the tool does in one sentence, drops a PDF, checks the preview, adds what's true, pastes a posting, answers yes/no questions, tailors, downloads one page. Returning visitors land on Home: a table of applications with status, date and next action, filterable, and one obvious "New application" button.

FIRST VIEWPORT: 56px top bar with hairline bottom; left column 7/12 the step's work (h1 at 40px, one-line hint, controls, one filled-ink primary action); right column 5/12 the resume plate at fixed scale with registration crosshairs at its four corners and a single mono fit line ("Fits one page" / "Over by 3 lines") only when it matters. Signature move: registration crosshairs framing the resume plate, and a periwinkle seal stamped on items backed by your record.

FORM: Design annual plate section, challenger catalogId design-annual-s-plate-section (chosen by the user over the assigned campus-signage direction and the canon), seed:9f68d97dd37e2ac9.

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
