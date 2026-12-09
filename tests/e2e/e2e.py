"""End-to-end run of the whole site against local mocks.
Start first: node tests/e2e/mocks.mjs ; cd docs && python3 -m http.server 8000 ; cd worker && npx wrangler dev --port 8787
(copy tests/e2e/dev.vars.example to worker/.dev.vars and run `npx wrangler d1 migrations apply resume-tailor --local` once).
Run: python3 tests/e2e/e2e.py   (set PDFJS_DIR to a local pdfjs-dist/build folder if cdnjs is unreachable)"""
import os, json, sys, zipfile, io, urllib.request, urllib.error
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

def page_for(browser, w, h):
    ctx = browser.new_context(viewport={"width": w, "height": h}, accept_downloads=True)
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "favicon" not in m.text else None)
    pg.on("response", lambda r: print("  http", r.status, r.request.method, r.url) if r.status >= 400 else None)
    if PDFJS: pg.route("**/cdnjs.cloudflare.com/ajax/libs/pdf.js/**", lambda r: r.fulfill(path=os.path.join(PDFJS, r.request.url.split("/")[-1]), content_type="application/javascript"))
    pg.add_init_script(f"window.RT_API_BASE='{API}'")
    return ctx, pg

def sign_in(pg):
    pg.click("#acctBtn"); pg.click("#acctBody a.btn")  # Sign in with Google (mock)
    pg.wait_for_url(SITE + "**", timeout=15000)
    wait_js(pg, "(() => { const b = document.getElementById('acctBtn'); return b && b.textContent && b.textContent !== 'Sign in'; })()", timeout=15000)

def wait_status(pg, sid, starts, timeout=30000):
    wait_js(pg, f"document.getElementById('{sid}').textContent.startsWith({json.dumps(starts)})", timeout=timeout)

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx, pg = page_for(b, 1440, 950)
    urllib.request.urlopen("http://127.0.0.1:9300/reset").read()
    pg.goto(SITE); pg.evaluate("localStorage.clear()"); pg.reload(); pg.wait_for_timeout(600)

    # Signed out: Claude steps ask you to sign in.
    pg.click("#pasteBox summary"); pg.fill("#paste", TEXT); pg.fill("#major", "Mechanical Engineering")
    pg.click("#read"); pg.wait_for_timeout(300)
    ok("signed-out read asks to sign in", "Sign in" in pg.inner_text("#s1") and pg.is_visible("#acct"))
    ok("sign-in shows terms and privacy consent", "Terms" in pg.inner_text("#acctBody") and "Privacy" in pg.inner_text("#acctBody"))
    pg.click("#acctClose")

    sign_in(pg)
    ok("signed in through OAuth with PKCE", pg.inner_text("#acctBtn") == "Alex")
    pg.click("#acctBtn"); body = pg.inner_text("#acctBody")
    ok("account shows usage and remember-profile on by default", "0 of 2" in body and pg.is_checked("#cloudSave"), body)
    pg.click("#acctClose")

    # Step 1
    pg.click("#read"); pg.wait_for_selector("#fixBox:not([hidden])", timeout=20000)
    ok("extraction check: faithful copy has no mismatches", pg.inner_text("#s1").startswith("Done. Every fact matched"), pg.inner_text("#s1"))
    pg.fill("#fix", "Add my middle initial J."); pg.click("#fixBtn"); wait_status(pg, "s1", "Fixed")
    ok("fix applied and flagged against the PDF", "Alex J. Rivera" in pg.inner_text("#readChecks"), pg.inner_text("#readChecks")[:120])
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
    ok("base resume PDF downloads", d.value.suggested_filename.endswith("_Resume.pdf"))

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
    gtxt = pg.inner_text("#gapOut")
    ok("things Claude wrongly called missing are moved to matched", "moved them to matched" in gtxt and "Python programming: Skills (Tools)" in gtxt and "Excel: Skills (Tools)" in gtxt, gtxt[:600])
    ok("only real questions are asked", pg.locator("[data-yn]").count() == 2)
    pg.click('[data-yn="0"][data-v="1"]')
    ok("saying where is optional when confirming", pg.is_enabled("#tailor"))
    pg.fill('[data-aev="0"]', "Solar Cart team")
    pg.fill('[data-strong="0"]', "It flagged about 6 hours of downtime a week")
    pg.click("#tailor"); pg.wait_for_selector("#dlTex", timeout=20000)

    # Step 4: result
    out = pg.inner_text("#resOut")
    ok("check flags posting-only tool and invented number", '"Tableau" comes from the job posting' in out and 'isn\'t in your resume' in out, out[:400])
    ok("unverified skill removed automatically", "Kubernetes" in out and "removed automatically" in out.lower())
    ok("experience-bank entry allowed onto resume", "Wind Tunnel Rig" in pg.evaluate("JSON.stringify(JSON.parse(localStorage.getItem('resumeTailor.v1')).result.resume)"))
    ok("confirmed detail saved to record", "6 hours" in pg.evaluate("localStorage.getItem('resumeTailor.v1')"))
    # Side-by-side compare
    pg.click("#cmpBtn"); pg.wait_for_selector("#cmp[open]")
    right, left = pg.inner_html("#cmpRight"), pg.inner_html("#cmpLeft")
    ok("compare shows both versions side by side", pg.is_visible("#cmpLeft") and pg.is_visible("#cmpRight"))
    ok("compare marks new words and the added entry", "<ins>" in right and "Added from your record" in right, right[:300])
    ok("compare summary counts the changes", "reworded" in pg.inner_text("#cmpSum") or "new bullet" in pg.inner_text("#cmpSum"), pg.inner_text("#cmpSum"))
    ok("compare lists Claude's notes", "Moved Northfield first" in pg.text_content("#cmpWhy"))
    pg.screenshot(path=os.path.join(HERE, "shot_compare.png"))
    pg.keyboard.press("Escape"); ok("compare closes with Escape", not pg.is_visible("#cmp"))

    wait_js(pg, "document.getElementById('fit').textContent.startsWith('Compiled')", timeout=30000)
    ok("long version compiles past one page and offers trim", "pages" in pg.inner_text("#fit") and pg.is_visible("#trimBtn"), pg.inner_text("#fit"))
    pg.click("#showFlags"); ok("flagged words highlighted", pg.locator("#sheet mark.flag").count() > 0)
    pg.click("#trimBtn"); wait_js(pg, "document.getElementById('fit').textContent==='Compiled PDF: fits on one page.'", timeout=30000)
    ok("trim brings it to one page", True)
    pg.click("#editRes"); pg.wait_for_selector("#resEditor textarea")
    ok("tailored editor locks names, titles and dates", pg.locator('#resEditor input[data-f="heading"]').count() == 0)
    pg.locator('#resEditor textarea[data-f="bullet"]').first.fill("Packaged the log-cleaning script with Docker for the quality team")
    ok("edits mark the PDF out of date", pg.is_visible("#applyEdits") and pg.is_disabled("#dlPdf"))
    pg.click("#applyEdits"); wait_js(pg, "document.getElementById('fit').textContent.startsWith('Compiled')", 30000)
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
    past = pg.inner_text("#pastList")
    ok("home lists the resume just made", "Manufacturing Engineering Intern" in past and "Acme" in past and pg.locator("#pastList .past-row").count() == 1, past)
    srv = pg.evaluate("(async () => (await (await fetch('http://127.0.0.1:8787/api/me/resumes', { headers: { Authorization: 'Bearer ' + localStorage.getItem('resumeTailor.token') } })).json()))()")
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
    with pg.expect_download() as d: pg.click("#pastList [data-tex]")
    ok("a past resume downloads as .tex from home", d.value.suggested_filename.endswith("_Acme.tex"), d.value.suggested_filename)
    pg.click("#pastList [data-open]"); pg.wait_for_selector("#dlTex")
    ok("opening a past resume shows it in the result step", pg.is_visible("#p4") and "Statistical process control" in pg.inner_text("#sheet") + pg.evaluate("JSON.stringify(JSON.parse(localStorage.getItem('resumeTailor.v1')).result.resume)"))

    # Quota: limit is 2 tailored resumes; trim doesn't count.
    pg.click("#acctBtn"); ok("usage counted (tailor yes, trim no)", "1 of 2" in pg.inner_text("#acctBody"), pg.inner_text("#acctBody")); pg.click("#acctClose")
    pg.keyboard.press("3"); pg.click("#tailor"); pg.wait_for_selector("#dlTex", timeout=20000)
    pg.keyboard.press("3"); pg.click("#tailor"); wait_status(pg, "s3", "You've used this month")
    ok("monthly limit enforced with reset date", "reset on" in pg.inner_text("#s3"), pg.inner_text("#s3"))

    # Step 5: website
    import subprocess, urllib.request, urllib.error, time as _t
    def d1(sql):
        subprocess.run(["npx", "wrangler", "d1", "execute", "resume-tailor", "--local", "--command", sql], cwd=os.path.join(HERE, "..", "..", "worker"), capture_output=True, check=True)
    def fetch(url):
        try:
            with urllib.request.urlopen(url) as r: return r.status, r.read().decode(), dict(r.headers)
        except urllib.error.HTTPError as e: return e.code, e.read().decode(), dict(e.headers)
    pg.click('[data-go="5"]'); pg.fill("#siteFocus", "manufacturing internships"); pg.click("#makeSite")
    wait_status(pg, "s5", "Your site is ready")
    fr = pg.frame_locator("#sitev")
    ok("website preview renders with Claude's theme pick", "Alex J. Rivera" in fr.locator("h1").inner_text() and pg.is_checked('input[name="theme"][value="blueprint"]'))
    fr.locator(".spec button").first.click(); _t.sleep(0.3)
    ok("blueprint interaction works in preview (skill filter)", "used in" in fr.locator("#sel").inner_text(), fr.locator("#sel").inner_text())
    pg.check('input[name="theme"][value="transit"]'); _t.sleep(0.4)
    fr = pg.frame_locator("#sitev"); fr.locator(".stop > button").nth(1).click(); _t.sleep(0.2)
    ok("transit interaction works in preview (open a stop)", fr.locator(".stop > button").nth(1).get_attribute("aria-expanded") == "true")
    for th in ["cards", "notebook", "years"]:
        pg.check('input[name="theme"][value="' + th + '"]'); _t.sleep(0.3)
        ok("theme " + th + " renders", "Alex J. Rivera" in pg.frame_locator("#sitev").locator("h1").inner_text())
    pg.frame_locator("#sitev").locator("#yr").fill("2025"); _t.sleep(0.2)
    ok("years slider filters by year", "2025" in pg.frame_locator("#sitev").locator("#cnt").inner_text())
    ok("phone hidden on the site by default", "(555) 010-2030" not in pg.frame_locator("#sitev").locator("body").inner_text())
    pg.click('#sitebox [data-size="desktop"]'); _t.sleep(0.2)
    ok("preview can show the site at computer width", pg.evaluate("document.getElementById('sitev').style.width") == "1280px" and pg.frame_locator("#sitev").locator("body").evaluate("b => innerWidth") == 1280)
    pg.click('#sitebox [data-size="phone"]'); _t.sleep(0.2)
    ok("preview can show the site at phone width", pg.frame_locator("#sitev").locator("body").evaluate("b => innerWidth") == 390)
    box = pg.evaluate("(() => { const s = document.getElementById('siteStage').getBoundingClientRect(), f = document.getElementById('sitev').getBoundingClientRect(); return [s.left, s.right, f.left, f.right]; })()")
    ok("scaled preview fits inside its column", box[2] >= box[0] - 1 and box[3] <= box[1] + 1, box)
    with pg.context.expect_page() as newp: pg.click("#siteFull")
    full = newp.value; full.wait_for_load_state()
    ok("Open full size shows the whole site in a new tab", "Alex J. Rivera" in full.locator("h1").inner_text()); full.close()
    ok("not subscribed: price shown, no publish", "$5 a year" in pg.inner_text("#siteOut") and pg.locator("#pubSite").count() == 0)
    pg.screenshot(path=os.path.join(HERE, "shot_site.png"))

    # Subscribe (by hand, as payments aren't built), publish, and check the live site updates with the record.
    d1("UPDATE users SET site_until = " + str(int(_t.time() * 1000) + 365 * 86400000))
    pg.click('[data-go="4"]'); pg.click('[data-go="5"]'); pg.wait_for_selector("#pubSite", timeout=10000)
    pg.check('input[name="theme"][value="transit"]'); _t.sleep(0.3)
    pg.click("#pubSite"); pg.wait_for_selector(".siteurl", timeout=10000)
    url = pg.get_attribute(".siteurl", "href")
    code, html, hdrs = fetch(url)
    ok("published site is live at its link with a strict CSP", code == 200 and "Alex J. Rivera" in html and "script-src 'sha256-" in hdrs.get("Content-Security-Policy", ""), url)
    pg.click('[data-go="2"]'); pg.click("#bankForm summary"); pg.fill("#bkHead", "Robotics Club"); pg.fill("#bkSub", "Member"); pg.fill("#bkDate", "2025"); pg.fill("#bkFacts", "Built a line-following robot"); pg.click("#bkAdd"); _t.sleep(1.6)
    ok("live site updates when the record changes", "Robotics Club" in fetch(url)[1])
    d1("UPDATE users SET site_until = 1")
    pg.fill("#bkHead", "Chess Club") if pg.is_visible("#bkHead") else (pg.click("#bankForm summary"), pg.fill("#bkHead", "Chess Club"))
    pg.fill("#bkFacts", "Organized weekly games"); pg.click("#bkAdd"); _t.sleep(1.6)
    body = fetch(url)[1]
    ok("after a lapse the site stays up but stops updating", "Robotics Club" in body and "Chess Club" not in body)
    d1("UPDATE users SET site_until = " + str(int(_t.time() * 1000) + 365 * 86400000))

    # Export includes the remembered profile.
    pg.wait_for_timeout(1200)  # let the debounced profile save finish
    pg.click("#acctBtn")
    with pg.expect_download() as d: pg.click("#exportBtn")
    data = json.load(open(d.value.path()))
    ok("export has profile with experience and details", data["profile"] and data["profile"]["experienceBank"][0]["heading"] == "Wind Tunnel Rig" and len(data["profile"]["confirmedDetails"]) == 3 and len(data["savedResumes"]) >= 1, json.dumps(data["profile"])[:600])
    pg.click("#acctClose")

    # Remembered on a new device.
    ctx2, pg2 = page_for(b, 390, 844)
    pg2.goto(SITE); pg2.evaluate("localStorage.clear()"); pg2.reload(); pg2.wait_for_timeout(500)
    sign_in(pg2); pg2.wait_for_timeout(800)
    st = json.loads(pg2.evaluate("localStorage.getItem('resumeTailor.v1')"))
    pg2.keyboard.press("h"); pg2.wait_for_selector("#p0:not([hidden])")
    ok("past resumes follow the user to a new device", pg2.locator("#pastList .past-row").count() >= 1 and "Acme" in pg2.inner_text("#pastList"), pg2.inner_text("#pastList")[:200])
    n_before = pg2.locator("#pastList .past-row").count()
    pg2.click("#pastList [data-del]"); ok("delete asks for a second press", "Press again" in pg2.inner_text("#pastList"))
    pg2.click("#pastList [data-del]"); pg2.wait_for_timeout(400)
    srv2 = pg2.evaluate("(async () => (await (await fetch('http://127.0.0.1:8787/api/me/resumes', { headers: { Authorization: 'Bearer ' + localStorage.getItem('resumeTailor.token') } })).json()))()")
    ok("deleting a past resume removes it everywhere", pg2.locator("#pastList .past-row").count() == n_before - 1 and len(srv2["items"]) == n_before - 1, (n_before, len(srv2["items"])))
    pg2.keyboard.press("2")
    ok("profile follows the user to a new device", st["resume"] and st["resume"]["name"] == "Alex J. Rivera" and st["bank"][0]["heading"] == "Wind Tunnel Rig" and any(v["skill"] == "Teamwork" for v in st["verified"]), [v["skill"] for v in st["verified"]])
    pg2.keyboard.press("2"); pg2.screenshot(path=os.path.join(HERE, "shot_phone_record.png"), full_page=True)

    # Turning off remember deletes server copy; delete account works.
    pg2.click("#acctBtn"); pg2.uncheck("#cloudSave"); pg2.wait_for_timeout(500)
    with pg2.expect_download() as d: pg2.click("#exportBtn")
    exp = json.load(open(d.value.path())); ok("turning off remember deletes saved profile and resumes", exp["profile"] is None and exp["savedResumes"] == [])
    ok("turning off remember takes the site down", fetch(url)[0] == 404)
    pg2.click("#deleteBtn"); pg2.click("#deleteBtn"); wait_js(pg2, "document.getElementById('acctBtn').textContent === 'Sign in'")
    ok("account deleted and signed out", True)
    pg.reload(); pg.wait_for_timeout(800)
    ok("other device's session ends after deletion", pg.inner_text("#acctBtn") == "Sign in")

    # Email sign-in: make an account with just an email and a code.
    ctx4, pg4 = page_for(b, 390, 844)
    pg4.goto(SITE); pg4.evaluate("localStorage.clear()"); pg4.reload(); pg4.wait_for_timeout(500)
    pg4.click("#acctBtn")
    ok("sign-in offers email first, then Google", pg4.is_visible("#emailIn") and "Continue with Google" in pg4.inner_text("#acctBody"))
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
    ok("signed in with an email code", not pg4.is_visible("#acct"))
    pg4.click("#acctBtn"); body4 = pg4.inner_text("#acctBody")
    ok("email account shows its sign-in method and admin link", "Signs in with Email code" in body4 and pg4.locator("#acctBody a[href='admin.html']").count() == 1, body4)
    r = urllib.request.Request(API + "/auth/email/verify", data=json.dumps({"email": "admin@example.com", "code": code}).encode(), headers={"Content-Type": "application/json", "Origin": "http://localhost:8000"}, method="POST")
    try: urllib.request.urlopen(r); reused = True
    except urllib.error.HTTPError as e: reused = e.code != 400
    ok("a used code can't be used again", not reused)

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
    ok("admin lists people", "admin@example.com" in pg3.inner_text("#users"))
    ok("one account, not two, for the same email", pg3.inner_text("#users").lower().count("admin@example.com") == 1, pg3.inner_text("#users")[:300])
    pg3.click("button[data-act='grant_site']"); _t.sleep(0.8)
    ok("admin can grant a site subscription", "Subscribed to" in pg3.inner_text("#users"))
    pg3.click("button[data-act='delete']"); pg3.click("button[data-act='delete']"); _t.sleep(0.6)
    ok("admin can't delete their own account", "can't delete your own" in pg3.inner_text("#sbMsg"))
    b.close()

# 4xx responses above are expected ones (sign-in needed, limits, the blocked self-delete); real script errors still fail the run.
real_errors = [e for e in errors if not ("Failed to load resource" in e and any(c in e for c in ["400", "401", "403", "429"])) and "ERR_FAILED" not in e]
ok("no script errors", not real_errors, real_errors[:3])
fails = [r for r in results if not r[1]]
print(f"\n{len(results) - len(fails)}/{len(results)} passed")
sys.exit(1 if fails else 0)
