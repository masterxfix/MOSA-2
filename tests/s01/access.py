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
        if button and button not in ("lock","tapLogin") and not page.locator("details[open]").count():
            page.locator("summary").click()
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
    check('nativeLogin','Signatur bestätigt','S1')
    expect(page.locator('#lastLogin')).to_contain_text('Benutzerverifikation bestätigt · S1')
    check('lock','Sitzung gesperrt')
    # Same response fields as windows_login.hpp. Only synthetic USB credentials.
    # Sign through Chrome on localhost so the real PHP verifier can validate the result.
    endpoint='http://localhost:8176/api/s01/session.php'
    def post(session, op, status=200, **extra):
        r=session.request.post(endpoint, headers={'Origin':'http://localhost:8176','X-S01-Lab':'1'},
                               data=dict(op=op,**extra))
        assert r.status==status, (op,r.status)
        return r.json()
    def signed(downgrade=False):
        options=post(ctx,'nativeLogin')['options']
        assert options['userVerification']=='required'
        if downgrade:
            options['userVerification']='discouraged'
        return page.evaluate("""async opts=>{
            const c=await navigator.credentials.get({publicKey:
                PublicKeyCredential.parseRequestOptionsFromJSON(opts)});
            const {type,rawId,response}=c.toJSON();
            const {signature,clientDataJSON,authenticatorData}=response;
            return {type,rawId,authenticatorAttachment:"cross-platform",
                    response:{signature,clientDataJSON,authenticatorData}};
        }""",options)
    other=browser.new_context()
    assert post(other,'status')['level']=='S0'
    # Obtain a valid signature with presence only. A finish hint cannot weaken server policy.
    cdp.send('WebAuthn.setUserVerified',dict(authenticatorId=device,isUserVerified=False))
    weak=signed(True)
    import base64
    flags=base64.urlsafe_b64decode(weak['response']['authenticatorData']+'===')[32]
    assert flags & 1 and not flags & 4
    post(ctx,'finish',400,credential=weak,mode='login')
    assert post(ctx,'status')['level']=='S0'
    post(ctx,'finish',409,credential=weak)
    cdp.send('WebAuthn.setUserVerified',dict(authenticatorId=device,isUserVerified=True))
    print('Native request without verified user rejected PASS')
    credential=signed()
    post(other,'finish',409,credential=credential)
    assert post(other,'status')['level']=='S0'
    assert post(ctx,'finish',credential=credential)['level']=='S1'
    post(ctx,'finish',409,credential=credential)
    assert post(ctx,'lock')['level']=='S0'
    pending=signed()
    assert post(ctx,'cancel')['level']=='S0'
    post(ctx,'finish',409,credential=pending)
    assert post(ctx,'status')['level']=='S0'
    print('Session isolation, single use and cancellation PASS')
    import os
    if os.getenv('S01_FIXTURE_SEED'):
        from device_binding import verify_binding
        verify_binding(ctx,other,post,signed)
    else:
        post(ctx,'viewFixture',409)
        print('No device authority configured: S2/S3 unavailable PASS')
    other.close()
    check('reset','Testzuordnung')
    expect(page.locator('#login')).to_be_disabled()
    expect(page.locator('#lastLogin')).to_contain_text('Noch kein Anmeldeversuch')
    assert post(ctx,'status')['registeredUntil'] is None
    check('startTest','Signatur bestätigt','S1')
    expect(page.locator('#lastLogin')).to_contain_text('Benutzerverifikation bestätigt · S1')
    import time
    expiry=post(ctx,'status')['registeredUntil']
    assert 28740 <= expiry-time.time() <= 28810
    check('lock','Sitzung gesperrt')
    page.reload()
    check(None,'Sitzungsstatus')
    expect(page.locator('#startTest')).to_be_disabled()
    expect(page.locator('#nativeLogin')).to_be_enabled()
    assert post(ctx,'status')['registeredUntil']==expiry
    check('nativeLogin','Signatur bestätigt','S1')
    assert post(ctx,'status')['registeredUntil']==expiry
    check('lock','Sitzung gesperrt')
    from tap import exercise
    exercise(page,ctx,post,check,cdp,device)
    if not os.getenv("S01_FIXTURE_SEED"):
        from ai_gate import exercise_ai,verify_owner
        exercise_ai(ctx,cdp,device)
        verify_owner(page,ctx,cdp,device)
    # Force only the UI deadline to fire early. Simulate a system dialog ignoring abort.
    page.evaluate("""() => {
        const original=window.setTimeout.bind(window);
        window.setTimeout=(fn,ms,...a)=>original(fn,ms>45000 && ms<=55000 ? 100 : ms,...a);
        navigator.credentials.get=()=>new Promise(()=>{});
    }""")
    check('nativeLogin','Zeit abgelaufen')
    expect(page.locator('#lastLogin')).to_contain_text('Zeit abgelaufen')
    expect(page.locator('#nativeLogin')).to_be_enabled()
    assert post(ctx,'status')['registeredUntil']==expiry
    post(ctx,'finish',409,credential=credential)
    print('Stalled dialog closed, challenge cancelled, enrollment retained PASS')
    check('reset','Testzuordnung')
    assert post(ctx,'status')['registeredUntil'] is None
    print('Combined enrollment + UV, lock, reload, fixed expiry, repeat and reset PASS')
    if not os.getenv("S01_FIXTURE_SEED"):
        from ai_gate import independent_browser
        independent_browser(browser,post)
    browser.close()
