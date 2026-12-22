"use strict";
// Entirely local test. Every URL is intercepted, all holdings are synthetic.
const {chromium}=require("playwright-core");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"../..");
const origin="https://mosa2-test.scharwerk.de";
const title="marktdaten-aufbau.html";
const holdings=Array.from({length:14},(_,i)=>({isin:"DE"+String(i).padStart(10,"0"),
  name:i===5?"Europäische Energie UCITS ETF (Acc)":"Testwert "+(i+1)+" AG",asset_class:i===5?"etf":"equity"}));
const positions=Object.fromEntries(holdings.map(({isin},i)=>{
  const daily_eur=[-12.31,43.89,-11.11,4.12][i]??0;
  return [isin,{contribution:daily_eur/10000,daily_eur,daily_return:daily_eur/1000,weight:1/14,estimated:false}];
}));
const day={total:14,covered:14,return:.002459};
const index={source_as_of:"2026-01-05T17:00:00Z",value:50,status:"stale",history:[]};
async function run(browser,width){
  const page=await browser.newPage({viewport:{width,height:970},serviceWorkers:"block"});
  page.setDefaultTimeout(7500);
  const errors=[],reads=[];
  page.on("pageerror",err=>errors.push(err.message));
  page.on("console",msg=>{if(msg.type()==="error")errors.push(msg.text());});
  await page.route("**/*",route=>{
    const url=new URL(route.request().url()),resource=url.pathname.slice(1);
    if(url.origin!==origin)return route.abort();
    if(resource.startsWith("api/")){
      reads.push(resource+url.search);
      if(resource==="api/market_focus_day.php")return route.fulfill({json:url.search?
        {...day,holdings,positions,euro_available:true}:day});
      if(resource==="api/market_sentiment.php")return route.fulfill({json:{...index,rating:"Neutral"}});
      if(resource==="api/market_vix.php")return route.fulfill({json:{...index,value:17}});
    }
    const filename=path.resolve(root,resource);
    if((resource===title || resource.startsWith("assets/")) && filename.startsWith(root+path.sep) && fs.existsSync(filename))
      return route.fulfill({path:filename});
    return route.abort();
  });
  const result=async()=>{
    await page.locator("#repeat:enabled").waitFor();
    assert.deepEqual(errors,[]);
    const state=await page.locator("#state").innerText();
    assert.ok(!state.includes("nicht gewertet"),state);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"page overflows "+width);
  };
  await page.goto(origin+"/"+title);
  await result();
  const plot=page.locator(".contributions-plot button");
  assert.equal(await plot.count(),14);
  assert.equal(await page.locator('[data-total=loss]').innerText().then(x=>x.replace(/\s/g,"")),"-23,42€");
  assert.equal(await page.locator('[data-total=gain]').innerText().then(x=>x.replace(/\s/g,"")),"+48,01€");
  assert.equal(await page.locator(".observation-table tbody tr").count(),0);
  assert.equal(await page.locator("#requests").innerText(),"3");
  assert.match(await page.locator("#depot-time").innerText(),/^\d+ ms$/);
  assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage)),[]);
  assert.equal(await page.locator("#time-day td").first().textContent(),await page.locator("#time-depot td").first().textContent());
  if(width<761){
    // Center the section above the sticky measurement footer before checking visibility.
    await page.locator(".depot-contributions").evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
    assert.ok(await page.locator(".contributions-totals").evaluate(el=>{
      const r=el.getBoundingClientRect();
      return r.bottom<=document.querySelector("footer").getBoundingClientRect().top &&
        el.contains(document.elementFromPoint(r.left+r.width/2,r.top+10));
    }),"The footer must not cover the totals after scrolling to the panel");
  }
  if(process.env.M2_SHOTS){
    await page.locator(".depot-contributions").screenshot({path:process.env.M2_SHOTS+"/depot-"+width+".png"});
  }
  await page.locator("#depot-breakdown summary").click();
  assert.ok(await page.locator("#time-depot").isVisible());
  await page.keyboard.press("Escape");
  await page.locator("[data-contribution-unit=points]").click();
  assert.match(await page.locator("[data-total=gain]").innerText(),/0,480/);
  assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage)),[]);
  await page.locator("[data-contribution-unit=eur]").click();
  assert.deepEqual(reads.sort(),["api/market_focus_day.php?contributions=1","api/market_sentiment.php?history=1","api/market_vix.php?history=1"]);
  await page.locator("#repeat").click();
  await result();
  await page.locator("#history summary").click();
  assert.equal(await page.locator("#results tr").count(),2);
  assert.equal(await page.locator("#results tr").last().locator("td").count(),7);
  await page.keyboard.press("Escape");
  reads.length=0;
  await page.locator("#one").click();await result();
  assert.equal(await plot.count(),0);
  assert.equal(reads.length,3);
  assert.ok(reads.includes("api/market_focus_day.php"));
  reads.length=0;
  await page.locator("#zero").click();await result();
  assert.equal(reads.length,0);
  assert.equal(await plot.count(),0);
  console.log("PASS Chrome",width,"stage 2/1/0, totals, units, shared request and timings");
  await page.close();
}
(async()=>{
  const browser=await chromium.launch({channel:"chrome"});
  try{for(const width of [1680,1024,390])await run(browser,width);}
  finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
