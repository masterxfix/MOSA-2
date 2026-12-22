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
const as_of=Date.parse("2026-12-22T11:30:00Z")/1000;
const members=holdings.map((h,i)=>({...h,has_session_volume:i<12}));
const volume={status:"ok",errors:0,as_of,members,group:{total:14,known:12,reported:1200,
  levels:Object.fromEntries(members.map(h=>[h.isin,"unknown"]))},
  items:Object.fromEntries(members.slice(0,12).map(({isin},i)=>[isin,{pieces:100,coveredPieces:100,
    rating:{days:4,until:"12:15",venues:["XETR"],level:["high","low","normal"][i%3],percent:[130,60,101][i%3]}}])),
  trends:Object.fromEntries(members.map(({isin},i)=>[isin,{market_at:new Date(as_of*1000).toISOString(),
    price:98+i,history:[[as_of-300,100]]}]))};
const registered=[...members.map(h=>({...h,tracking:"depot"})),
  ...Array.from({length:13},(_,i)=>({isin:"DE"+String(100+i).padStart(10,"0"),name:"Beobachtung "+(i+1),asset_class:"equity",tracking:"watch"}))];
const at=new Date(as_of*1000).toISOString();
const quotes={status:"ok",as_of:at,registered,items:registered.map(({isin,name},i)=>({isin,name,market_at:at,
  observed_at:at,price:String(101.3+i),status:"stored",quote_type:"Handel",source:"Tradegate",venue:"Tradegate BSX",
  currency:"EUR",unit:"EUR",bid:"101.20",ask:"101.40",history:[[as_of-300,100],[as_of,101.3+i]]})),
  portfolio_day:{positions,watch_returns:{}}};
const tableVolume={...volume,sessions:Object.fromEntries(registered.map(({isin},i)=>[isin,i<12])),
  items:Object.fromEntries(Object.entries(volume.items).map(([id,item])=>[id,{...item,markets:["XETR"],rating:{...item.rating,
    current:100,pressure:{level:"buy",buy:65,sell:35,count:8,covered:100}}}]))};
const index={source_as_of:"2026-01-05T17:00:00Z",value:50,status:"stale",history:[]};
async function run(browser,width){
  const page=await browser.newPage({viewport:{width,height:970},serviceWorkers:"block"});
  page.setDefaultTimeout(7500);
  const errors=[],reads=[];
  let failTable=false;
  page.on("pageerror",err=>errors.push(err.message));
  page.on("console",msg=>{if(msg.type()==="error")errors.push(msg.text());});
  await page.route("**/*",route=>{
    const url=new URL(route.request().url()),resource=url.pathname.slice(1);
    if(url.origin!==origin)return route.abort();
    if(resource.startsWith("api/")){
      reads.push(resource+url.search);
      if(resource==="api/market.php" && url.searchParams.get("view")==="detail")
        return route.fulfill({json:{status:"ok",isin:url.searchParams.get("isin"),daily_volume:null}});
      if(resource==="api/market_focus_table.php")return route.fulfill({
        json:url.searchParams.get("part")==="volume"?tableVolume:failTable?{status:"error"}:quotes,
        headers:{"Server-Timing":"db;dur=8.32, app;dur=18.45"}});
      if(resource==="api/market_focus_volume.php")return route.fulfill({json:volume});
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
  await page.goto(origin+"/"+title+"?stufe=3");
  await result();
  const plot=page.locator(".contributions-plot button");
  assert.equal(await plot.count(),14);
  assert.equal(await page.locator('[data-total=loss]').innerText().then(x=>x.replace(/\s/g,"")),"-23,42€");
  assert.equal(await page.locator('[data-total=gain]').innerText().then(x=>x.replace(/\s/g,"")),"+48,01€");
  assert.equal(await page.locator(".observation-table tbody tr").count(),0);
  assert.equal(await page.locator("#requests").innerText(),"4");
  assert.match(await page.locator("#volume-time").innerText(),/^\d+ ms$/);
  assert.match(await page.locator(".volume-total").innerText(),/101 % · Median/);
  assert.match(await page.locator(".volume-total").innerText(),/12 von 14 Titeln/);
  assert.equal(await page.locator(".volume-center strong").innerText(),"14");
  assert.equal(await page.locator(".volume-ring circle").count(),4);
  assert.equal(await page.locator(".volume-title").count(),14);
  assert.ok(await page.locator(".volume-links path[d]").count()>=3);
  assert.equal(await page.locator(".volume-title b").count(),13);
  if(process.env.M2_SHOTS)await page.locator(".market-focus").screenshot({path:process.env.M2_SHOTS+"/volumen-"+width+".png"});
  await page.locator("#volume-breakdown summary").click();
  assert.ok(await page.locator("#time-volume").isVisible());
  await page.keyboard.press("Escape");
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
  assert.deepEqual(reads.sort(),["api/market_focus_day.php?contributions=1","api/market_focus_volume.php","api/market_sentiment.php?history=1","api/market_vix.php?history=1"]);
  await page.locator("#repeat").click();
  await result();
  await page.locator("#history summary").click();
  assert.equal(await page.locator("#results tr").count(),2);
  assert.equal(await page.locator("#results tr").last().locator("td").count(),8);
  await page.keyboard.press("Escape");
  reads.length=0;
  await page.locator("#two").click();await result();
  assert.equal(await plot.count(),14);
  assert.equal(await page.locator(".volume-ring").count(),0);
  assert.equal(reads.length,3);
  assert.ok(reads.includes("api/market_focus_day.php?contributions=1"));
  reads.length=0;
  await page.locator("#one").click();await result();
  assert.equal(await plot.count(),0);
  assert.equal(reads.length,3);
  assert.ok(reads.includes("api/market_focus_day.php"));
  reads.length=0;
  await page.locator("#zero").click();await result();
  assert.equal(reads.length,0);
  assert.equal(await plot.count(),0);
  await page.locator("#four").click();await result();
  const rows=page.locator("tr[data-isin-row]");
  assert.equal(await rows.count(),27);
  assert.equal(await page.locator("#observation-table thead th:visible").count(),12);
  assert.equal(await page.locator("#requests").innerText(),"5");
  assert.equal(await page.locator(".volume-center strong").innerText(),"14");
  assert.equal(reads.filter(r=>r.includes("part=volume")).length,1);
  assert.equal(reads.filter(r=>r.includes("part=quotes")).length,1);
  await page.locator("#table-breakdown summary").click();
  assert.equal(await page.locator("#time-quotes td").first().innerText(),"8,3");
  for(const id of ["build","frame","prices","charts","age","volume","pressure","total"])
    assert.match(await page.locator("#t-"+id).innerText(),/\d/);
  if(process.env.M2_SHOTS)await page.locator("#table-breakdown .breakdown-body").screenshot({path:process.env.M2_SHOTS+"/isin-"+width+".png"});
  await page.keyboard.press("Escape");
  if(process.env.M2_SHOTS)await rows.first().screenshot({path:process.env.M2_SHOTS+"/isin-row-"+width+".png"});
  for(const [key,n] of [["watch",13],["other",14],["all",27]]){
    await page.locator("[data-watch-filter="+key+"]").click();
    assert.equal(await rows.count(),n);
  }
  await page.locator('[data-isin-sort="2"]').click();
  await page.locator("#isin-find").fill(holdings[2].isin);
  assert.equal(await rows.count(),1);
  await page.locator("#isin-find").fill("");
  assert.equal(await rows.count(),27);
  assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage)),[]);
  assert.equal(reads.length,5);
  const toggle=rows.first().locator("[data-isin-details-toggle]");
  await toggle.click();
  const panel=page.locator(".market-detail-row");
  await panel.waitFor();
  await page.waitForFunction(()=>!document.querySelector(".market-detail-row").innerText.includes("Wird geladen"));
  assert.equal(reads.length,6);
  assert.match(reads.at(-1),/market.php\?view=detail&isin=/);
  assert.doesNotMatch(await panel.innerText(),/Abruf fehlgeschlagen/);
  assert.equal(await panel.locator(".market-tracking-actions").count(),0);
  await toggle.click();
  await panel.waitFor({state:"detached"});
  await page.locator("#history summary").click();
  assert.equal(await page.locator("#results tr").count(),1);
  assert.equal(await page.locator("#results tr").first().locator("td").count(),9);
  await page.keyboard.press("Escape");
  failTable=true;
  await page.reload();
  await page.locator("#repeat:enabled").waitFor();
  assert.match(await page.locator("#state").innerText(),/nicht gewertet/);
  assert.equal(await plot.count(),14);
  assert.equal(await page.locator(".volume-center strong").innerText(),"14");
  assert.equal(await rows.count(),0);
  assert.deepEqual(errors,[]);
  console.log("PASS Chrome",width,"stages 4/3/2/1/0, ring, totals, 27 rows, local filters, request sharing, timings, failure isolation");
  await page.close();
}
(async()=>{
  const browser=await chromium.launch({channel:"chrome"});
  try{for(const width of [1680,1024,390])await run(browser,width);}
  finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
