"""Browser display test with synthetic state only."""
from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    page = browser.new_page()
    page.set_content('<div class="ai-symbols"><button class="reader-status-symbol" data-reader-status></button></div>')
    page.add_style_tag(path="assets/css/main.css")
    page.evaluate("""() => {
        navigator.permissions.query=async()=>({state:'granted',addEventListener(){}});
        window.fetch=async()=>({ok:true,json:async()=>({version:1,state:window.mode})});
        window.mode='unavailable';
    }""")
    page.add_script_tag(path="assets/js/reader_status.js")
    for theme in ("graphit","wallstreet"):
        page.evaluate("theme=>document.documentElement.dataset.display=theme",theme)
        for state,rgb in [("unavailable","255, 103, 111"),("no_card","255, 255, 255"),
                          ("fido2_nfc","69, 159, 255"),("fido2_contact","48, 214, 129")]:
            page.evaluate("s=>{window.mode=s;document.querySelector('button').click()}",state)
            page.wait_for_function("""([s,c])=>{const el=document.querySelector('button');
                return el.dataset.state===s && getComputedStyle(el).color===c}""",
                arg=[state,"rgb("+rgb+")"],timeout=3000)
    for failure in ("unavailable","offline"):
        page.evaluate("""failure=>{
            window.fetch=async url=>{
                if(failure==="offline")throw Error("offline");
                return {ok:true,json:async()=>({version:1,state:failure})};
            };
            document.querySelector("button").click();
        }""",failure)
        page.wait_for_function("document.querySelector('button').dataset.state==='unavailable'")
        page.evaluate("""()=>{
            window.fetch=async()=>({ok:true,json:async()=>({version:1,state:'no_card'})});
        }""")
        page.wait_for_function("document.querySelector('button').dataset.state==='no_card'",timeout=7000)
    print("B06 automatic recovery without click OK")
    browser.close()
    print("S01 colors OK")
