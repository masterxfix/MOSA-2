// Exercise the real session chart with browser-generated touch input, without a live account.
const {chromium}=require("playwright-core");
const assert=require("node:assert/strict");
async function run(){
  const browser=await chromium.launch({channel:"chrome"});
  try{
    for(const width of [360,390]){
      const page=await browser.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true});
      await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><main style="width:92%;margin:auto"><div class="market-focus"><p class="eyebrow"></p><div class="sentiment-periods"></div><div id="body"></div></div></main>');
      await page.addStyleTag({path:"assets/css/main.css"});
      for(const module of ["market_indicators","session_chart"])await page.addScriptTag({path:"assets/js/"+module+".js"});
      await page.evaluate(()=>{
        const config=window.MosaIndicators.configs.find(c=>c.id==="vix");
        const chart=window.MosaSessionChart.mount(document.querySelector(".market-focus"),document.querySelector("#body"),config);
        chart.draw("five",[7,8,9,10,11].map((d,i)=>[Date.UTC(2026,11,d,17)/1000,21+i]),{},false);
      });
      const plot=page.getByRole("slider"), r=await plot.boundingBox();
      const session=await page.context().newCDPSession(page);
      const touch=(type,x)=>session.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x:r.x+r.width*x,y:r.y+r.height/2}]});
      await touch("touchStart",.01);
      await page.waitForFunction(()=>document.querySelector('[role=slider]').getAttribute('aria-valuenow')==="1");
      for(const x of [.25,.5,.75,.99])await touch("touchMove",x);
      await touch("touchEnd");
      await page.waitForFunction(()=>document.querySelector('[role=slider]').getAttribute('aria-valuenow')==="5");
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      console.log("PASS emulated swipe",width,await plot.getAttribute("aria-valuetext"));
      await page.close();
    }
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
