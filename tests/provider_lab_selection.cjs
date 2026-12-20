const {readFileSync}=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const html=readFileSync("anbieter-labor.html","utf8");
const labForm=html.match(/<form data-provider-lab-form[\s\S]*?<\/form>/)[0];
assert.equal(labForm.match(/name="provider"/g).length,4);
assert.equal(html.match(/name="provider"/g).length,4);
assert.doesNotMatch(labForm,/value="baader"/);
const code=readFileSync("assets/js/lab_compare.js","utf8");
const keys=["gettex","tradegate_bsx","lang_schwarz","boerse_frankfurt_api"];
(async()=>{
  for(let mask=0;mask<16;mask++){
    const selected=keys.filter((k,i)=>mask&(1<<i));
    const calls=[];
    let paste,feedback,headline;
    function mock(tag){const node={append(){},insertBefore(){},replaceChildren(){},setAttribute(){},addEventListener(k,f){this[k]=f}};
      if(tag==="strong"&&!headline)headline=node;
      if(tag==="textarea")paste=node;
      if(tag==="p")feedback=node;
      return node;
    }
    const options={...mock(),querySelectorAll:()=>selected.map(value=>({value}))};
    const form={...mock(),querySelector:s=>s===".lab-options"?options:s==="input[name=isin]"?{...mock(),value:"NL0012044747"}:mock()};
    const link=mock();
    const root={querySelector:s=>s==="[data-provider-lab-form]"?form:s==="[data-gettex-link]"?link:mock()};
    vm.runInNewContext(code,{document:{querySelector:()=>root,createElement:mock},AbortController,AbortSignal,setTimeout,clearTimeout,fetch:async(url,init)=>{
      const body=JSON.parse(init.body);
      calls.push([url,body.providers]);
      return {ok:true,json:async()=>({status:"ok",isin:body.isin,requested_at:new Date().toISOString(),providers:[],gettex:selected.includes("gettex")?{stock:{ok:true,http:200,ms:7,bytes:39}}:null})};
    }});
    assert.equal(link.href,"https://www.gettex.de/aktie/NL0012044747/");
    assert.equal(link.hidden,!selected.includes("gettex"));
    options.change();
    await form.submit({preventDefault(){}});
    const expected=[];
    if(mask)expected.push(["api/market_provider_lab.php",selected]);
    assert.deepEqual(calls,expected);
    assert.equal(!!paste,selected.includes("gettex"));
    if(paste){
      paste.value="Last Price 62,50 18.12.2026 22:44:00 WKN A2AR94 61,65 62,60 SIZE 100 SIZE 100";
      paste.oninput();
      assert.match(feedback.textContent,/62,50 EUR.*ISIN nicht bestätigt.*61,65.*62,60/);
      assert.equal(paste.value,"");
      assert.equal(headline.textContent,"62,50 EUR");
      paste.value="https://www.gettex.de/aktie/DE0007030009/ Last Price 55,00 18.12.2026 22:44:00 WKN 703000";
      paste.oninput();
      assert.match(feedback.textContent,/Keine Übernahme/);
      assert.equal(headline.textContent,"62,50 EUR");
    }
  }
  console.log("16 selections OK");
})().catch(err=>{console.error(err);process.exitCode=1});
