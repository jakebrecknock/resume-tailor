# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
College students and early-career professionals in any major (STEM is common but not the target), applying to internships, first jobs and early moves. They arrive with one base resume and a stack of postings, often on a laptop between classes or late at night before a deadline, and want a stronger version for each job without lying.

## Product Purpose
Build a record of what you've actually done, paste a job posting, and get an honest gap report plus the strongest true one-page resume for that job, with a cover letter, PDF, Word and LaTeX downloads, and a tracker for where each application stands. Success: the person sends a sharper resume they can defend in an interview, and never one with an invented claim.

## Positioning
Never-invent is enforced in code, not just asked of the AI: titles, dates and employers are locked, skills not in the person's record are removed, new tools and numbers are flagged, and the gap report says plainly what isn't true yet and how to build it. Generic AI resume writers inflate; this one refuses to.

## Operating Context
A four-step flow (your resume, your record, the job, the result) plus Home, which holds the base resume, every tailored resume filed by job, the application tracker and the whole record. Outputs are a one-page LaTeX PDF in one of four layouts, Word and .tex. Sign-in by email code, Google or GitHub; profile synced to the account. An admin page for the operator.

## Capabilities and Constraints
- Static site (HTML, CSS, vanilla JS modules, no build step) plus a Cloudflare Worker API; no framework to add.
- Strict Content Security Policy: self-hosted fonts and scripts only (plus cdnjs for the PDF reader and Cloudflare Turnstile).
- Free plan with monthly limits; one operator (Jake Brecknock, a college student).
- Hosting will move off jakebrecknock.com before production: keep paths relative and the brand independent of that site.
- Element IDs and behaviors used by app.js and the end-to-end tests must keep working.

## Brand Commitments
- Name: Resume Tailor. Its own product, independent of jakebrecknock.com (inferred from the user's answer: "completely unique from my website").
- Voice: plain, direct, honest; short sentences; never hype; says what it won't do.
- Visual look: fully new (the earlier "marked-up draft" look is retired by the user's choice).

## Evidence on Hand
- A made-up example student resume used as the first-visit example (docs/example.js). No real testimonials, user counts or results exist: do not invent any.
- Layout proofs in docs/layouts/*.png; link preview image docs/og.png.

## Product Principles
1. Truth over polish: nothing on a resume the person can't back up.
2. Show the work: every change, cut and flag is visible and explained.
3. The person decides: suggestions, never silent edits; everything undoable.
4. One page, done well.
5. Private by default: postings are never stored; data can be exported or deleted.

## Accessibility & Inclusion
WCAG 2.1 AA in light and dark (checked with axe-core in the end-to-end suite), full keyboard use with number-key step shortcuts, reduced-motion and forced-colors support, a highly legible reading face for low-vision readers.
