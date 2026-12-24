"""Private, ephemeral browser fixture. No network, physical reader or production credentials."""
from base64 import urlsafe_b64encode
from secrets import token_bytes
from time import perf_counter
from playwright.sync_api import sync_playwright
from webauthn import verify_registration_response, verify_authentication_response
from policy import Session

RP = "s01.test"
ORIGIN = "https://" + RP
HTML = """<main></main><dialog>Testdetails</dialog><script>
addEventListener('pagehide',()=>{document.querySelector('main').replaceChildren();document.querySelector('dialog').close()});
</script>"""
def b64(data):
    return urlsafe_b64encode(data).rstrip(b"=").decode()

def device(browser):
    context=browser.new_context()
    context.route("**/*",lambda route: route.fulfill(content_type="text/html",body=HTML))
    page=context.new_page()
    page.goto(ORIGIN)
    cdp=context.new_cdp_session(page)
    cdp.send("WebAuthn.enable")
    return page,cdp

def add(cdp):
    return cdp.send("WebAuthn.addVirtualAuthenticator",{"options":{
        "protocol":"ctap2","transport":"usb","hasUserVerification":True,
        "isUserVerified":True,"automaticPresenceSimulation":True}})["authenticatorId"]

def register(page):
    challenge=token_bytes(32)
    raw=page.evaluate("""async c=>(await navigator.credentials.create({publicKey:
      PublicKeyCredential.parseCreationOptionsFromJSON({
        rp:{id:location.hostname,name:"S01 laboratory"},challenge:c,
        user:{id:"czAx",name:"demo",displayName:"Demo"},
        pubKeyCredParams:[{type:"public-key",alg:-7}],
        authenticatorSelection:{userVerification:"required"},timeout:15000
      })})).toJSON()""",b64(challenge))
    return verify_registration_response(credential=raw,expected_challenge=challenge,
        expected_rp_id=RP,expected_origin=ORIGIN,require_user_verification=True)

def confirm(page,key,cancel=False):
    challenge=token_bytes(32)
    result=page.evaluate("""async ([c,id,cancel])=>{
        const ctrl=new AbortController();
        const publicKey=PublicKeyCredential.parseRequestOptionsFromJSON({challenge:c,
          rpId:location.hostname,userVerification:"required",timeout:15000,
          allowCredentials:[{type:"public-key",id}]});
        try {
            if(cancel) ctrl.abort();
            return (await navigator.credentials.get({publicKey,signal:ctrl.signal})).toJSON();
        } catch(e){if(e.name==="AbortError")return null;throw e}
    }""",[b64(challenge),b64(key.credential_id),cancel])
    if result is None: return False
    if result["id"] not in keys: return False
    assert result["id"]==b64(key.credential_id)
    reply=verify_authentication_response(credential=result,expected_challenge=challenge,
        expected_rp_id=RP,expected_origin=ORIGIN,credential_public_key=key.credential_public_key,
        credential_current_sign_count=counts.get(result["id"],0),require_user_verification=True)
    counts[result["id"]]=reply.new_sign_count
    return True

def render(page,s,now):
    data=s.view(now)
    page.evaluate("""d=>{
      document.querySelector("main").textContent=Object.values(d).join(" ");
      if(!d.portfolio)document.querySelector("dialog").close();
    }""",data)
    shown=page.locator("main").inner_text()
    assert ("synthetic-portfolio" in shown)==(s.level>=2)
    assert ("synthetic-cash" in shown)==(s.level>=3)
    if s.level==0: assert not shown

with sync_playwright() as pw:
    browser=pw.chromium.launch(channel="chrome")
    page,cdp=device(browser)
    add(cdp)
    primary=register(page)
    keys={b64(primary.credential_id)}
    counts={}
    s=Session()
    render(page,s,0)
    assert not confirm(page,primary,True) and s.level==0
    print("C01 cancel OK")
    other=page.context.new_page()
    other.goto(ORIGIN)
    timings=[]
    for mode,n in [("fido2_nfc",2),("fido2_contact",3)]:
        for i in range(3):
            s=Session()
            s.observe(mode,0)
            assert s.level==0 and confirm(page,primary)
            assert s.confirmed(mode,0) and s.level==n
            for tab in (page,other):
                render(tab,s,0)
                tab.locator("dialog").evaluate("e=>e.showModal()")
            if n==3 and i==0:
                assert not confirm(page,primary,True)
                assert not s.perform("setting",.1) and s.setting==0
                assert confirm(page,primary)
                s.allow_once("setting",.2)
                assert s.perform("setting",.2) and s.setting==1
                assert not s.perform("setting",.3) and s.level==3
            # Timing begins at synthetic event delivery, NOT physical removal.
            start=perf_counter()
            s.observe("no_card",.4)
            assert s.level==1 and "portfolio" not in s.view(.4)
            server=perf_counter()-start
            for tab in (page,other):
                render(tab,s,.4)
                assert not tab.locator("dialog").is_visible()
            timings.append((round(server*1000,3),round((perf_counter()-start)*1000,1)))
    # Include the real M2 foreground polling interval in a separate timing run.
    # No hardware timestamps or production permissions are inferred.
    page.evaluate("""() => {
        const button=document.createElement("button");
        button.dataset.readerStatus="";
        document.body.append(button);
        navigator.permissions.query=async()=>({state:"granted",addEventListener(){}});
        window.sensor="no_card";
        window.fetch=async url=>{
            if(url!=="http://127.0.0.1:18766/m2-card")throw Error("unexpected request");
            return {ok:true,json:async()=>({version:1,state:window.sensor})};
        };
    }""")
    page.bring_to_front()
    assert page.evaluate("document.visibilityState")== "visible"
    page.add_script_tag(path="assets/js/reader_status.js")
    check = "s=>document.querySelector('[data-reader-status]').dataset.state===s"
    page.wait_for_function(check,arg="no_card",timeout=3000)
    polled=[]
    for mode in ("fido2_nfc","fido2_contact"):
        for i in range(3):
            s=Session()
            page.evaluate("s=>{window.sensor=s}",mode)
            page.wait_for_function(check,arg=mode,timeout=3000)
            s.observe(mode,0)
            assert confirm(page,primary) and s.confirmed(mode,0)
            for tab in (page,other):
                render(tab,s,0)
                tab.locator("dialog").evaluate("e=>e.showModal()")
            start=perf_counter()
            sensor_ms=page.evaluate("""()=>new Promise((resolve,reject)=>{
              const button=document.querySelector('[data-reader-status]');
              const start=performance.now();
              const observer=new MutationObserver(()=>{
                if(button.dataset.state==='no_card'){
                  observer.disconnect(); clearTimeout(guard);
                  resolve(performance.now()-start);
                }
              });
              observer.observe(button,{attributes:true,attributeFilter:['data-state']});
              const guard=setTimeout(()=>reject(Error("No sensor transition")),3000);
              window.sensor='no_card';
            })""")
            s.observe("no_card",perf_counter()-start)
            assert s.level==1
            server=perf_counter()-start
            for tab in (page,other):
                render(tab,s,server)
                assert not tab.locator("dialog").is_visible()
            polled.append((round(sensor_ms,1),round(server*1000,1),round((perf_counter()-start)*1000,1)))
    print("E01 simulated foreground poll, model and both views ms",polled)
    assert max(max(pair) for pair in polled)<1000
    print("C02/C03 virtual USB + simulated position, D04 E02 OK. Event-to-model/UI ms:",timings)
    page2,cdp2=device(browser)
    add(cdp2)
    backup=register(page2)
    assert not confirm(page2,backup)
    keys.add(b64(backup.credential_id))
    s2=Session()
    s2.observe("fido2_contact",0)
    assert confirm(page2,backup) and s2.confirmed("fido2_contact",0)
    assert s.level==1 and s2.level==3
    for session in (s,s2): session.lock(0)
    render(page,s,.5)
    render(page2,s2,.5)
    keys.remove(b64(primary.credential_id))
    assert not confirm(page,primary) and confirm(page2,backup)
    s2.observe("fido2_contact",1)
    assert s2.confirmed("fido2_contact",1)
    render(page2,s2,1)
    render(page2,s2,62)
    page2.goto(ORIGIN+"/exit")
    page2.go_back()
    assert not page2.locator("main").inner_text()
    page2.reload()
    assert not page2.locator("main").inner_text()
    print("C05 E04 E05 E06 unregistered, expiry, two contexts, revoke and backup OK")
    browser.close()
