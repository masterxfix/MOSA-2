// Disposable Windows runner only. The PHP fixture has no external data connection.
const fs=require("node:fs"), os=require("node:os"), path=require("node:path");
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
        await page.goto("http://127.0.0.1:18763/new/"+n+"/"+mode+"/marktdaten.html");
        await page.waitForFunction(count=>[...document.querySelectorAll("tbody td[title]")].filter(c=>c.title.includes("12:00 Uhr")&&c.title.includes("Geschätzt")).length===count,n,{timeout:15000});
        samples.push(await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(Math.round(performance.now())))))));
        await page.close();
      }
      console.log("M2_WINDOWS",n,mode,samples,"median",samples.slice().sort((a,b)=>a-b)[1]);
    }
  }finally{
    if(browser)await browser.close();
    if(server && server.exitCode===null)await new Promise(resolve=>{server.once("exit",resolve);server.kill();});
    fs.rmSync(folder,{recursive:true,force:true,maxRetries:3});
  }
}
compare().catch(e=>{console.error(e);process.exitCode=1;});
