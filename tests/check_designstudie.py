"""Isolated test for the demo. Install Playwright and use system Chrome."""
from pathlib import Path
import shutil
import re
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
for entry in ('index','marktdaten','wochenanalyse','doku','home','ai','gesundheitsmonitor'):
    assert '<a href="designstudie.html">DesignStudie</a>' in (root / f'{entry}.html').read_text()

with sync_playwright() as pw:
    chrome = pw.chromium.launch(executable_path=shutil.which("google-chrome") or shutil.which("chromium"))
    page = chrome.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    def asset(route):
        path = route.request.url.removeprefix("https://m2.invalid/")
        if re.fullmatch(r"(?:assets/(?:css|js)/[\w.-]+|designstudie.html)(?:\?v=\d+)?", path):
            route.fulfill(path=root / path.split("?")[0])
        else:
            errors.append("Unexpected request")
            route.abort()
    page.route("**/*",asset)
    for w,h in [(2560,1305),(1920,1080),(1440,900),(1280,800),(1024,768),(820,1180),(720,1024),(430,932),(390,844),(320,680)]:
        page.set_viewport_size(dict(width=w,height=h))
        page.goto("https://m2.invalid/designstudie.html")
        assert not errors, errors
        page.wait_for_function('document.querySelector("#load").textContent.includes("ms")',timeout=3000)
        ms=page.locator('#load').inner_text()
        print(w,ms,flush=True)
        assert int(re.sub(r"\D","",ms)) < 2000
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        boxes = page.locator("#sessions button").evaluate_all(
            "(items)=>items.map(b=>[b.getBoundingClientRect().left,b.getBoundingClientRect().right])")
        assert all(a[1] < b[0] for a,b in zip(boxes,boxes[1:])), boxes
        if w in (2560,1920,1440):
            assert page.evaluate('document.querySelector(".detail").getBoundingClientRect().bottom <= innerHeight')
        assert page.locator('#stocks button').count()==6
        assert page.locator('.port').count()==3
        assert page.locator('#rings button').count()==3
        assert page.evaluate('document.fonts.check("16px Oxanium")')
        if w in (2560,1440,390,320):
            page.locator('#sessions button').last.click()
            assert page.locator('#clock').inner_text()=='15:30'
            assert page.locator('#stocks button[aria-pressed=true] strong').inner_text()=='IonQ'
            page.locator('#rings button').first.click()
            assert page.locator('#stocks button[aria-pressed=true] strong').inner_text()=='UBTECH'
            page.locator('#stocks button').nth(3).click()
            assert page.locator('#name').inner_text()=='PNE AG'
            page.locator('#modes button').last.click()
            page.locator('#theme').click()
            assert page.locator('body.ice').count()==1
            page.locator('#seek').press('End')
            assert page.locator('#clock').inner_text()=='22:00'
            page.locator('#speed').click()
            page.locator('#play').click()
            page.wait_for_function('Number(document.querySelector("#seek").value)>0')
            page.locator('#play').click()
            assert page.locator('#play').get_attribute('aria-label')=='Handelstag abspielen'
            page.locator('#seek').press('Home')
            assert page.locator('#impact').inner_text()=='0,00 €'
            assert not errors, errors
    chrome.close()
