"""Isolated browser, virtual authenticator, server session and simulated PC/SC."""
from pathlib import Path
from playwright.sync_api import expect

def exercise_ai(ctx,cdp,device):
    base='http://localhost:8176/'
    url=base+'api/s01/ai.php'
    marker='Nutzung &amp; Kontingente'
    def post(op,mode='fido2_contact',status=200,**fields):
        res=ctx.request.post(url,headers={'Origin':base[:-1],'X-M2-AI':'1'},
            data=dict(op=op,reader=dict(version=1,state=mode),**fields))
        assert res.status==status,(op,res.status)
        if status==403: assert res.json()=={'ok':False}
        return res.json()
    for path in ['ai.html','assets/main-ai.html','ai-access.html','api/s01/ai.php','api/s01/ai-content.php']:
        response=ctx.request.get(base+path)
        assert marker not in response.text()
        if path.endswith('.php'): assert not response.ok
    post("begin",status=403)
    # This file only exists on the disposable localhost CI server.
    setup=Path('s01-fixture-local.php')
    assert not setup.exists()
    try:
        setup.write_text("""<?php
        if(PHP_SAPI!=='cli-server'||getenv('S01_CI')!=='1') exit;
        session_name('S01LAB'); session_start();
        $key=$_SESSION['key'];
        $_SESSION['aiBinding']=random_bytes(32);
        $_SESSION['ciApproved']=hash_hmac('sha256',serialize([$key['id'],$key['pem']]),$_SESSION['aiBinding']);
        """)
        assert ctx.request.get(base+setup.name).ok
    finally:
        setup.unlink(missing_ok=True)
    for position in ('no_card','other_card','unavailable','fido2_nfc'):
        post('begin',position,403)
    p=ctx.new_page()
    p.set_default_timeout(5000)
    p.add_init_script("""if(location.pathname==='/ai-access.html'){
      window.testReader='no_card';
      const real=window.fetch;
      window.fetch=(url,options)=>String(url).startsWith('http://127.0.0.1:18766/')
          ? Promise.resolve(Response.json({version:1,state:window.testReader})) : real(url,options);
    }""")
    p.goto(base+'ai.html')
    frame=p.frame_locator("iframe[title^='AI']")
    button=frame.locator('#unlock')
    expect(button).to_be_enabled()
    expect(p.locator("[data-reader-status]")).to_be_hidden()
    def change(position):
        button.evaluate('(b,state)=>{window.testReader=state}',position)
    for state in ('no_card','fido2_nfc','unavailable'):
        change(state)
        button.click()
        expect(frame.locator('#feedback')).to_have_text('Zugang nicht bestätigt.')
        expect(button).to_be_enabled()
        expect(frame.locator('#output')).to_be_empty()
    change('fido2_contact')
    # Virtual authenticators are attached to a target, not a second page.
    p.close()
    print('AI static paths, foreign session, wrong position and neutral error PASS')

def verify_owner(page,ctx,cdp,device):
    base='http://localhost:8176/'
    url=base+'api/s01/ai.php'
    def call(op,status=200,mode='fido2_contact',**fields):
        res=ctx.request.post(url,headers={'Origin':base[:-1],'X-M2-AI':'1'},
            data=dict(op=op,reader=dict(version=1,state=mode),**fields))
        assert res.status==status,(op,res.status)
        assert 'no-store' in res.headers['cache-control']
        return res.json()
    def signed(weak=False):
        opts=call('begin')['options']
        assert opts['userVerification']=='required'
        if weak: opts['userVerification']='discouraged'
        return page.evaluate("""async opts=>(await navigator.credentials.get({publicKey:
            PublicKeyCredential.parseRequestOptionsFromJSON(opts)})).toJSON()""",opts)
    cdp.send('WebAuthn.setUserVerified',dict(authenticatorId=device,isUserVerified=False))
    call('finish',403,credential=signed(True))
    cdp.send('WebAuthn.setUserVerified',dict(authenticatorId=device,isUserVerified=True))
    attempt=signed()
    call('finish',403,'no_card',credential=attempt)
    call('finish',403,credential=attempt)
    attempt=signed()
    assert 'Nutzung &amp; Kontingente' in call('finish',credential=attempt)['html']
    call('finish',403,credential=attempt)
    page.add_init_script("""if(location.pathname==='/ai-access.html'){
      window.testReader='fido2_contact';
      const real=window.fetch;
      window.fetch=(url,options)=>String(url).startsWith('http://127.0.0.1:18766/')
          ? Promise.resolve(Response.json({version:1,state:window.testReader})) : real(url,options);
    }""")
    page.goto(base+'ai.html')
    frame=page.frame_locator("iframe[title^='AI']")
    frame.locator('#unlock').click(timeout=5000)
    expect(frame.locator('#output h1')).to_have_text('Nutzung & Kontingente')
    frame.locator('#close').evaluate("()=>{window.testReader='no_card'}")
    expect(frame.locator('#output')).to_be_empty(timeout=1100)
    expect(frame.locator('#unlock')).to_be_visible()
    page.goto(base+'s01-labor.html')
    expect(page.locator('#tapLogin')).to_be_enabled()
    print('AI server UV, one-use assertion, reader change, opening and relock PASS')
