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
Constraints: static HTML/CSS/vanilla JS, strict CSP, self-hosted fonts, keep every id and behavior app.js and tests use; WCAG 2.1 AA light and dark; flags, cuts and "not true" are never buried; not a generic AI-app look; professional, not a toy.

## Direction contract

THESIS: A research lab notebook for your career: every claim on the resume is signed off by where it happened. Refuses the generic AI resume app (gradient, sparkle, soft cards) and the retired paper-and-red-pen draft.

OWN-WORLD: Dark notebook-cover green shell (#24392e) over a pale grey-green desk; work happens on a near-white page with a faint blue grid and a red margin rule; ink is blue-black. Truth states: witnessed (green, solid signature line), needs a witness (yellow carbon, dashed line), no witness (red, struck). Atkinson Hyperlegible Next for everything; Atkinson Hyperlegible Mono only for data (page numbers, dates, counts, entry numbers). Square 4px corners, hairline borders, one soft paper shadow on the resume page only.

STORY: The visitor sees which step they're on (numbered tabs), reads what is backed by their record and what isn't, answers questions to add witnesses, tailors, then downloads a one-page PDF; on Home they see every tailored resume as a numbered entry with its status.

FIRST VIEWPORT: 64px cover bar (wordmark, Home + 01-04 tabs, account, theme) ; below, two columns: left the notebook work page (page number top right, mono kicker, 28px heading, hint, step content, primary action in cover green); right the resume preview at fixed scale with a ONE PAGE meter above it. Signature move: the "witnessed by" line beside every matched item and every verified skill.

FORM: Lab notebook, grounded list position 4 of 7 (re-roll round 1), seed:1bb83298db9f9e42. Raises: fixed preview scale on every step (botanical folio); Home as a dense whole-cell grid of tailored resumes with status (event catalog); each tailored resume carries a sequential entry number (catalog sleeve).

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
