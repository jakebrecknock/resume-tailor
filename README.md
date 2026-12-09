# Resume Tailor

Build a record of what you've actually done, paste any job posting, and get an honest gap report plus the strongest true one-page resume for that job (Jake's LaTeX template, compiled to PDF). Signed-in users' records are remembered, so every resume builds on everything they've confirmed. Users can also make a personal website from their record; subscribed users' sites are hosted at their own link and update automatically whenever their record changes.

- `docs/` is the website, served by GitHub Pages at **jakebrecknock.com/resume-tailor** as its own page, styled to match jakebrecknock.com.
- `worker/` is a Cloudflare Worker: sign-in, the remembered profile, usage limits, Claude streaming, PDF compiling, and hosting personal sites at `/s/<name>`.
- `tests/` has unit tests and a full end-to-end test that runs against local mocks.

## How it works

```
browser (docs/) ──▶ Worker ──▶ Anthropic API         (answers stream back live)
                          ──▶ TeXLive.net            (PDF)
                          ──▶ Google / GitHub        (sign-in)
                          ──▶ D1 database            (accounts, profile, usage)
```

**The record is the core.** It holds the user's resume, verified skills (each with where they used it), experience that isn't on their resume, and details they've confirmed (numbers, scope, results). Signed-in users' records are saved on their account ("Remember my profile", on by default, can be turned off). The gap report asks "make it stronger" questions; the answers join the record. The tailor step chooses from the whole record to write the strongest true resume, and may bring in experience from the record. **Home** (click Resume Tailor, or press H) shows the whole record with forms to add skills, experience and details, plus every tailored resume the person has made; those are saved to their account too (job postings are not), 30 at most.

**Mistakes are caught in code, not just by asking Claude nicely** (`docs/rules.js`, `docs/checks.js`):
- Titles, employers, dates and locations can't change; entries that aren't on the resume or in the record are removed.
- Skills that aren't on the resume, verified, or confirmed are removed.
- After reading the PDF, every name, date, heading and bullet is compared with the PDF's text.
- In the tailored resume, new tools or terms that aren't in the user's record are flagged ("probably wrong"), terms that only come from the posting are flagged ("check this"), and so are new numbers, filler words, bullets over two lines, duplicates and dropped entries. Flagged words can be highlighted on the page.
- Gap-report "matches" that aren't in the record are flagged.
- The real compiled PDF's page count is checked; if it runs over, the user can trim it.

**Personal websites** (`docs/site.js`): five themes, each built on one real-world idea with its own type, colors and one interaction: Line map (tap stops on a transit line), Blueprint (pick a skill to see where it was used), Index cards (flip through a card-catalog drawer), Field notebook (tabbed pages) and Years (scrub through time). Claude writes the text under the same no-invention rules and picks the theme that fits the person; they can switch themes and colors and choose which contact details are public (phone is off by default). Each site is one self-contained file: no outside requests, no trackers, all text escaped, readable without JavaScript.
- Hosted sites are rebuilt from the saved record on every visit, so they stay current while the subscription is active. If it lapses, the last version keeps being served but stops updating. Turning off "Remember my profile" or deleting the account takes the site down.
- Hosted pages are served with a strict Content Security Policy that allows only that theme's script by hash. The tool page's policy also lists the theme script hashes for the preview; if you edit a theme script, run `node tests/csp-hashes.mjs --write` (the unit tests fail until you do).

**Editing by hand:** on step 1 (your base resume) and step 4 (a tailored one), "Edit by hand" opens an editor for every bullet, entry and skill, with move, remove and add. The preview updates as you type. In the tailored editor, names, titles and dates are locked; "Update PDF and checks" recompiles and reruns the mistake checks on your edits.

**Admin page** (`docs/admin.html`, linked in the account panel for emails in `ADMIN_EMAILS`): totals, the last 14 days of anonymous event counts, and a people list where you can give or end a year of site subscription, switch someone between free and unlimited, unpublish a site, or delete an account.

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

### 4. Claude (later)
Create a key at console.anthropic.com, **set a monthly spend limit there**, then `npx wrangler secret put ANTHROPIC_API_KEY`. Until then the page says Claude isn't connected yet; sign-in and everything else still works.

## Settings (`worker/wrangler.toml`)
| Setting | Default | What it does |
|---|---|---|
| `REQUIRE_LOGIN` | `true` | Claude and PDF steps need a signed-in user |
| `FREE_RUNS_PER_MONTH` | `20` | Tailored resumes per user per month (UTC) |
| `COUNTED_TASKS` | `tailor` | Which steps count as a run |
| `DAILY_CALL_LIMIT` | `60` | All Claude calls per user per 24 hours |
| `ADMIN_EMAILS` | your email | These sign-ins get the unlimited plan and the website download |
| `SITE_PRICE` | `$5 a year` | Shown on the website step |
| `SITES_BASE` | (unset) | Optional custom address for hosted sites, e.g. `https://sites.jakebrecknock.com` (route that domain to the Worker in Cloudflare) |
| `EMAIL_FROM` | `Resume Tailor <sign-in@jakebrecknock.com>` | Sender of sign-in codes; its domain must be verified in Resend |
| `EMAIL_DAILY_LIMIT` | `95` | Most code emails per day (Resend's free plan allows 100) |
| `[[ratelimits]]` | 10/min | Per user (or IP) on Claude, PDF, sign-in exchange and email codes |

Give someone a year of the site subscription by hand (until payments exist); it lets them publish and download:
```sh
npx wrangler d1 execute resume-tailor --remote --command "UPDATE users SET site_until = (strftime('%s','now') + 31536000) * 1000 WHERE email = 'them@example.com'"
```

## GitHub Actions
- `Tests` runs the unit tests on every push.
- `Deploy Worker` applies database migrations and deploys the Worker on pushes to `main` that change it. It waits until you add repository secrets `CLOUDFLARE_API_TOKEN` (Cloudflare: My Profile > API Tokens, "Edit Cloudflare Workers" template plus D1 Edit) and `CLOUDFLARE_ACCOUNT_ID`. After that you never need to run `wrangler deploy` yourself.
- The site itself still publishes through Pages: Deploy from a branch, `main`, `/docs` (`docs/.nojekyll` skips Jekyll so it builds faster).

## Tests
```sh
node --test tests/unit.test.mjs     # LaTeX, parser, rules, checks, gap double-check, compare, prompt rules (needs pdflatex for one test)
bash tests/e2e/run.sh               # end to end, from a clean local database (Playwright + Chromium)
```
`run.sh` starts fake Claude, TeXLive.net, Google sign-in and Resend (`tests/e2e/mocks.mjs`), the page and the Worker, then runs:
- `e2e.py` (93 checks): signs in by Google and by email code; reads a resume; builds a record (skills with or without where); runs a gap report and moves anything Claude wrongly called missing; tailors; compares original and tailored side by side; confirms a suggestion and works it in; uses Home to add skills, experience and details, reopen and download past resumes, and delete one on a second device; trims; checks usage limits; builds a website in all five themes and tries their interactions; publishes it and checks it updates with the record and freezes after a lapse; exports data; signs in on a second device; deletes the account; and uses the admin page.
- `nav.py` (58 checks): 'Resume Tailor' and H go home; every control has a readable name; locked steps stay locked; Next buttons, the step rail, number keys and the browser's Back and Forward agree; shortcuts don't fire while typing or in dialogs; dialogs close with Escape and return focus; downloads and copy work; clearing asks twice; on a phone nothing scrolls sideways, buttons are big enough to tap and Compare switches between versions.

`tests/unit.test.mjs` also checks that Claude's instructions still carry every rule from the original resume-tailor skill (never invent, gap report lists, bullet formula, one page, list cuts). It uses a made-up sample resume, not real data.

## Before going public
- The privacy policy and terms (`docs/privacy.html`, `docs/terms.html`) are a plain-language starting point, not legal advice. Have someone review them, and add a governing-law clause for your state if you start charging.
- Before taking payments: add Stripe (a $5/year subscription that sets `site_until`), a refund policy, and check tax rules. Stripe's fee on $5 is about 51¢. As an NCAA athlete, check with Grinnell's compliance office before earning money from it.
- `OAUTH_TEST_BASE` is for local tests only; never set it in production.

## Credits
Resume LaTeX template by Jake Gutierrez (MIT License). PDFs compiled by TeXLive.net.
