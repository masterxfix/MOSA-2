"""One real PHP lab session. Virtual FIDO key and simulated local reader."""
from playwright.sync_api import expect

def exercise(page,ctx,post,check,cdp,device):
    post(ctx,'previewStart',409,contact=True)
    check('tapLogin','Anmeldung bestätigt','S2')
    expect(page.locator('#portfolio')).to_contain_text('430,00')
    expect(page.locator('#manage')).to_be_disabled()
    expiry=post(ctx,'status')['registeredUntil']
    page.reload()
    check(None,'S2 vom Server','S2')
    assert post(ctx,'status')['registeredUntil']==expiry
    other=ctx.browser.new_context()
    post(other,'previewStart',409,contact=True)
    assert post(other,'status')['example'] is None
    other.close()
    post(ctx,'previewStart',409,contact=False)
    first=post(ctx,'previewStart',contact=True)['ticket']
    new=post(ctx,'previewNext',contact=True,ticket=first)['ticket']
    post(ctx,'previewNext',409,contact=True,ticket=first)
    import time
    time.sleep(.91)
    post(ctx,'previewNext',409,contact=True,ticket=new)
    assert post(ctx,'status')['level']=='S2'
    # Only the PC/SC endpoint is simulated. Never change real browser permissions.
    page.evaluate("""() => {
        window.readerState='fido2_contact';
        const real=window.fetch;
        window.fetch=(url,options)=>String(url).startsWith('http://127.0.0.1:18766/')
          ? Promise.resolve(Response.json({version:1,state:window.readerState})) : real(url,options);
        document.querySelector('[data-reader-status]').dataset.state=window.readerState;
    }""")
    page.locator('#manage').click()
    expect(page.locator('#journal')).to_be_visible()
    expect(page.locator('#level')).to_contain_text("S3")
    page.wait_for_timeout(1050)
    expect(page.locator('#journal')).to_be_visible()
    page.evaluate("window.readerState='no_card'")
    expect(page.locator('#journal')).to_be_hidden(timeout=1000)
    expect(page.locator('#entry')).to_be_empty()
    expect(page.locator('#level')).to_contain_text("S2")
    page.evaluate("window.readerState='fido2_contact'")
    page.wait_for_timeout(950)
    expect(page.locator('#journal')).to_be_hidden()
    page.locator('#manage').click()
    expect(page.locator('#journal')).to_be_visible()
    check('lock','Sitzung gesperrt')
    expect(page.locator('#portfolio')).to_be_hidden()
    expect(page.locator('#entry')).to_be_empty()
    assert post(ctx,'status')['example'] is None
    post(ctx,'previewStart',409,contact=True)
    # Require UV on the server even when the browser requests a weaker check.
    cdp.send('WebAuthn.setUserVerified',dict(authenticatorId=device,isUserVerified=False))
    opts=post(ctx,'tapLogin')['options']
    assert opts['userVerification']=='required'
    opts['userVerification']='discouraged'
    weak=page.evaluate("""async opts=>(await navigator.credentials.get({publicKey:
        PublicKeyCredential.parseRequestOptionsFromJSON(opts)})).toJSON()""",opts)
    post(ctx,'finish',400,credential=weak)
    assert post(ctx,'status')['level']=='S0'
    cdp.send('WebAuthn.setUserVerified',dict(authenticatorId=device,isUserVerified=True))
    print("S2 UV, reload without card, S3 preview expiry, withdrawal, reinsert, isolation, lock PASS")
