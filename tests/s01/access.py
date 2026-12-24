"""Isolated test server, virtual USB key and disposable Chrome profile."""
from playwright.sync_api import sync_playwright,expect
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome')
    ctx=browser.new_context()
    page=ctx.new_page()
    page.on("pageerror",lambda e: print(type(e).__name__))
    page.on("response", lambda r: print(r.status) if r.url.endswith('session.php') else None)
    cdp=ctx.new_cdp_session(page)
    cdp.send('WebAuthn.enable')
    device=cdp.send('WebAuthn.addVirtualAuthenticator',{'options':dict(protocol='ctap2',transport='usb',
        hasUserVerification=True,isUserVerified=True,automaticPresenceSimulation=False)})['authenticatorId']
    page.add_init_script("""const realGet=navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get=opts=>{
      navigator.credentials.get=realGet;
      const ctrl=new AbortController();
      const p=realGet({...opts,signal:ctrl.signal});
      setTimeout(()=>ctrl.abort(),100);
      return p.catch(e=>{window.aborted=e.name;throw e;});
    }""")
    page.goto('http://localhost:8176/s01-labor.html')
    def check(button,result,level='S0'):
        if button: page.locator('#'+button).click()
        expect(page.locator('#result')).to_contain_text(result)
        expect(page.locator('#level')).to_contain_text(level)
        print(button,level,'OK')
    check(None,'Sitzungsstatus')
    check('cancelTest','Anfrage beendet')
    assert page.evaluate('window.aborted')=='AbortError'
    cdp.send('WebAuthn.setAutomaticPresenceSimulation',{'authenticatorId':device,'enabled':True})
    check('enroll','Testschlüssel registriert')
    check('login','Signatur bestätigt','S1')
    expect(page.locator('#lastLogin')).to_contain_text('Signatur bestätigt · S1')
    expect(page.locator('#result')).to_contain_text('Sitzungsstatus')
    check('lock','Sitzung gesperrt')
    page.reload()
    check(None,'Sitzungsstatus')
    expect(page.locator('#lastLogin')).to_contain_text('Signatur bestätigt · S1')
    check('reset','Testzuordnung')
    expect(page.locator('#login')).to_be_disabled()
    expect(page.locator('#lastLogin')).to_contain_text('Noch kein Anmeldeversuch')
    browser.close()
