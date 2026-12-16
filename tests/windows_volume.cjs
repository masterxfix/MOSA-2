// Disposable Windows runner only. The PHP fixture has no external data connection.
const fs=require("node:fs"), os=require("node:os"), path=require("node:path");
const assert=require("node:assert/strict");
const {spawn,execFileSync}=require("node:child_process");
const {chromium}=require("playwright-core");
const folder=fs.mkdtempSync(path.join(os.tmpdir(),"m2-chrome-"));
const env={...process.env,M2_VOLUME_FIXTURE:folder};
const script="tests/volume_fixture.php";
async function compare(){
  let server,browser;
  try {
    // The existing fixture requires a legacy marker. Only /new/ is requested.
    fs.writeFileSync(path.join(folder,"old.php"),"<?php exit;");
    execFileSync("php",[script],{env,stdio:"inherit"});
    server=spawn("php",["-S","127.0.0.1:18763",script],{env,stdio:"ignore"});
    browser=await chromium.launch({channel:"chrome",headless:true});
    for(const n of [23,50,100])for(const mode of ["raw","prepared"]){
      const samples=[];
      for(let i=0;i<3;i++){
        const page=await browser.newPage();
        await page.route("**/*",route=>new URL(route.request().url()).origin==="http://127.0.0.1:18763"?route.continue():route.abort());
        page.on("pageerror",error=>console.error("fixture script",error.message));
        page.on("response",response=>{
          if(response.url().includes("view=registered") && !response.ok())console.error("fixture HTTP",response.status());
        });
        await page.goto("http://127.0.0.1:18763/new/"+n+"/"+mode+"/marktdaten.html");
        await page.waitForFunction(()=>document.querySelector("[data-data-ready-ms]"),null,{timeout:15000});
        const actual=await page.evaluate(()=>({
          volumes:document.querySelectorAll("tbody td[data-volume-level]:not([data-volume-level='unknown'])[title*='12:00 Uhr']").length,
          pressure:document.querySelectorAll("tbody td[data-pressure='up'][title*='12:00 Uhr'],tbody td[data-pressure='down'][title*='12:00 Uhr']").length,
          total:document.querySelectorAll("tbody tr").length,
          median:document.querySelector(".volume-verdict")?.innerText,
          sample:[...document.querySelectorAll("tbody tr:first-child td[title]")].map(c=>c.title.slice(0,90))
        }));
        if(actual.volumes!==n || actual.pressure!==n)console.error("fixture diagnostics",JSON.stringify(actual));
        assert.equal(actual.volumes,n,"Every fixture title must have a qualified volume");
        assert.equal(actual.pressure,n,"Every fixture title must have directional pressure");
        assert.match(actual.median,/Median/);
        samples.push(await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(Math.round(performance.now())))))));
        const parts=await page.evaluate(()=>{
          const req=performance.getEntriesByType("resource").find(r=>r.name.includes("view=registered"));
          if(!req)throw Error("Missing registered request");
          return [Math.round(req.startTime),Math.round(req.duration),Math.round(req.responseEnd)];
        });
        const record=fs.readFileSync(path.join(folder,"metrics.csv"),"utf8").trim().split("\n").at(-1).split(",");
        if(record[0]!=="new-"+mode || Number(record[1])!==n)throw Error("Unexpected fixture");
        console.log("M2_TIMING",JSON.stringify({n,mode,sample:i+1,total:samples.at(-1),start:parts[0],
          request:parts[1],afterResponse:samples.at(-1)-parts[2],queries:Number(record[3]),php:Number(record[4])}));
        await page.close();
      }
      console.log("M2_WINDOWS",n,mode,samples,"median",samples.slice().sort((a,b)=>a-b)[1]);
    }
    // Fail the first registered request only. Exercise the normal 30 s retry.
    const retry=await browser.newPage();
    let attempts=0;
    await retry.route("**/*",route=>{
      const url=new URL(route.request().url());
      if(url.origin!=="http://127.0.0.1:18763")return route.abort();
      if(url.searchParams.get("view")==="registered" && ++attempts===1)
        return route.fulfill({status:503,contentType:"application/json",body:'{"status":"error"}'});
      return route.continue();
    });
    await retry.goto("http://127.0.0.1:18763/new/23/prepared/marktdaten.html");
    await retry.locator("tbody").getByText("Wertpapiere derzeit nicht verfügbar.",{exact:true}).waitFor({timeout:8000});
    await retry.waitForFunction(()=>document.querySelectorAll("tbody td[data-volume-level][title*='12:00 Uhr']").length===23,null,{timeout:42000});
    console.log("PASS HTTP 503 on first read, error visible, automatic recovery 23/23",attempts);
    await retry.close();
  }finally{
    if(browser)await browser.close();
    if(server && server.exitCode===null)await new Promise(resolve=>{server.once("exit",resolve);server.kill();});
    fs.rmSync(folder,{recursive:true,force:true,maxRetries:3});
  }
}
compare().catch(e=>{console.error(e);process.exitCode=1;});
