# Resume Tailor

Build a record of what you've actually done, paste any job posting, and get an honest gap report plus the strongest true one-page resume for that job (Jake's LaTeX template, compiled to PDF). No posting yet? It can build the strongest general resume for your field from the same record. Signed-in users' records are remembered, so every resume builds on everything they've confirmed.

- `docs/` is the tool's page, served for now by GitHub Pages at **jakebrecknock.com/resume-tailor**. It's its own product with its own look; all paths are relative, so it can move to its own host.
- `worker/` is a Cloudflare Worker: sign-in, the remembered profile, usage limits, saved resumes, Claude streaming and PDF compiling.
- `tests/` has unit tests and a full end-to-end test that runs against local mocks.

**To pitch or explain the idea, use `pitch-kit/`** (start with its `README.md`): the non-technical pitch, the technical pitch, the engineering handoff and the architecture diagram, each as an editable source and a PDF. The folder is local only (it's in `.gitignore`), and nothing there is used by the site, the Worker or the tests.

## How it works

```
browser (docs/) ──▶ Worker ──▶ Anthropic API         (answers stream back live)
                          ──▶ TeXLive.net            (PDF)
                          ──▶ Google / GitHub        (sign-in)
                          ──▶ D1 database            (accounts, profile, usage)
```

**The record is the core.** It holds the user's resume, verified skills (each with where they used it), experience that isn't on their resume, and details they've confirmed (numbers, scope, results). Signed-in users' records are saved on their account ("Remember my profile", on by default, can be turned off). The gap report asks "make it stronger" questions; the answers join the record. The tailor step chooses from the whole record to write the strongest true resume, and may bring in experience from the record. **Home** (click Resume Tailor, or press H) leads with the base resume (a small copy of the page, its name, Edit, Download PDF and .tex, and "Tailor it for a new job"), then every tailored resume, filed under its job and company (or the posting's first line if Claude couldn't tell), with rename, and a search once there are four or more. Then the whole record with forms to add skills, experience and details, and "Clear my saved data". Tailored resumes are saved to the account too (job postings are not), 30 at most.

**An account is required:** a visitor with no saved sign-in gets the sign-in dialog on arrival, and it can't be closed until they have an account, so the beta's numbers are real people. "Stay anonymous" (`POST /auth/anonymous`, behind the same Turnstile bot check as email sign-in) makes a real free account with no email and a random AdjectiveAnimal name such as SwiftOtter (`anonName()` in `names.js`, 2,304 names, retried a few times to avoid repeats). Only that browser's session reaches it, so signing out asks for a second press. The dialog only opens on its own when `REQUIRE_LOGIN` is on.

**Names:** every account has a name. Google and GitHub names are kept if they pass the check; email sign-ups (and anyone whose provider name doesn't pass) are asked for one right after signing in, and Claude isn't used until there is one. `worker/src/names.js` allows letters in any language, spaces, hyphens, apostrophes and periods (2 to 60 characters) and refuses links, numbers, symbols, swearing, slurs and staff-like names (Admin, Support, Claude...), checking whole words so real names like Dickinson or Hancock pass. Admins can clear a name that slips through; the person is asked again.

**Clear my saved data** (Home and the footer, two presses) deletes the base resume, record and tailored resumes from the browser and, when signed in, from the account (`DELETE /api/me/data`). The account stays.

**Mistakes are caught in code, not just by asking Claude nicely** (`docs/rules.js`, `docs/checks.js`):
- Titles, employers, dates and locations can't change; entries that aren't on the resume or in the record are removed.
- Skills that aren't on the resume, verified, or confirmed are removed.
- After reading the PDF, every name, date, heading and bullet is compared with the PDF's text.
- In the tailored resume, new tools or terms that aren't in the user's record are flagged ("probably wrong"), terms that only come from the posting are flagged ("check this"), and so are new numbers, filler words, bullets over two lines, duplicates and dropped entries. Flagged words can be highlighted on the page.
- Gap-report "matches" that aren't in the record are flagged.
- **Date order** (`docs/dates.js`): entries in every dated section stay most recent first ("Present" first, then by end date). Claude may break that only by giving a reason in `order_exceptions`; the reason is shown under "Check these choices". Without one, the page puts the entries back and says so. A person's own out-of-order base resume is left alone, but step 1 points it out with a one-press "Put Experience in date order".
- **Skill groups:** each skill appears once and goes in the group where it belongs by what it is; a new group Claude makes is kept but shown under "Check these choices". A resume with no Skills section (for example one started from scratch) can get one, from the record only. "Group my skills" (step 2 and Home) has Claude suggest groups; the page drops anything Claude invented, asks about any skill it left out or wasn't sure of, lets the person rename groups, and asks before keeping soft skills in a list.
- **Writing conventions** ("Polish"): "I", "my" or "me" in a bullet; present tense in a role that has ended; three or more bullets starting with the same verb; some bullets ending with a period and some not.
- **Base resume suggestions** (step 1): out of date order, no email, no name, entries without dates, dates written in mixed styles, and skills that aren't grouped.
- The real compiled PDF's page count is checked; if it runs over, the user can trim it.

**Look:** a design annual's plate section: the resume is printed matter on a quiet sheet. Off-white sheet, black ink, hairline rules and square black buttons; one grotesque (Hanken Grotesk) for everything you read and type, Atkinson Hyperlegible Mono only for data (keys, page numbers, counts, entry numbers). The four steps are tabs in the top bar. The resume preview is always white paper in the PDF's own face (CMU Serif), at the same scale on every step, with registration crosshairs at its corners; the line above it stays quiet unless the resume runs past one page, then says by how much. Truth has three states told apart by form as well as color: a periwinkle "On your record" seal, a dashed "Check" box (might be true: your answer decides) and a struck-through "Stays off" (not true yet). Flags, cuts and anything untrue are shown near the top, never tucked away. Home leads with your applications as a numbered list with status and notes, then the base resume and your record. No gradients, glass, glows or rounded cards; a unit test guards the look. The page opens on Home (coming back from sign-in returns you to the step you were on); a first visit there shows "Start with your resume". Step 1 has the promise, the upload, "What happens next" and "What it won't do", and the preview shows a labelled example page (a made-up student) with two notes. A "How-to video" link in the top bar ("How-to" on phones) opens a 73-second walkthrough on claude.ai in a new tab. Light and dark follow the device until the person picks one; every page is checked against WCAG 2.1 AA with axe-core in both. Fonts are self-hosted under the SIL Open Font License (`docs/fonts/`). The design brief is `PRODUCT.md`.

**Application details** (`docs/eligibility.js`): a birthday (asked once at sign-up, with why: only to check age requirements; editable on Home and in the account) and yes-or-no answers forms ask (authorized to work in the US, no visa sponsorship needed, driver's license, reliable transportation, willing to relocate), all on Home. The gap report also lists the posting's hard requirements about the person ("eligibility": minimum age, work authorization and the like); the page compares them with these details in the browser and never sends the details to Claude. A minimum age the person doesn't meet shows a plain "Not a fit because of age" box, but tailoring still works. Checking a requirement's box on the job step saves it for every future job. Age is worked out from the birthday, so it stays current. A birthday under 16 (the Terms' minimum) is refused on the page and never stored by the Worker. Only a work rule that names the US is matched to the US answer; others are shown for the person to check. The eligibility list comes from Claude reading a possibly hostile posting, so only its kind, text and minimum age are used. Saved with the profile (`user_data.elig`); the Worker keeps only a real past birthday and the known answers.

**File names:** "Resume - Last, First" for resumes (PDF, Word, .tex, Overleaf zip) and "Company Cover Letter - Last, First" for cover letters (`docs/filenames.js`).

**Contact and links:** a "Contact and links" spot on step 1, Home and the result: the line under your name. Up to 5 lines, at most 3 of them links (enforced on the page and by the Worker). Email and LinkedIn are strongly suggested with one-press add buttons, never required. Links worth adding come from the posting and the major (GitHub for code roles, a portfolio for design and creative roles, a project page for hardware roles, Google Scholar or ORCID for research); a suggestion adds an empty line to fill in, never an address. Changes can be undone. `docs/contact.js`.

**Starting from scratch:** "Start one from scratch" on step 1 opens a blank resume in the usual student order (Education, Experience, Projects, Skills) in the hand editor, with contact lines, section titles, and buttons to add entries and sections. Blank parts are dropped when the person moves on; nothing is written for them.

**Editing by hand:** on step 1 (your base resume) and step 4 (a tailored one), "Edit by hand" opens an editor for every bullet, entry and skill, with move, remove and add. The preview updates as you type. In the tailored editor, names, titles and dates are locked; "Update PDF and checks" recompiles and reruns the mistake checks on your edits.

**At the end (step 4):**
- **Layouts.** Jake's Resume is the default; Clean Sans (Jake's layout in Helvetica), Charter (Jake's layout in Charter) and ModernCV (banking style, by Xavier Danaux, LaTeX Project Public License) show a small proof of the page and can be picked, and every download uses the pick. All are one column with real text, for applicant tracking systems. **No PDF runs off the page:** the Worker compiles, counts pages, and if needed tightens spacing in up to three small steps (a little more page height, then slightly tighter lines and section gaps, then 10pt type) without dropping anything. If a layout still runs over, it's refused, marked "Too long for this one", and the page goes back to Jake's; if even Jake's runs over, the PDF is held back until you trim.
- **Downloads:** PDF, Word (.docx, built in the browser by `docs/docx.js`), .tex, an Overleaf .zip, or copy the .tex.
- **Cover letter:** "Write a cover letter" (optionally addressed to a name) writes a one-page letter from the record, the tailored resume and the posting, under the same never-invent rules. It's written under the rules of Conor Bronsdon's avoid-ai-writing skill (MIT), then checked with that skill's own detector (`docs/vendor/ai-writing.js`): if the draft has strong tells (words like "leverage", "Moreover", em dashes, template openers), Claude rewrites only those spans before you see it, and anything AI-sounding you type later is pointed out with a plainer option. It's also checked like the resume (tools or numbers not in the record or posting are flagged), spell-checked, editable, and downloads as PDF, Word or .tex in the chosen layout. It's saved with the resume.
- **Match summary:** a plain count such as "Matches 6 of 8 required and 2 of 3 preferred qualifications", from the gap report, the person's answers and the record. Shown on the gap report, the result and Home.

**Application tracker (Home):** each saved resume has a status (Not applied yet, Applied, Interviewing, Offer, Not moving forward, Withdrew), the date applied (filled in when it's first marked) and a note. Home counts them, filters by status, and searches notes too. Synced to the account.

**Undo (base resume):** Undo and Redo on step 1 and Home cover every change to the base resume: hand edits (a burst of typing is one step), date order, skill groups, spelling fixes, Claude's corrections, reading a new resume and starting from scratch. The button names what it will undo. The last 25 steps are kept in the browser.

**Spelling:** `docs/spell.js` checks bullets and titles with an English dictionary (Hunspell en_US through nspell, both under `docs/vendor/` with their licenses), loaded only when needed. It skips names, tools, acronyms and anything in the person's own skills and tools; each finding offers one-press fixes and "Ignore". The cover letter is checked too.

**Report a problem** (footer): a short form that goes to the Worker (`/api/report`), which stores it for the admin page and emails it to `ALERT_EMAIL`. The developer's address never reaches the page. Rate-limited per person and to `REPORT_DAILY_LIMIT` a day, and it never uses the email allowance that sign-in codes need.

**Bot check:** Cloudflare Turnstile (free) on email sign-in codes and problem reports, verified by the Worker. It stays off until `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` are set, and most people never see it.

**Developer alerts (never to users):** an email to `ALERT_EMAIL` right away if Claude's credit runs out or the API key is rejected, and from the daily check when yesterday's errors reached `ALERT_MIN_ERRORS` and three times the week before. At most one of each kind a day. Visitors only ever see "Claude isn't available right now. Try again later."

**Hostile job postings:** everything pasted is fenced in tags that the text itself can't close (`fence()` in `prompts.js`), Claude is told to treat it as data only, and the code checks still remove anything invented whatever the posting says. Tested with a posting that tries to give orders.

**Admin page** (`docs/admin.html`, linked in the account panel for emails in `ADMIN_EMAILS`): totals, Claude spend this month by step, the last 14 days (today and the 13 before) of anonymous event counts, problem reports (mark each done), and a people list (with how many resumes each person has saved) where you can switch someone between free and unlimited or delete an account. How the numbers are worked out: "Active this month" is accounts used since the 1st (UTC); "last seen" is refreshed on use, at most once an hour, because sessions last 30 days. Spend is each call's reported tokens at `PRICE_IN`, `PRICE_OUT` and `PRICE_CACHE_READ` (cache writes at 1.25x input). "Per call" and "Per tailored resume" (average gap report plus average tailoring) divide only by calls with a recorded cost, so calls still answering or stopped by the visitor don't pull the averages down. A stopped call still counts as a run and its cost isn't recorded (a known shortcut).

**Anonymous counts:** the Worker counts events per day (successful steps, PDFs, and failures such as compile errors, Claude errors, limits hit, sign-in failures) with no user, IP or content. The page reports only the type of failure it hit in the browser. They show on the admin page and are deleted after about 13 months.

**Safety and privacy:** prompts live in the Worker (no open Claude proxy); the Worker builds the .tex itself (no arbitrary LaTeX); sign-in uses OAuth with PKCE; session tokens are stored only as hashes; the server logs no request bodies; users can export everything or delete their account. The page has a Content Security Policy.

## Setup

You need a free Cloudflare account and Node.js.

### 1. Site on GitHub Pages
1. Create a public repo named `resume-tailor`, push this folder to `main`.
2. Settings → Pages: deploy from branch `main`, folder `/docs`. It appears at `https://jakebrecknock.com/resume-tailor/`.

### 2. Database and Worker
```sh
cd worker
npm install
npx wrangler login
npx wrangler d1 create resume-tailor        # copy the database_id it prints into wrangler.toml
npx wrangler d1 migrations apply resume-tailor --remote   # creates all tables (run again after updates)
npx wrangler deploy                          # prints https://resume-tailor.<you>.workers.dev
```
Put that address in `docs/config.js` and push.

### 3. Sign-in (free)
Every method reaches the same account when the email matches, so people can sign up with an email and later use Google, or the other way round.

**Email + code (the main way):** uses Resend's free plan (3,000 emails a month, 100 a day; the Worker stops at `EMAIL_DAILY_LIMIT`). At resend.com: sign up, Domains → Add domain → `jakebrecknock.com`, add the DNS records it shows at your domain host and wait for Verified, then API Keys → Create (Sending access).
```sh
npx wrangler secret put RESEND_API_KEY
```
`EMAIL_FROM` in `wrangler.toml` must use the verified domain. Codes are 6 digits, work for 10 minutes, allow 5 tries, and an address can get one a minute and 5 an hour. Until the key is set, the page just doesn't offer email sign-in.

**Google:** Google Cloud Console → APIs & Services → Credentials → Create OAuth client ID (Web application). Authorized redirect URI: `https://resume-tailor.<you>.workers.dev/auth/callback`. On the consent screen, add your privacy and terms links (`https://jakebrecknock.com/resume-tailor/privacy.html` and `terms.html`).
**GitHub (optional):** Settings → Developer settings → OAuth Apps → New. Callback URL: the same `/auth/callback` address.
```sh
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put GITHUB_CLIENT_ID      # optional
npx wrangler secret put GITHUB_CLIENT_SECRET  # optional
```

### 4. Claude
Create a key at console.anthropic.com, then `npx wrangler secret put ANTHROPIC_API_KEY`. With auto-reload off, the prepaid balance is the spending limit; when it runs out you get an alert email (step 5).

### 5. Alerts, problem reports and the bot check (free)
- `npx wrangler secret put ALERT_EMAIL`: your address for alerts and problem reports. It's a secret, so it's never in the code or the page.
- Cloudflare dashboard, Turnstile, Add widget: hostname `jakebrecknock.com` (and `localhost` for testing), Managed mode. Then `npx wrangler secret put TURNSTILE_SITE_KEY` and `npx wrangler secret put TURNSTILE_SECRET` with the two keys it shows.
- `npx wrangler d1 migrations apply resume-tailor --remote` adds the problem-reports table.

### 6. Email that lands in the inbox (free)
Resend already uses SPF and DKIM records. Add one more TXT record at your DNS host: name `_dmarc`, value `v=DMARC1; p=none;`. It costs nothing; it tells mail services your domain has a policy, which helps sign-in codes avoid spam.

### 7. Backups
D1 keeps point-in-time history automatically (Time Travel). To see where you can restore to: `npx wrangler d1 time-travel info resume-tailor`. To restore to a moment: `npx wrangler d1 time-travel restore resume-tailor --timestamp=2026-12-09T12:00:00Z` (it overwrites the database, and prints a bookmark you can use to undo the restore).

### 8. Your own address for the Worker (optional, free)
To serve the Worker at `api.jakebrecknock.com` instead of `*.workers.dev` (which some school networks block), jakebrecknock.com's DNS has to be managed by Cloudflare (free plan): add the site in Cloudflare, check every record came across (GitHub Pages, Resend, email), switch the nameservers at Squarespace, then add the Custom Domain under the Worker's Settings. Afterwards, update the OAuth callback URLs and the `API_BASE` in `docs/config.js`.

## Settings (`worker/wrangler.toml`)
| Setting | Default | What it does |
|---|---|---|
| `REQUIRE_LOGIN` | `true` | Claude and PDF steps need a signed-in user |
| `FREE_RUNS_PER_MONTH` | `60` | Tailored resumes per user per month (UTC) |
| `COUNTED_TASKS` | `tailor,general` | Which steps count as a run (a tailored or a general resume) |
| `DAILY_CALL_LIMIT` | `60` | All Claude calls per user per 24 hours |
| `ADMIN_EMAILS` | your email | These sign-ins get the unlimited plan and the admin page |
| `EMAIL_FROM` | `Resume Tailor <sign-in@jakebrecknock.com>` | Sender of sign-in codes; its domain must be verified in Resend |
| `EMAIL_DAILY_LIMIT` | `95` | Most emails per day (Resend's free plan allows 100); alerts and reports stop 25 short so sign-in codes always get through |
| `SITE_URL` | the site | Link in alert emails |
| `REPORT_DAILY_LIMIT` | `30` | Problem reports per day, all users |
| `ALERT_MIN_ERRORS` | `10` | The daily check emails you only from this many errors a day (and 3x the week before) |
| Secrets | | `ANTHROPIC_API_KEY`, `RESEND_API_KEY`, `ALERT_EMAIL`, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET`, OAuth client secrets |
| `COMPILE_DAILY_LIMIT` | `3000` | LaTeX compiles sent to texlive.net per day for the whole site (one PDF can take up to 4); past it, PDFs say "try again later" |
| `[[ratelimits]]` | 10/min | Per user (or IP) on Claude, PDF, sign-in starts and exchange, and email codes |

## GitHub Actions
- `Tests` runs the unit tests and then the whole end-to-end suite (a real browser against a local Worker and stand-ins for every outside service) on every push and pull request. The workflow file is `.github/workflows/test.yml`.
- `Deploy Worker` applies database migrations and deploys the Worker on pushes to `main` that change it. It waits until you add repository secrets `CLOUDFLARE_API_TOKEN` (Cloudflare: My Profile > API Tokens, "Edit Cloudflare Workers" template plus D1 Edit) and `CLOUDFLARE_ACCOUNT_ID`. After that you never need to run `wrangler deploy` yourself.
- The site itself still publishes through Pages: Deploy from a branch, `main`, `/docs` (`docs/.nojekyll` skips Jekyll so it builds faster).

## Tests
```sh
node --test tests/worker.test.mjs   # the Worker on a real SQLite database: email-code tries, monthly limit and parallel calls, stale saves, account deletion, sign-in and compile limits (Node 22.13+)
node --test tests/unit.test.mjs     # LaTeX layouts and letters, Word files, parser, rules, checks, gap double-check, compare, prompt rules and fencing, dates and order, skill groups, base, style and letter checks, spelling, match counts, alerts, reports, legal pages, link preview, account names (needs pdflatex for the compile tests)
bash tests/e2e/run.sh               # end to end, from a clean local database (Playwright + Chromium)
```
`run.sh` starts fake Claude, TeXLive.net, Google sign-in, Resend and Turnstile (`tests/e2e/mocks.mjs`), the page and the Worker, then runs:
- `e2e.py` (178 checks): also the contact and links spot (cap, email and LinkedIn reminders, job-based link suggestions, undo); layouts that are tightened to fit or refused; cover letters rewritten where they read as AI-written; undo and redo; the match count; picking a layout and downloading in it; Word downloads; writing, checking, editing and downloading a cover letter; tracking an application; the bot check on sign-in and reports; reporting a problem and the developer's email; Claude's credit running out (a plain message for the person, an alert for the developer); the admin's problem-report list. Plus the original run: signs in by Google and by email code; reads a resume; builds a record (skills with or without where); runs a gap report and moves anything Claude wrongly called missing; tailors (and puts back an entry Claude moved out of date order without a reason); compares original and tailored side by side; confirms a suggestion and works it in; checks Home leads with the base resume; files resumes by job and company and renames one; uses Home to add skills, experience and details, reopen and download past resumes, and delete one on a second device; clears saved data from the browser and the account; makes an email account give a name and refuses bad ones; trims; checks usage limits; exports data; signs in on a second device; deletes the account; and uses the admin page.
- `nav.py` (110 checks): also undo for date order; a hostile posting staying fenced; spelling fixes and ignores; status counts and filters on Home; the report dialog's accessibility. Plus: 'Resume Tailor' and H go home; every control has a readable name; locked steps stay locked; Next buttons, the step rail, number keys and the browser's Back and Forward agree; shortcuts don't fire while typing or in dialogs; dialogs close with Escape and return focus; downloads and copy work; clearing asks twice and removes saved resumes; Home's search finds saved resumes by job or company; step 1 puts Experience in date order in one press; Group my skills drops invented skills, asks about unclear ones and saves the person's group names; Start from scratch builds a resume by hand and drops the blank parts; every step, Home and the result pass axe-core's WCAG 2.1 AA rules in light and dark colors; on a phone nothing scrolls sideways, buttons are big enough to tap and Compare switches between versions.

`tests/unit.test.mjs` also checks that Claude's instructions still carry every rule from the original resume-tailor skill (never invent, gap report lists, bullet formula, one page, list cuts). It uses a made-up sample resume, not real data.

## Before going public
- The privacy policy and terms (`docs/privacy.html`, `docs/terms.html`) are a plain-language starting point, not legal advice. Have someone review them, and add a governing-law clause for your state if you start charging.
- Before taking payments for anything: add Stripe, a refund policy, and check tax rules. As an NCAA athlete, check with Grinnell's compliance office before earning money from it.
- `OAUTH_TEST_BASE` is for local tests only; never set it in production.

## Ideas for later
- **Try it without signing in** (a demo with a sample resume): worth it once anything sits behind a paywall.
- **Delete inactive accounts** after a long time without sign-in: not needed at the current size.
- **Personal websites from the record** (removed for now to keep the tool focused). A full version with five themes, hosted pages that updated with the record, and a $5/year subscription was built and tested; it's in the git history up to commit `5a5443b` (`docs/site.js`, `worker/src/sites.js`) if it's ever worth bringing back. Migration `0005_drop_websites.sql` removed its table.

## Credits
Resume LaTeX template by Jake Gutierrez (MIT License). ModernCV by Xavier Danaux (LaTeX Project Public License 1.3c). Spelling: nspell (MIT) and the Hunspell en_US dictionary from wooorm/dictionaries (MIT and BSD). PDFs compiled by TeXLive.net.
Cover-letter writing rules and detector from Conor Bronsdon's avoid-ai-writing (MIT, `docs/vendor/LICENSE-avoid-ai-writing.txt`). Design research (nothing copied): impeccable (Apache-2.0) and Anti-AI-UI (MIT) for what generated sites look like. Fonts: Hanken Grotesk, Atkinson Hyperlegible Mono and CMU Serif (Computer Modern Unicode), all SIL Open Font License.
