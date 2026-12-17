"""End-to-end run of the whole tool against local mocks.
Start first: node tests/e2e/mocks.mjs ; cd docs && python3 -m http.server 8000 ; cd worker && npx wrangler dev --port 8787
(copy tests/e2e/dev.vars.example to worker/.dev.vars and run `npx wrangler d1 migrations apply resume-tailor --local` once).
Run: python3 tests/e2e/e2e.py   (set PDFJS_DIR to a local pdfjs-dist/build folder if cdnjs is unreachable)"""
import datetime as _dt
import os, re, json, sys, zipfile, io, urllib.request, urllib.error
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
TEXT = open(os.path.join(HERE, "..", "sample.txt")).read()
PDFJS = os.environ.get("PDFJS_DIR")
SITE, API = "http://localhost:8000/", "http://127.0.0.1:8787"
results, errors = [], []
import time
def wait_js(pg, expr, timeout=30000):
    # Polls with evaluate (wait_for_function is blocked by the page's Content Security Policy, which we keep on).
    end = time.time() + timeout / 1000
    while time.time() < end:
        try:
            if pg.evaluate(expr): return
        except Exception: pass
        time.sleep(0.15)
    raise TimeoutError("timed out: " + expr)


def ok(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS " if cond else "FAIL ") + name + (" | " + str(detail) if detail and not cond else ""))

FAKE_TURNSTILE = "window.turnstile = { render: function (el, o) { var d = document.createElement('p'); d.className = 'dim small'; d.textContent = 'Checked'; el.appendChild(d); setTimeout(function () { o.callback('test-token'); }, 30); return 'w1'; }, reset: function () {}, remove: function () {} };"
def page_for(browser, w, h):
    ctx = browser.new_context(viewport={"width": w, "height": h}, accept_downloads=True)
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "favicon" not in m.text else None)
    pg.on("response", lambda r: print("  http", r.status, r.request.method, r.url) if r.status >= 400 else None)
    if PDFJS: pg.route("**/cdnjs.cloudflare.com/ajax/libs/pdf.js/**", lambda r: r.fulfill(path=os.path.join(PDFJS, r.request.url.split("/")[-1]), content_type="application/javascript"))
    # A stand-in for Cloudflare Turnstile: it "passes" with the token the test server accepts.
    pg.route("https://challenges.cloudflare.com/turnstile/**", lambda r: r.fulfill(body=FAKE_TURNSTILE, content_type="application/javascript"))
    pg.add_init_script(f"window.RT_API_BASE='{API}'")
    return ctx, pg

def sign_in(pg, keep_open=False):
    if not pg.is_visible("#acct"): pg.click("#acctBtn")  # a signed-out visit already has sign-in open
    pg.click("#acctBody a.btn")  # Sign in with Google (mock)
    pg.wait_for_url(SITE + "**", timeout=15000)
    wait_js(pg, "(() => { const b = document.getElementById('acctBtn'); return b && b.textContent && b.textContent !== 'Sign in'; })()", timeout=15000)
    try: pg.wait_for_selector("#acctBirth", state="visible", timeout=3000)  # asked once the saved profile has loaded
    except Exception: pass
    if not keep_open and pg.is_visible("#acctBirth"): pg.keyboard.press("Escape")

def wait_status(pg, sid, starts, timeout=30000):
    wait_js(pg, f"document.getElementById('{sid}').textContent.startsWith({json.dumps(starts)})", timeout=timeout)

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, pg = page_for(b, 1440, 950)
    urllib.request.urlopen("http://127.0.0.1:9300/reset").read()
    pg.goto(SITE); pg.evaluate("localStorage.clear()"); pg.reload(); pg.wait_for_timeout(600)
    # No using the tool without an account: a first visit opens sign-in, and it stays open.
    ok("a first visit opens sign-in with Stay anonymous, and no Close", pg.is_visible("#acct") and pg.is_visible("#anonGo") and not pg.is_visible("#acctClose") and "Make a free account" in pg.inner_text("#acctBody"))
    pg.keyboard.press("Escape"); pg.wait_for_timeout(200); pg.keyboard.press("Escape"); pg.wait_for_timeout(200)
    ok("Escape doesn't get past the first-visit sign-in", pg.is_visible("#acct"))
    ok("sign-in shows terms and privacy consent", "Terms" in pg.inner_text("#acctBody") and "Privacy" in pg.inner_text("#acctBody"))
    ok("Home is behind it, with the how-to video linked in the sign-in too", pg.is_visible("#p0") and pg.get_attribute("#helpVideo", "target") == "_blank" and pg.locator("#acctBody a[href*='artifact']").count() == 1)

    sign_in(pg, keep_open=True)
    ok("a sign-in with no birthday saved asks for one", pg.is_visible("#acctBirth") and pg.evaluate("document.activeElement.id") == "acctBirth" and "used only to warn you" in pg.inner_text("#acctBirthWhy"), [pg.is_visible("#acctBirth"), pg.evaluate("document.activeElement && document.activeElement.id"), pg.inner_text("#acctBody")[:120]])
    pg.keyboard.press("Escape")
    ok("signed in through OAuth with PKCE", pg.inner_text("#acctBtn") == "Alex")
    pg.click("#acctBtn"); body = pg.inner_text("#acctBody")
    ok("account shows usage and remember-profile on by default", "0 of 2" in body and pg.is_checked("#cloudSave"), body)
    pg.click("#acctClose")
    pg.reload(); pg.wait_for_timeout(800)
    ok("a saved sign-in doesn't ask again", not pg.is_visible("#acct") and pg.inner_text("#acctBtn") == "Alex")
    pg.click('[data-home-go="1"]')
    # First visit: the promise, what happens next, what it won't do, and an example page instead of a blank one.
    ok("a first visit opens with what the tool does", pg.is_visible("#intro") and "strongest true resume" in pg.inner_text("#intro") and pg.is_visible("#after") and "What it won't do" in pg.inner_text("#after"))
    ok("the preview shows a labelled example with its two notes", "Example" in pg.inner_text("#sheetLabel") and pg.locator("#sheet.example mark.flag").count() >= 2 and pg.is_visible("#exKey") and "not added" in pg.inner_text("#exKey"))
    ok("no page-fill meter; the fit line stays quiet unless the resume runs over", pg.locator("#pageBar").count() == 0 and pg.inner_text("#fit") == "")
    pg.click("#pasteBox summary"); pg.fill("#paste", TEXT); pg.fill("#major", "Mechanical Engineering")

    # Step 1
    pg.click("#read"); pg.wait_for_selector("#fixBox:not([hidden])", timeout=20000)
    ok("once there's a resume, the intro and example give way to it", not pg.is_visible("#intro") and not pg.is_visible("#after") and not pg.is_visible("#exKey") and "Example" not in pg.inner_text("#sheetLabel"))
    ok("extraction check: faithful copy has no mismatches", pg.inner_text("#s1").startswith("Done. Every fact matched"), pg.inner_text("#s1"))
    pg.fill("#fix", "Add my middle initial J."); pg.click("#fixBtn"); wait_status(pg, "s1", "Fixed")
    ok("fix applied and flagged against the PDF", "Alex J. Rivera" in pg.inner_text("#readChecks"), pg.inner_text("#readChecks")[:120])
    # Undo and redo for the base resume.
    ok("Undo names what it will undo", pg.get_attribute("#undo1", "aria-label") == "Undo Claude's correction", pg.get_attribute("#undo1", "aria-label"))
    pg.click("#undo1"); ok("Undo puts the base resume back as it was", pg.evaluate("JSON.parse(localStorage.getItem('resumeTailor.v1')).resume.name") == "Alex Rivera" and "Undid Claude's correction" in pg.inner_text("#s1"))
    pg.click("#redo1"); ok("Redo brings the change back", pg.evaluate("JSON.parse(localStorage.getItem('resumeTailor.v1')).resume.name") == "Alex J. Rivera")
    # Contact and links: a spot of its own, capped, with email and LinkedIn strongly suggested but not required.
    st_ = lambda: json.loads(pg.evaluate("localStorage.getItem('resumeTailor.v1')"))["resume"]["contact"]
    ok("step 1 has a contact and links spot showing each line", pg.is_visible("#ctBox1") and pg.locator("#ctBox1 [data-ctext]").count() == 3, pg.inner_text("#ctBox1")[:200])
    ok("a missing LinkedIn is pointed out, with a button to add it", "Add LinkedIn." in pg.inner_text("#ctBox1") and pg.is_visible('#ctBox1 [data-cadd="linkedin"]'))
    ok("nothing makes it required: you can still go on", pg.is_enabled("#to2"))
    pg.click('#ctBox1 [data-cadd="linkedin"]')
    ok("adding a line puts the cursor in it", pg.evaluate("document.activeElement.dataset.ctext") == "3")
    pg.keyboard.type("linkedin.com/in/alexrivera"); pg.keyboard.press("Tab"); pg.wait_for_timeout(300)
    c = st_()
    ok("the new line is saved with a link", c[3] == {"kind": "linkedin", "text": "linkedin.com/in/alexrivera", "url": "https://linkedin.com/in/alexrivera"}, c)
    ok("the reminder goes away once LinkedIn is there", "Add LinkedIn." not in pg.inner_text("#ctBox1"))
    ok("the preview shows the new line", "linkedin.com/in/alexrivera" in pg.inner_text("#sheet"))
    pg.click('#ctBox1 [data-cadd=""]'); pg.keyboard.type("alexrivera.dev"); pg.wait_for_timeout(300)
    ok("five lines is the cap: no more Add a line", pg.locator('#ctBox1 [data-cadd=""]').count() == 0 and "the most that fit" in pg.inner_text("#ctBox1"), pg.inner_text("#ctBox1")[-200:])
    pg.select_option("#ck11", "other"); pg.wait_for_timeout(200)
    ok("a fourth link is refused, and says why", st_()[1]["kind"] == "phone" and "already 3 links" in pg.inner_text("#s1"), pg.inner_text("#s1"))
    pg.click('#ctBox1 [data-cdel="4"]'); pg.wait_for_timeout(200)
    ok("a line can be removed", len(st_()) == 4 and pg.locator('#ctBox1 [data-cadd=""]').count() == 1)
    pg.click("#undo1"); pg.wait_for_timeout(200)
    ok("contact changes can be undone", len(st_()) == 5, st_())
    pg.click('#ctBox1 [data-cdel="4"]'); pg.wait_for_timeout(200)
    pg.click("#editBase"); pg.wait_for_selector("#baseEditor textarea")
    pg.locator('#baseEditor textarea[data-path="1.0.0"]').fill("Built a Python script that cleans sensor logs from 12 production lines")
    _first = pg.locator('#baseEditor textarea[data-path="1.0.0"]').input_value()
    try: wait_js(pg, "document.getElementById('sheet').innerText.includes('cleans sensor logs')", 5000); live = True
    except TimeoutError: live = False
    ok("hand editor updates the preview live", live, pg.inner_text("#sheet")[:200])
    pg.locator('#baseEditor [data-act="bDown"][data-path="1.0.0"]').click()
    st = json.loads(pg.evaluate("localStorage.getItem('resumeTailor.v1')"))
    ok("hand editor reorders bullets", st["resume"]["sections"][1]["entries"][0]["bullets"][1] == _first)
    pg.click("#editBase")
    with pg.expect_download() as d: pg.click("#basePdf")
    ok("base resume PDF downloads", d.value.suggested_filename == "Resume - Rivera, Alex.pdf", d.value.suggested_filename)

    # Step 2: record
    pg.click("#to2"); pg.click("#getSkills"); pg.wait_for_selector('[data-k="Teamwork"]')
    pg.fill("#newSkill", "Root cause analysis"); pg.click("#addSkill")
    ok("a skill can be added without saying where", pg.is_checked('[data-k="Root cause analysis"]') and "error" not in pg.get_attribute("#s2", "class"))
    pg.click("#bankForm summary"); pg.select_option("#bkKind", "projects")
    pg.fill("#bkHead", "Wind Tunnel Rig"); pg.fill("#bkSub", "Builder"); pg.fill("#bkDate", "Fall 2025"); pg.fill("#bkTools", "Arduino")
    pg.fill("#bkFacts", "Built a small wind tunnel with an Arduino airspeed sensor for a fluids class"); pg.click("#bkAdd")
    ok("experience added to record", "Wind Tunnel Rig" in pg.inner_text("#bankList"))
    pg.click("#to3")

    # Step 3: gap
    pg.fill("#job", "Manufacturing Engineering Intern at Acme. Python required. Tableau preferred. Excel. Lean manufacturing. " * 2)
    pg.click("#getGap"); pg.wait_for_selector('[data-yn="0"]')
    ok("gap check flags a fake match", "six sigma" in pg.inner_text("#gapOut").lower() and "double-check" in pg.inner_text("#gapOut").lower())
    ok("strengthen questions shown", "make it stronger" in pg.inner_text("#gapOut").lower())
    ok("the gap report opens with a plain match count", pg.inner_text("#gapOut .match") == "Matches 1 of 1 required and 0 of 1 preferred qualifications.", pg.inner_text("#gapOut .match"))
    gtxt = pg.inner_text("#gapOut")
    ok("things Claude wrongly called missing are moved to matched", "moved them to matched" in gtxt and "Python programming" in gtxt and "Excel" in gtxt and "Skills (Tools)" in gtxt and "on your record" in pg.inner_text("#gapOut .wit").lower(), gtxt[:600])
    # Requirements about the person: shown apart from the resume, compared with Application details, never blocking.
    ok("the posting's age and work rules are shown apart from the resume", "Requirements about you" in pg.inner_text("#gapOut") and pg.is_visible("#gBirth") and pg.locator('#gapOut [data-elig="workUS"]').count() == 1)
    pg.fill("#gBirth", "%d-01-01" % (_dt.date.today().year - 17)); pg.locator("#gBirth").blur(); pg.wait_for_selector("#gapOut .elig-no")
    ok("too young for a job says plainly it's not a fit because of age", "Not a fit because of age" in pg.inner_text("#gapOut .elig-no") and "at least 18" in pg.inner_text("#gapOut .elig-no"), pg.inner_text("#gapOut .elig-no"))
    pg.check('#gapOut [data-elig="workUS"]')
    ok("checking work authorization is saved for every job", pg.evaluate("JSON.parse(localStorage.getItem('resumeTailor.v1')).elig.workUS") is True)
    ok("only real questions are asked", pg.locator("[data-yn]").count() == 2)
    pg.click('[data-yn="0"][data-v="1"]')
    ok("saying where is optional when confirming", pg.is_enabled("#tailor"))
    pg.fill('[data-aev="0"]', "Solar Cart team")
    pg.fill('[data-strong="0"]', "It flagged about 6 hours of downtime a week")
    ok("not meeting an age rule doesn't stop tailoring", pg.is_enabled("#tailor") and pg.is_visible("#gapOut .elig-no"))
    pg.click("#tailor"); pg.wait_for_selector("#dlTex", timeout=20000)

    # Step 4: result
    out = pg.inner_text("#resOut")
    ok("check flags posting-only tool and invented number", '"Tableau" comes from the job posting' in out and 'isn\'t in your resume' in out, out[:400])
    ok("unverified skill removed automatically", "Kubernetes" in out and "Removed skill not in your resume" in out)
    proj = pg.evaluate("JSON.parse(localStorage.getItem('resumeTailor.v1')).result.resume.sections.find(s => s.kind === 'projects').entries.map(e => e.heading)")
    ok("an entry Claude moved out of date order without a reason goes back, most recent first", proj == ["Solar Cart", "Wind Tunnel Rig"] and "back in date order" in out, (proj, out[:300]))
    ok("experience-bank entry allowed onto resume", "Wind Tunnel Rig" in pg.evaluate("JSON.stringify(JSON.parse(localStorage.getItem('resumeTailor.v1')).result.resume)"))
    ok("confirmed detail saved to record", "6 hours" in pg.evaluate("localStorage.getItem('resumeTailor.v1')"))
    # Layouts: every PDF is one page. Spacing is tightened a step at a time if needed; a layout that still
    # runs over is refused, never handed back running off the page. This tailored version is too long for all.
    wait_js(pg, "document.getElementById('s4').textContent.includes('pages')", 40000)
    ok("a resume too long even with tighter spacing gets no runaway PDF", "even with tighter spacing" in pg.inner_text("#s4") and pg.is_visible("#trimBtn") and pg.is_disabled("#dlPdf"), pg.inner_text("#s4"))
    ok("the result offers four layouts with Jake's Resume picked", pg.locator('#resOut input[name="tpl"]').count() == 4 and pg.is_checked('#resOut input[value="jake"]'))
    ok("each layout shows a thumbnail", pg.locator('#tplBox img[src^="layouts/"]').count() == 4 and pg.evaluate("[...document.querySelectorAll('#tplBox img')].every(i => i.complete && i.naturalWidth > 0)"))
    pg.check('#resOut input[value="charter"]'); wait_js(pg, "document.getElementById('s4').textContent.includes('Switched back') || document.getElementById('s4').textContent.includes('pages')", 60000)
    pg.wait_for_timeout(500)
    ok("a layout that can't fit goes back to Jake's and is marked too long", pg.is_checked('#resOut input[value="jake"]') and pg.is_disabled('#resOut input[value="charter"]') and "Too long for this one" in pg.inner_text("#tplBox"), pg.inner_text("#tplBox")[:300])
    pg.click("#showFlags"); ok("flagged words highlighted", pg.locator("#sheet mark.flag").count() > 0)
    ok("every flagged line that's on the page is highlighted, not just single words", pg.evaluate("""(() => { const R = JSON.parse(localStorage.getItem('resumeTailor.v1')).result, page = document.getElementById('sheet').textContent;
      const lit = [...document.querySelectorAll('#sheet mark.flag')].map(m => m.textContent);
      return R.findings.filter(f => f.text && page.includes(f.text)).every(f => lit.some(t => f.text.includes(t))); })()"""))
    # Side-by-side compare
    pg.click("#cmpBtn"); pg.wait_for_selector("#cmp[open]")
    right, left = pg.inner_html("#cmpRight"), pg.inner_html("#cmpLeft")
    ok("compare shows both versions side by side", pg.is_visible("#cmpLeft") and pg.is_visible("#cmpRight"))
    ok("compare marks new words and the added entry", "<ins>" in right and "Added from your record" in right, right[:300])
    ok("compare summary counts the changes", "reworded" in pg.inner_text("#cmpSum") or "new bullet" in pg.inner_text("#cmpSum"), pg.inner_text("#cmpSum"))
    ok("compare lists Claude's notes", "Moved Northfield first" in pg.text_content("#cmpWhy"))
    pg.screenshot(path=os.path.join(HERE, "shot_compare.png"))
    pg.keyboard.press("Escape"); ok("compare closes with Escape", not pg.is_visible("#cmp"))
    pg.click("#trimBtn"); wait_js(pg, "document.getElementById('fit').textContent==='PDF, one page'", timeout=40000)
    ok("trim brings it to one page", pg.inner_text("#s4").startswith("PDF ready: one page") and not pg.is_visible("#trimBtn"), pg.inner_text("#s4"))
    ok("a shorter resume gets the layout back", not pg.is_disabled('#resOut input[value="charter"]'))
    pg.check('#resOut input[value="charter"]'); wait_js(pg, "document.getElementById('s4').textContent.startsWith('Charter')", 20000)
    ok("picking a layout compiles the resume in it", "COMPILE_TEX charter" in open(os.path.join(HERE, "calls.log")).read() and "Charter" in pg.inner_text("#sheetLabel"), pg.inner_text("#sheetLabel"))
    with pg.expect_download() as d: pg.click("#dlTex")
    ok("downloads use the picked layout", "\\usepackage{charter}" in open(d.value.path()).read())
    with pg.expect_download() as d: pg.click("#dlDocx")
    import zipfile as _zf
    dx = _zf.ZipFile(d.value.path()); doc = dx.read("word/document.xml").decode()
    ok("the resume downloads as a Word file", d.value.suggested_filename == "Resume - Rivera, Alex.docx" and "Northfield Manufacturing" in doc and "word/numbering.xml" in dx.namelist(), d.value.suggested_filename)
    # Cover letter: written from the record, checked, editable, downloadable.
    pg.fill("#coverTo", "Jordan Lee"); pg.click("#coverBtn"); pg.wait_for_selector("#cvGreet", timeout=20000)
    cv = pg.inner_text("#cvChecks")
    ok("the cover letter is written and checked like the resume", pg.input_value("#cvP0").startswith("The Manufacturing Engineering Intern role") and '"Kubernetes" isn\'t in your record' in cv and 'The number "45"' in cv, cv[:300])
    p0 = pg.input_value("#cvP0")
    ok("a draft that reads as AI-written is rewritten before you see it", "CLAUDE This cover letter has phrasing that reads as AI-written" in open(os.path.join(HERE, "calls.log")).read() and "leverage" not in p0 and "Moreover" not in p0, p0[:120])
    ok("the rewrite keeps the facts for the record checks", "Kubernetes" in pg.input_value("#cvP2"))
    pg.fill("#cvP0", "I am writing to apply. Moreover, I want to leverage my robust skills."); pg.wait_for_timeout(1000)
    ok("AI-sounding phrases you type are pointed out, with a plainer option", "Reads as AI-written" in pg.inner_text("#cvAI") and "leverage" in pg.inner_text("#cvAI").lower(), pg.inner_text("#cvAI")[:300])
    pg.fill("#cvP0", p0); pg.wait_for_timeout(800)
    ok("and the note clears once the wording is plain", "leverage" not in pg.inner_text("#cvAI").lower())
    pg.fill("#cvP2", "I also led a team of 4 to design a solar-powered utility cart in SolidWorks."); pg.wait_for_timeout(1000)
    ok("editing the letter re-runs the checks", "Kubernetes" not in pg.inner_text("#cvChecks"))
    with pg.expect_download() as d: pg.click("#cvDocx")
    ok("the letter downloads as Word", "led a team of 4" in _zf.ZipFile(d.value.path()).read("word/document.xml").decode())
    with pg.expect_download() as d: pg.click("#cvTex")
    ok("the letter downloads as .tex in the picked layout", "Dear Hiring Manager" in open(d.value.path()).read() and "{charter}" in open(d.value.path()).read())
    with pg.expect_download() as d: pg.click("#cvPdf")
    ok("the letter downloads as a PDF", d.value.suggested_filename == "Acme Cover Letter - Rivera, Alex.pdf" and "COMPILE_TEX letter" in open(os.path.join(HERE, "calls.log")).read())
    pg.check('#resOut input[value="jake"]'); wait_js(pg, "document.getElementById('s4').textContent.startsWith('PDF ready')", 20000)
    # Links worth adding for this job: suggested from the posting, never filled in for you.
    ok("the result has the contact spot too", pg.is_visible("#ctBox4") and pg.locator("#ctBox4 [data-ctext]").count() == 4)
    gi = pg.evaluate("[...document.querySelectorAll('#ctBox4 select')].findIndex(s => s.value === 'github')")
    pg.click('#ctBox4 [data-cdel="%d"]' % gi); pg.wait_for_timeout(300)
    ok("a Python posting suggests GitHub, saying why", "Worth adding for this job" in pg.inner_text("#ctBox4") and "Add GitHub" in pg.inner_text("#ctBox4") and "code" in pg.inner_text("#ctBox4"), pg.inner_text("#ctBox4")[-300:])
    pg.click('#ctBox4 [data-cadd="github"]')
    ok("the suggestion adds an empty line to fill in, not a made-up address", pg.evaluate("document.activeElement.value") == "" and pg.evaluate("document.activeElement.dataset.ctext") is not None)
    pg.keyboard.type("github.com/alexrivera"); pg.wait_for_timeout(1200)
    wait_js(pg, "document.getElementById('s4').textContent.startsWith('PDF ready')", 30000)
    ok("contact edits on the result update the tailored resume", "github.com/alexrivera" in pg.evaluate("JSON.stringify(JSON.parse(localStorage.getItem('resumeTailor.v1')).result.resume.contact)"))
    pg.click("#editRes"); pg.wait_for_selector("#resEditor textarea")
    ok("tailored editor locks names, titles and dates", pg.locator('#resEditor input[data-f="heading"]').count() == 0)
    pg.locator('#resEditor textarea[data-f="bullet"]').first.fill("Packaged the log-cleaning script with Docker for the quality team")
    ok("edits mark the PDF out of date", pg.is_visible("#applyEdits") and pg.is_disabled("#dlPdf"))
    pg.click("#applyEdits"); wait_js(pg, "document.getElementById('fit').textContent.startsWith('PDF')", 30000)
    ok("checks rerun on your edits", '"Docker"' in pg.inner_text("#resOut"))
    with pg.expect_download() as d: pg.click("#dlPdf")
    ok("tailored PDF downloads", d.value.suggested_filename.endswith(".pdf"))
    with pg.expect_download() as d: pg.click("#dlZip")
    z = zipfile.ZipFile(d.value.path()); ok("Overleaf zip valid", z.namelist() == ["main.tex"] and z.testzip() is None)

    # Suggestions: shown, never added until the person says they're true.
    out = pg.inner_text("#resOut")
    ok("end report suggests possible additions", "could make this application stronger" in out.lower() and "Statistical process control" in out)
    ok("suggestions aren't on the resume", "Statistical process control" not in pg.evaluate("JSON.stringify(JSON.parse(localStorage.getItem('resumeTailor.v1')).result.resume)"))
    pg.click('[data-sg-open="0"]'); pg.fill("#sgIn0", "Tracked control limits in the log script"); pg.click('[data-sg-add="0"]')
    ok("confirming a suggestion offers to update", pg.is_visible("#reviseBtn"))
    pg.click("#reviseBtn"); wait_js(pg, "!document.getElementById('reviseBtn') && JSON.parse(localStorage.getItem('resumeTailor.v1')).result.resume.sections.some(s => JSON.stringify(s).includes('Statistical process control'))", 20000)
    st = json.loads(pg.evaluate("localStorage.getItem('resumeTailor.v1')"))
    ok("confirmed suggestion is worked in and kept in the record", any(f["fact"] == "Tracked control limits in the log script" for f in st["facts"]) and not any(x["item"] == "Statistical process control" for x in st["result"]["suggestions"]))
    ok("the addition isn't flagged as invented", "Statistical process control\" isn't" not in pg.inner_text("#resOut"))
    pg.screenshot(path=os.path.join(HERE, "shot_result.png"))

    # Home: past resumes, skills, experience and details in one place.
    pg.click("#homeLink"); pg.wait_for_selector("#p0:not([hidden])")
    ok("'Resume Tailor' goes home", pg.url.endswith("#home"))
    first = pg.evaluate("(() => { const p = document.getElementById('p0'); return [...p.children].filter(e => e.offsetParent !== null).map(e => e.id || e.className).slice(0, 4); })()")
    ok("home leads with the applications, then the base resume", first == ["home-head", "homeSum", "hres", "hbase"], first)
    ok("the base resume card shows the person's resume and a page thumbnail", "Alex J. Rivera" in pg.inner_text("#hBase") and pg.locator("#hBase .base-thumb .sheet").count() == 1 and "Northfield" in pg.inner_text("#hBase .base-thumb"))
    ok("on a laptop the base resume card is visible without scrolling", pg.evaluate("document.querySelector('.hbase').getBoundingClientRect().top < innerHeight / 2"))
    with pg.expect_download() as d: pg.click("#baseTexHome")
    ok("the base resume downloads as .tex from home", d.value.suggested_filename == "Resume - Rivera, Alex.tex" and "Northfield" in open(d.value.path()).read())
    ok("Home shows the application details to check once", pg.is_checked('#hApp [data-elig="workUS"]') and not pg.is_checked('#hApp [data-elig="license"]') and pg.inner_text("#hAge") == "Age 17", pg.inner_text("#hApp")[:200])
    pg.click('#hBase [data-home-go="1"]'); ok("Edit base resume goes to step 1", pg.is_visible("#p1")); pg.click("#homeLink"); pg.wait_for_selector("#p0:not([hidden])")
    past = pg.inner_text("#pastList")
    ok("home lists the resume just made", "Manufacturing Engineering Intern" in past and "Acme" in past and pg.locator("#pastList .past-row").count() == 1, past)
    srv = pg.evaluate("(async () => (await (await fetch('http://127.0.0.1:8787/api/me/resumes', { headers: { Authorization: 'Bearer ' + localStorage.getItem('resumeTailor.token') } })).json()))()")
    ok("saved resumes are filed under the job and company", pg.inner_text("#pastList .past-main b") == "Manufacturing Engineering Intern" and "at Acme" in past, past)
    ok("the resume is saved to the account without the job posting", len(srv["items"]) == 1 and "job" not in srv["items"][0] and srv["items"][0]["company"] == "Acme", json.dumps(srv)[:200])
    pg.fill("#hSkill", "Soldering"); pg.fill("#hWhere", "ECE lab"); pg.click("#hSkillAdd")
    st = json.loads(pg.evaluate("localStorage.getItem('resumeTailor.v1')"))
    ok("a skill added on home joins the record", any(v["skill"] == "Soldering" and v["where"] == "ECE lab" for v in st["verified"]) and "Soldering" in pg.inner_text("#hSkills"))
    pg.fill('[data-hwhere="Soldering"]', "ECE 211 lab")
    st = json.loads(pg.evaluate("localStorage.getItem('resumeTailor.v1')"))
    ok("where can be edited on home", any(v["skill"] == "Soldering" and v["where"] == "ECE 211 lab" for v in st["verified"]))
    pg.click("#hExpForm summary"); pg.select_option("#hkKind", "other"); pg.fill("#hkHead", "Robotics Club"); pg.fill("#hkSub", "Member"); pg.fill("#hkDate", "2025")
    pg.fill("#hkFacts", "Built a line-following robot"); pg.click("#hkAdd")
    st = json.loads(pg.evaluate("localStorage.getItem('resumeTailor.v1')"))
    ok("experience added on home joins the record", any(b["heading"] == "Robotics Club" for b in st["bank"]) and "Robotics Club" in pg.inner_text("#hExp"))
    pg.click("#hExpForm summary"); pg.click("#hkAdd"); ok("an empty experience form is caught", "Add a name" in pg.inner_text("#s0"))
    pg.click("#hFactForm summary"); pg.select_option("#hFactAbout", label="Robotics Club, Member"); pg.fill("#hFact", "Placed 2nd of 14 teams"); pg.click("#hFactAdd")
    st = json.loads(pg.evaluate("localStorage.getItem('resumeTailor.v1')"))
    ok("a detail added on home joins the record", any(f["about"] == "Robotics Club, Member" and f["fact"] == "Placed 2nd of 14 teams" for f in st["facts"]))
    pg.click("#homeLink"); pg.keyboard.press("2"); ok("home additions show in step 2 too", pg.is_checked('[data-k="Soldering"]') and "Robotics Club" in pg.inner_text("#bankList"))
    pg.keyboard.press("h")
    pg.click("#pastList [data-ren]"); pg.fill("#pastList .ren-form input", "Acme summer internship"); pg.press("#pastList .ren-form input", "Enter"); pg.wait_for_timeout(300)
    srv = pg.evaluate("(async () => (await (await fetch('http://127.0.0.1:8787/api/me/resumes', { headers: { Authorization: 'Bearer ' + localStorage.getItem('resumeTailor.token') } })).json()))()")
    ok("a saved resume can be renamed, and the new name is saved to the account", pg.inner_text("#pastList .past-main b") == "Acme summer internship" and srv["items"][0]["title"] == "Acme summer internship", (pg.inner_text("#pastList"), srv["items"][0].get("title")))
    with pg.expect_download() as d: pg.click("#pastList [data-tex]")
    ok("a past resume downloads as .tex from home", d.value.suggested_filename == "Resume - Rivera, Alex.tex", d.value.suggested_filename)
    pg.click("#pastList [data-open]"); pg.wait_for_selector("#dlTex")
    # Tracking applications: status, date and note, saved to the account.
    pg.click("#homeLink"); pg.wait_for_selector("#p0:not([hidden])")
    row_id = pg.get_attribute("#pastList .past-row", "data-id")
    ok("a new resume starts as not applied yet, with its match count", pg.input_value("#st-" + row_id) == "saved" and "Matches 1 of 1 required" in pg.inner_text("#pastList") and "Cover letter written" in pg.inner_text("#pastList"), pg.inner_text("#pastList")[:300])
    pg.select_option("#st-" + row_id, "applied"); pg.wait_for_timeout(400)
    ok("marking it applied fills in today's date", len(pg.input_value('[data-applied="' + row_id + '"]')) == 10, pg.input_value('[data-applied="' + row_id + '"]'))
    pg.click("#pastList .track-note summary"); pg.fill('[data-note="' + row_id + '"]', "Recruiter: Sam Lee"); pg.wait_for_timeout(1400)
    srv = pg.evaluate("(async () => (await (await fetch('http://127.0.0.1:8787/api/me/resumes', { headers: { Authorization: 'Bearer ' + localStorage.getItem('resumeTailor.token') } })).json()))()")
    ok("status, date and note are saved to the account", srv["items"][0]["status"] == "applied" and len(srv["items"][0]["appliedOn"]) == 10 and srv["items"][0]["note"] == "Recruiter: Sam Lee" and srv["items"][0]["cover"]["paragraphs"], srv["items"][0].get("status"))
    pg.click("#pastList [data-open]"); pg.wait_for_selector("#dlTex")
    ok("opening a past resume shows it in the result step", pg.is_visible("#p4") and "Statistical process control" in pg.inner_text("#sheet") + pg.evaluate("JSON.stringify(JSON.parse(localStorage.getItem('resumeTailor.v1')).result.resume)"))

    # The per-minute limit on Claude calls (10 a minute per person) is real here too; let its window pass.
    pg.wait_for_timeout(61000)
    # Quota: limit is 2 tailored resumes; trim doesn't count.
    pg.click("#acctBtn"); ok("usage counted (tailor yes, trim no)", "1 of 2" in pg.inner_text("#acctBody"), pg.inner_text("#acctBody")); pg.click("#acctClose")
    # The second run is a general resume (no posting): it reaches a finished result and counts toward the limit.
    pg.keyboard.press("3"); pg.click("#general"); pg.wait_for_selector("#dlTex", timeout=20000)
    ok("a general resume reaches a finished result", pg.is_visible("#p4") and pg.inner_text("#h4") == "General resume" and pg.locator("#dlPdf").count() == 1, pg.inner_text("#h4"))
    pg.keyboard.press("3"); pg.click("#general"); wait_status(pg, "s3", "You've used this month")
    ok("monthly limit enforced with reset date", "reset on" in pg.inner_text("#s3"), pg.inner_text("#s3"))

    import urllib.request, urllib.error, time as _t

    # Export includes the remembered profile.
    pg.wait_for_timeout(1200)  # let the debounced profile save finish
    pg.click("#acctBtn")
    with pg.expect_download() as d: pg.click("#exportBtn")
    data = json.load(open(d.value.path()))
    ok("export has profile with experience and details", data["profile"] and data["profile"]["experienceBank"][0]["heading"] == "Wind Tunnel Rig" and len(data["profile"]["confirmedDetails"]) == 3 and len(data["savedResumes"]) >= 1, json.dumps(data["profile"])[:600])
    pg.click("#acctClose")

    # Remembered on a new device.
    ctx2, pg2 = page_for(b, 390, 844)
    # A detail ticked while signed out (stored in this browser) must not push an empty profile over the saved one.
    pg2.goto(SITE); pg2.evaluate("localStorage.clear(); localStorage.setItem('resumeTailor.v1', JSON.stringify({ elig: { license: true }, profileAt: Date.now() }))"); pg2.reload(); pg2.wait_for_timeout(500)
    sign_in(pg2); pg2.wait_for_timeout(800)
    st = json.loads(pg2.evaluate("localStorage.getItem('resumeTailor.v1')"))
    ok("signing in after ticking a detail keeps the saved resume", bool(st.get("resume")) and len(st.get("verified", [])) > 0)
    pg2.keyboard.press("h"); pg2.wait_for_selector("#p0:not([hidden])")
    ok("application details follow the user to a new device", st.get("elig", {}).get("workUS") is True and bool(st.get("elig", {}).get("birth")), st.get("elig"))
    ok("past resumes follow the user to a new device", pg2.locator("#pastList .past-row").count() >= 1 and "Acme" in pg2.inner_text("#pastList"), pg2.inner_text("#pastList")[:200])
    n_before = pg2.locator("#pastList .past-row").count()
    pg2.click("#pastList [data-del]"); ok("delete asks for a second press", "Press again" in pg2.inner_text("#pastList"))
    pg2.click("#pastList [data-del]"); pg2.wait_for_timeout(400)
    srv2 = pg2.evaluate("(async () => (await (await fetch('http://127.0.0.1:8787/api/me/resumes', { headers: { Authorization: 'Bearer ' + localStorage.getItem('resumeTailor.token') } })).json()))()")
    ok("deleting a past resume removes it everywhere", pg2.locator("#pastList .past-row").count() == n_before - 1 and len(srv2["items"]) == n_before - 1, (n_before, len(srv2["items"])))
    pg2.keyboard.press("2")
    ok("profile follows the user to a new device", st["resume"] and st["resume"]["name"] == "Alex J. Rivera" and st["bank"][0]["heading"] == "Wind Tunnel Rig" and any(v["skill"] == "Teamwork" for v in st["verified"]), [v["skill"] for v in st["verified"]])
    pg2.keyboard.press("2"); pg2.screenshot(path=os.path.join(HERE, "shot_phone_record.png"), full_page=True)

    # Clear my saved data: wipes this browser and the account's copy; the account itself stays.
    pg2.keyboard.press("h"); pg2.wait_for_selector("#p0:not([hidden])")
    ok("home has a visible Clear my saved data button", pg2.is_visible("#clearSaved") and "on your account" in pg2.inner_text("#dataHint"), pg2.inner_text("#dataHint"))
    pg2.click("#clearSaved"); ok("clearing asks for a second press", "Press again" in pg2.inner_text("#clearSaved"))
    pg2.click("#clearSaved"); wait_js(pg2, "!document.getElementById('p1').hidden")
    srv3 = pg2.evaluate("(async () => (await (await fetch('http://127.0.0.1:8787/api/me/resumes', { headers: { Authorization: 'Bearer ' + localStorage.getItem('resumeTailor.token') } })).json()))()"); dat3 = pg2.evaluate("(async () => (await (await fetch('http://127.0.0.1:8787/api/me/data', { headers: { Authorization: 'Bearer ' + localStorage.getItem('resumeTailor.token') } })).json()))()")
    st3 = json.loads(pg2.evaluate("localStorage.getItem('resumeTailor.v1') || '{}'"))
    ok("clearing deletes saved resumes and the record from the account", srv3["items"] == [] and dat3["resume"] is None and dat3["verified"] == [], (srv3, dat3))
    ok("clearing deletes them from this browser too", not st3.get("resume") and not st3.get("history"), st3.get("history"))
    ok("clearing keeps the account signed in", pg2.inner_text("#acctBtn") == "Alex")
    pg2.reload(); pg2.wait_for_timeout(1200)
    st3 = json.loads(pg2.evaluate("localStorage.getItem('resumeTailor.v1') || '{}'"))
    ok("cleared data doesn't come back after a reload", not st3.get("resume") and not st3.get("history"))

    # Turning off remember deletes server copy; delete account works.
    pg2.click("#acctBtn"); pg2.uncheck("#cloudSave"); pg2.wait_for_timeout(500)
    with pg2.expect_download() as d: pg2.click("#exportBtn")
    exp = json.load(open(d.value.path())); ok("turning off remember deletes saved profile and resumes", exp["profile"] is None and exp["savedResumes"] == [])
    pg2.click("#deleteBtn"); pg2.click("#deleteBtn"); wait_js(pg2, "document.getElementById('acctBtn').textContent === 'Sign in'")
    ok("account deleted and signed out", True)
    pg.reload(); pg.wait_for_timeout(800)
    ok("other device's session ends after deletion", pg.inner_text("#acctBtn") == "Sign in")

    # Email sign-in: make an account with just an email and a code.
    ctx4, pg4 = page_for(b, 390, 844)
    pg4.goto(SITE); pg4.evaluate("localStorage.clear()"); pg4.reload(); pg4.wait_for_selector("#emailIn", timeout=10000)
    ok("sign-in offers email first, then Google", pg4.is_visible("#emailIn") and "Continue with Google" in pg4.inner_text("#acctBody"))
    ok("sign-in says the minimum age", "16 or older" in pg4.inner_text("#acctBody"))
    rq = urllib.request.Request(API + "/auth/email/start", data=json.dumps({"email": "bot@example.com"}).encode(), headers={"Content-Type": "application/json", "Origin": "http://localhost:8000"}, method="POST")
    try: urllib.request.urlopen(rq); bot = (200, "")
    except urllib.error.HTTPError as e: bot = (e.code, json.loads(e.read()).get("error"))
    ok("a sign-in code isn't sent without passing the bot check", bot == (403, "bot_check"), bot)
    pg4.fill("#emailIn", "not-an-email"); pg4.click("#emailSend")
    ok("bad email address is caught", "full email address" in pg4.inner_text("#emailMsg"))
    pg4.fill("#emailIn", "Admin@Example.com"); pg4.click("#emailSend"); pg4.wait_for_selector("#codeIn", timeout=10000)
    ok("code screen names the address", "Admin@Example.com" in pg4.inner_text("#acctBody"))
    code = urllib.request.urlopen("http://127.0.0.1:9400/last?to=admin@example.com").read().decode()
    ok("code email sent (lowercased address)", len(code) == 6)
    wrong = "000000" if code != "000000" else "111111"
    pg4.fill("#codeIn", wrong); wait_js(pg4, "document.getElementById('emailMsg').textContent.includes('left')")
    ok("wrong code says how many tries are left", "4 tries left" in pg4.inner_text("#emailMsg"), pg4.inner_text("#emailMsg"))
    pg4.click("#codeResend"); wait_js(pg4, "/Wait \\d+ seconds/.test(document.getElementById('emailMsg').textContent)")
    ok("resending too soon is refused with a wait time", True)
    pg4.fill("#codeIn", code); wait_js(pg4, "document.getElementById('acctBtn').textContent !== 'Sign in'", timeout=10000)
    ok("a new email account is asked for a name before anything else", pg4.is_visible("#nameIn") and pg4.is_visible("#acct"))
    ok("sign-up says why it asks for a birthday", "used only to warn you" in pg4.inner_text("#birthWhy") and "never put on a resume" in pg4.inner_text("#birthWhy").lower())
    pg4.fill("#nameIn", "Morgan Lee"); pg4.click("#nameSave"); wait_js(pg4, "/birthday/.test(document.getElementById('nameMsg').textContent)", 5000)
    ok("sign-up needs a birthday", "Add your birthday" in pg4.inner_text("#nameMsg"))
    pg4.fill("#nameBirth", "%d-01-01" % (_dt.date.today().year - 14)); pg4.click("#nameSave"); wait_js(pg4, "/16 or older/.test(document.getElementById('nameMsg').textContent)", 5000)
    ok("sign-up refuses a birthday under the Terms' minimum age", "16 or older" in pg4.inner_text("#nameMsg") and pg4.is_visible("#nameIn"))
    pg4.fill("#nameBirth", "2004-05-06")
    for bad, want in [("x", "in letters"), ("Alex99", "in letters"), ("www.spam.com", "in letters"), ("Big Fuck", "isn't allowed"), ("Admin", "isn't allowed")]:
        pg4.fill("#nameIn", bad); pg4.click("#nameSave"); wait_js(pg4, "/letters|allowed/.test(document.getElementById('nameMsg').textContent)", 5000)
        ok("bad name refused: " + bad, want in pg4.inner_text("#nameMsg"), pg4.inner_text("#nameMsg"))
        pg4.evaluate("document.getElementById('nameMsg').textContent = ''")
    pg4.fill("#nameIn", "  Morgan   Lee "); pg4.click("#nameSave"); wait_js(pg4, "document.getElementById('acctBtn').textContent === 'Morgan'", 5000)
    ok("the birthday is kept as application details", pg4.evaluate("JSON.parse(localStorage.getItem('resumeTailor.v1')).elig.birth") == "2004-05-06")
    ok("signed in with an email code once the name is saved", not pg4.is_visible("#acct"))
    tok4 = pg4.evaluate("localStorage.getItem('resumeTailor.token')")
    def patch_name(nm):
        rq = urllib.request.Request(API + "/api/me", data=json.dumps({"name": nm}).encode(), headers={"Content-Type": "application/json", "Authorization": "Bearer " + tok4, "Origin": "http://localhost:8000"}, method="PATCH")
        try: urllib.request.urlopen(rq); return 200, ""
        except urllib.error.HTTPError as e: return e.code, json.loads(e.read()).get("error")
    ok("the bot check passed for a real sign-in", "TURNSTILE pass" in open(os.path.join(HERE, "calls.log")).read())
    # Report a problem: the developer gets it; the person never sees the developer's address.
    pg4.click("#reportOpen"); ok("Report a problem opens", pg4.is_visible("#reportDlg") and "dev@example.com" not in pg4.content())
    pg4.fill("#repText", "Hi"); pg4.click("#repSend"); ok("a too-short report is caught", "at least a sentence" in pg4.inner_text("#repOut"))
    pg4.fill("#repText", "The PDF preview stays blank on my phone after tailoring."); pg4.fill("#repEmail", "morgan@example.com"); pg4.click("#repSend")
    wait_js(pg4, "document.getElementById('repOut').textContent.startsWith('Thanks')", 10000)
    mail = urllib.request.urlopen("http://127.0.0.1:9400/last?to=dev@example.com").read().decode()
    ok("the report is emailed to the developer with the details", "Problem report" in mail and "PDF preview stays blank" in mail and "Reply to: morgan@example.com" in mail and "Step " in mail, mail[:300])
    pg4.click("#reportClose")
    rq = urllib.request.Request(API + "/api/report", data=json.dumps({"message": "Spam spam spam spam spam"}).encode(), headers={"Content-Type": "application/json", "Origin": "http://localhost:8000"}, method="POST")
    try: urllib.request.urlopen(rq); bot = (200, "")
    except urllib.error.HTTPError as e: bot = (e.code, json.loads(e.read()).get("error"))
    ok("a report isn't accepted without passing the bot check", bot == (403, "bot_check"), bot)
    # Claude's credit runs out: the developer gets an email; the person sees only "try again later".
    urllib.request.urlopen("http://127.0.0.1:9100/credit-out").read()
    pg4.click('[data-go="1"]') if pg4.is_enabled('[data-go="1"]') else None
    pg4.click("#pasteBox summary"); pg4.fill("#paste", TEXT); pg4.click("#read"); wait_js(pg4, "document.getElementById('s1').textContent.includes('available')", 20000)
    ok("the person sees a plain message, not the error", pg4.inner_text("#s1") == "Claude isn't available right now. Try again later.", pg4.inner_text("#s1"))
    mail = urllib.request.urlopen("http://127.0.0.1:9400/last?to=dev@example.com").read().decode()
    ok("the developer is emailed that the credit ran out", "Claude credit ran out" in mail, mail[:200])
    ok("the server refuses bad names even without the page", patch_name("<b>hi</b>") == (400, "name_invalid") and patch_name("Shit Head") == (400, "name_not_allowed"), (patch_name("<b>hi</b>"), patch_name("Shit Head")))
    pg4.click("#acctBtn"); body4 = pg4.inner_text("#acctBody")
    ok("email account shows its sign-in method and admin link", "Signs in with Email code" in body4 and pg4.locator("#acctBody a[href='admin.html']").count() == 1, body4)
    r = urllib.request.Request(API + "/auth/email/verify", data=json.dumps({"email": "admin@example.com", "code": code}).encode(), headers={"Content-Type": "application/json", "Origin": "http://localhost:8000"}, method="POST")
    try: urllib.request.urlopen(r); reused = True
    except urllib.error.HTTPError as e: reused = e.code != 400
    ok("a used code can't be used again", not reused)

    # Stay anonymous: a real account with an AdjectiveAnimal name, remembered in this browser.
    rq = urllib.request.Request(API + "/auth/anonymous", data=b"{}", headers={"Content-Type": "application/json", "Origin": "http://localhost:8000"}, method="POST")
    try: urllib.request.urlopen(rq); bot = (200, "")
    except urllib.error.HTTPError as e: bot = (e.code, json.loads(e.read()).get("error"))
    ok("an anonymous account isn't made without passing the bot check", bot == (403, "bot_check"), bot)
    ctx5, pg5 = page_for(b, 390, 844)
    pg5.goto(SITE); pg5.evaluate("localStorage.clear()"); pg5.reload(); pg5.wait_for_selector("#anonGo", timeout=10000)
    pg5.click("#anonGo"); wait_js(pg5, "/^[A-Z][a-z]+[A-Z][a-z]+$/.test(document.getElementById('acctBtn').textContent)", 15000)
    anon_name = pg5.inner_text("#acctBtn")
    ok("Stay anonymous signs in with an AdjectiveAnimal name", bool(re.match(r"^[A-Z][a-z]+[A-Z][a-z]+$", anon_name)), anon_name)
    pg5.wait_for_selector("#acctBirth", state="visible", timeout=5000)
    ok("an anonymous account is asked for a birthday too, and told it's tied to this browser", "no way back in" in pg5.inner_text("#acctBody") and "anonymous" in pg5.inner_text("#acctBody"))
    pg5.keyboard.press("Escape"); pg5.reload(); pg5.wait_for_timeout(800)
    ok("an anonymous account is remembered: no sign-in on the next visit", not pg5.is_visible("#acct") and pg5.inner_text("#acctBtn") == anon_name)
    pg5.click("#acctBtn"); pg5.click("#logoutBtn")
    ok("signing out of an anonymous account asks for a second press", pg5.is_visible("#acct") and "can't sign back in" in pg5.inner_text("#logoutBtn"))
    pg5.click("#logoutBtn"); pg5.wait_for_timeout(500)
    ok("after signing out, sign-in opens again and can't be closed", pg5.is_visible("#anonGo") and not pg5.is_visible("#acctClose"))
    ctx5.close()

    # Admin page: sign in with Google using the same email; it reaches the same account.
    urllib.request.urlopen("http://127.0.0.1:9300/as-admin").read()
    ctx3, pg3 = page_for(b, 1280, 900)
    pg3.goto(SITE); pg3.evaluate("localStorage.clear()"); pg3.reload(); pg3.wait_for_timeout(500)
    sign_in(pg3); pg3.click("#acctBtn")
    ok("Google with the same email joins the email account", "Signs in with Email code, Google" in pg3.inner_text("#acctBody"), pg3.inner_text("#acctBody"))
    ok("admin link shows for admins", pg3.locator("#acctBody a[href='admin.html']").count() == 1)
    pg3.goto(SITE + "admin.html"); pg3.wait_for_selector("#tiles .tile", timeout=10000)
    ev = pg3.inner_text("#events")
    ok("admin overview shows anonymous counts", "tailor" in ev and "quota_exceeded" in ev, ev[:300])
    pg3.wait_for_selector("#users .person", timeout=10000)  # the people list loads separately from the tiles
    ok("admin lists people", "admin@example.com" in pg3.inner_text("#users"))
    ok("admin sees the name the person typed", "Morgan Lee" in pg3.inner_text("#users"), pg3.inner_text("#users")[:200])
    ok("one account, not two, for the same email", pg3.inner_text("#users").lower().count("admin@example.com") == 1, pg3.inner_text("#users")[:300])
    before = pg3.locator("#users .person").first.locator("button[data-act='plan']").inner_text()
    pg3.locator("#users .person").first.locator("button[data-act='plan']").click(); _t.sleep(0.8)
    after = pg3.locator("#users .person").first.locator("button[data-act='plan']").inner_text()
    ok("admin can change a plan", before != after and {before, after} == {"Make free", "Make unlimited"}, (before, after))
    ok("admin shows saved resumes, not websites", "Saved resumes" in pg3.inner_text("#tiles") and "site" not in pg3.inner_text("#tiles").lower())
    pg3.click("button[data-act='clearname']"); pg3.click("button[data-act='clearname']"); _t.sleep(0.8)
    ok("admin can clear a bad name", "No name yet" in pg3.inner_text("#users"), pg3.inner_text("#users")[:200])
    ok("admin lists problem reports", "PDF preview stays blank" in pg3.inner_text("#reports") and "New" in pg3.inner_text("#reports"))
    pg3.click("#reports [data-rstatus='done']"); _t.sleep(0.6)
    ok("admin can mark a report done", pg3.inner_text("#reports").startswith("Done"), pg3.inner_text("#reports")[:80])
    rq = urllib.request.Request(API + "/api/claude", data=json.dumps({"task": "skills", "data": {"major": "x"}}).encode(), headers={"Content-Type": "application/json", "Authorization": "Bearer " + pg3.evaluate("localStorage.getItem('resumeTailor.token')"), "Origin": "http://localhost:8000"}, method="POST")
    try: urllib.request.urlopen(rq); code3 = (200, "")
    except urllib.error.HTTPError as e: code3 = (e.code, json.loads(e.read()).get("error"))
    ok("Claude isn't used until the account has a name", code3 == (403, "name_required"), code3)
    pg3.goto(SITE); pg3.wait_for_timeout(1200)
    ok("a person without a name is asked for it when they come back", pg3.is_visible("#nameIn"))
    pg3.goto(SITE + "admin.html"); pg3.wait_for_selector("#users .person", timeout=10000)
    pg3.click("button[data-act='delete']"); pg3.click("button[data-act='delete']"); _t.sleep(0.6)
    ok("admin can't delete their own account", "can't delete your own" in pg3.inner_text("#sbMsg"))
    b.close()

# 4xx responses above are expected ones (sign-in needed, limits, the blocked self-delete, a 422 for a resume too long to fit), and so is the one 502 from
# the credit test; real script errors still fail the run.
real_errors = [e for e in errors if not ("Failed to load resource" in e and any(c in e for c in ["400", "401", "403", "422", "429", "502"])) and "ERR_FAILED" not in e]
ok("no script errors", not real_errors, real_errors[:3])
fails = [r for r in results if not r[1]]
print(f"\n{len(results) - len(fails)}/{len(results)} passed")
sys.exit(1 if fails else 0)
