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
    assert post('check')=={'registered':False,'setup':'login'}
    post("begin",status=403)
    prepare(ctx)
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
    expect(p.locator("[data-reader-status]")).to_be_visible()
    def change(position):
        button.evaluate('(b,state)=>{window.testReader=state}',position)
    for state in ('fido2_nfc','unavailable','broken'):
        change(state)
        button.click()
        expect(frame.locator('#feedback')).to_contain_text('Windows wurde noch nicht aufgerufen.')
        expect(button).to_be_enabled()
        expect(frame.locator('#output')).to_be_empty()
    change('fido2_contact')
    # Reader status and activity navigation must also work from the locked page.
    p.locator('[data-reader-status]').click()
    expect(p).to_have_url(base+'aktivitaeten.html')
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
    def signed(weak=False,early=False):
        opts=(call('start',mode='no_card') if early else call('begin'))['options']
        assert opts['userVerification']=='required'
        if weak: opts['userVerification']='discouraged'
        return page.evaluate("""async opts=>(await navigator.credentials.get({publicKey:
            PublicKeyCredential.parseRequestOptionsFromJSON(opts)})).toJSON()""",opts)
    cdp.send('WebAuthn.setUserVerified',dict(authenticatorId=device,isUserVerified=False))
    call('finish',403,credential=signed(True))
    cdp.send('WebAuthn.setUserVerified',dict(authenticatorId=device,isUserVerified=True))
    call('finish',403,'no_card',credential=signed(early=True))
    call('finish',403,'fido2_nfc',credential=signed(early=True))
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
    # A normal assertion cannot be repurposed as a revocation.
    call('finish',403,credential=signed(),revoke=True)
    assert call('check')['registered']
    revoke(page,ctx)
    page.goto(base+'s01-labor.html')
    expect(page.locator('#tapLogin')).to_be_enabled()
    print('AI server UV, one-use assertion, reader change, opening and relock PASS')


def revoke(page,ctx):
    base='http://localhost:8176/'
    def call(op,**kw):
        res=ctx.request.post(base+'api/s01/ai.php',headers={'Origin':base[:-1],'X-M2-AI':'1'},
            data=dict(op=op,reader=dict(version=1,state='fido2_contact'),revoke=True,**kw))
        assert res.ok
        return res.json()
    opts=call('start')['options']
    cred=page.evaluate("""async opts=>(await navigator.credentials.get({publicKey:
        PublicKeyCredential.parseRequestOptionsFromJSON(opts)})).toJSON()""",opts)
    assert call('finish',credential=cred)=={'revoked':True}
    assert call('check')['registered'] is False

def prepare(ctx):
    base='http://localhost:8176/'
    # This file only exists on the disposable localhost CI server.
    setup=Path('s01-fixture-local.php')
    assert not setup.exists()
    try:
        setup.write_text("""<?php
        if(PHP_SAPI!=='cli-server'||getenv('S01_CI')!=='1') exit;
        session_name('S01LAB'); session_start();
        require_once __DIR__.'/api/s01/AiTestKey.php';
        $_SESSION['tapUntil']=$_SESSION['end'];
        $_SESSION['aiBinding']=random_bytes(32);
        $_SESSION['ciApproved']=hash('sha256',\\M2\\S01\\AiTestKey::reference());
        """)
        assert ctx.request.get(base+setup.name).ok
    finally:
        setup.unlink(missing_ok=True)
    state=ctx.request.post(base+'api/s01/ai.php',headers={'Origin':base[:-1],'X-M2-AI':'1'},data={'op':'check'})
    assert state.json()=={'registered':False,'setup':'link'}
    link=ctx.new_page()
    link.goto(base+'api/s01/ai-link.php')
    link.get_by_role('button').click(timeout=2500)
    expect(link.locator('body')).to_contain_text('Zuordnung bestätigt')
    link.close()

def independent_browser(browser, post):
    base='http://localhost:8176/'
    # Two independent cookie jars. Only a disposable virtual device is involved.
    owner=browser.new_context()
    second=browser.new_context()
    p=second.new_page()
    cdp=second.new_cdp_session(p)
    cdp.send('WebAuthn.enable')
    cdp.send('WebAuthn.addVirtualAuthenticator',{'options':dict(protocol='ctap2',transport='usb',
        hasUserVerification=True,isUserVerified=True,automaticPresenceSimulation=True)})
    p.add_init_script("""if(location.pathname==='/ai-access.html'){
      window.state='fido2_contact';
      const original=window.fetch;
      window.fetch=(url,options)=>String(url).startsWith('http://127.0.0.1:18766/')
          ? Promise.resolve(Response.json({version:1,state:window.state})) : original(url,options);
    }""")
    p.goto(base+'ai.html')
    frame=p.frame_locator("iframe[title^='AI']")
    button=frame.locator('#unlock')
    button.click(timeout=3000)
    expect(frame.locator('#feedback')).to_contain_text('Keine aktive AI-Zuordnung')
    expect(frame.locator('#nextStep')).to_have_attribute('href','s01-labor.html')
    # The key is registered through the owner API, never through the second session.
    opts=post(owner,'enroll')['options']
    cred=p.evaluate("""async opts=>(await navigator.credentials.create({publicKey:
        PublicKeyCredential.parseCreationOptionsFromJSON(opts)})).toJSON()""",opts)
    assert post(owner,'finish',credential=cred)['event']=='enrolled'
    prepare(owner)
    assert second.request.get(base+'api/s01/ai-link.php').status==403
    assert post(second,'status')['registered']==False
    assert post(owner,'status')['level']=='S2'
    # A fresh physical action happens only after Windows asks for it.
    frame.locator('#feedback').evaluate('''() => {
        window.sameView=true;
        window.state='no_card';
        const get=navigator.credentials.get.bind(navigator.credentials);
        navigator.credentials.get=opts=>{
            if(window.state!=='no_card') throw new Error('Unexpected initial state');
            window.state='fido2_contact';
            window.startedEmpty=true;
            navigator.credentials.get=get;
            return get(opts);
        }
    }''')
    button.click(timeout=3000)
    expect(frame.locator('#output h1')).to_have_text('Nutzung & Kontingente')
    expect(frame.locator('#nextStep')).to_be_hidden()
    assert frame.locator('#close').evaluate('()=>window.sameView && window.startedEmpty') is True
    print('AI: Windows request starts before presentation and releases only after UV and matching final contact PASS')
    assert post(second,'status')['registered']==False
    assert post(owner,'status')['level']=='S2'
    frame.locator('#close').evaluate("()=>{window.state='no_card'}")
    expect(frame.locator('#output')).to_be_empty(timeout=1100)
    if __import__('os').getenv('NOVA_APPROVAL_CI')=='1':
        from nova_approval import exercise
        exercise(p,owner,base)
    post(owner,'reset')
    assert post(owner,'status')['registered']==False
    frame.locator('#unlock').evaluate("()=>{window.state='fido2_contact'}")
    button.click(timeout=3000)
    expect(frame.locator('#output h1')).to_have_text('Nutzung & Kontingente')
    frame.locator('#close').click()
    revoke(p,second)
    frame.locator('#unlock').evaluate("()=>{window.state='fido2_contact'}")
    button.click(timeout=3000)
    expect(frame.locator('#feedback')).to_contain_text('Keine aktive AI-Zuordnung')
    expect(frame.locator('#output')).to_be_empty()
    owner.close()
    second.close()
    print('AI independent browser, no reload after prior denial, no shared login, withdrawal, lab reset persistence and signed revocation PASS')
