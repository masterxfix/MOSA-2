const {readFileSync}=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const html=readFileSync("anbieter-labor.html","utf8");
const labForm=html.match(/<form data-provider-lab-form[\s\S]*?<\/form>/)[0];
assert.equal(labForm.match(/name="provider"/g).length,3);
assert.equal(html.match(/name="provider"/g).length,3);
assert.doesNotMatch(labForm,/value="baader"| checked/);
const code=readFileSync("assets/js/lab_compare.js","utf8");
const keys=["tradegate_bsx","lang_schwarz","boerse_frankfurt_api"];
(async()=>{
  for(let mask=0;mask<8;mask++){
    const selected=keys.filter((k,i)=>mask&(1<<i));
    const calls=[];
    function mock(){return {append(){},insertBefore(){},replaceChildren(){},setAttribute(){},addEventListener(k,f){this[k]=f}}}
    const options={...mock(),querySelectorAll:()=>selected.map(value=>({value}))};
    const form={...mock(),querySelector:s=>s===".lab-options"?options:s==="input[name=isin]"?{...mock(),value:"NL0012044747"}:mock()};
    const link=mock();
    const root={querySelector:s=>s==="[data-provider-lab-form]"?form:s==="[data-gettex-link]"?link:mock()};
    vm.runInNewContext(code,{document:{querySelector:()=>root,createElement:mock},AbortController,AbortSignal,setTimeout,clearTimeout,fetch:async(url,init)=>{
      const body=JSON.parse(init.body);
      calls.push([url,body.providers]);
      return {ok:true,json:async()=>({status:"ok",isin:body.isin,requested_at:new Date().toISOString(),providers:[]})};
    }});
    assert.equal(link.href,"https://www.gettex.de/aktie/NL0012044747/");
    options.change();
    await form.submit({preventDefault(){}});
    const expected=[];
    if(mask)expected.push(["api/market_provider_lab.php",selected]);
    assert.deepEqual(calls,expected);
  }
  console.log("8 selections OK");
})().catch(err=>{console.error(err);process.exitCode=1});
