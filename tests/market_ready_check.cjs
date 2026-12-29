// Exercise the real market navigation. A slow data source must not vanish from the timing.
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const code = fs.readFileSync(__dirname + "/../assets/js/navigation.js", "utf8");
const flush = () => new Promise(setImmediate);
async function check(useChannel, page="market") {
  const url = "https://example.test/"+page+".html";
  const link = {href:url, dataset:{page}};
  const nav = {querySelectorAll:()=>[link], querySelector:()=>link,
    closest:()=>({getBoundingClientRect:()=>({height:80})})};
  const time = {setAttribute(){},removeAttribute(){}};
  const document = {readyState:"loading",body:{hasAttribute:()=>true},
    querySelector:key=>key==="[data-site-nav]"?nav:time, getElementById:()=>({}),
    documentElement:{style:{setProperty(){}}},addEventListener(){}};
  const frames=[],tasks=[],releases=[];
  const module = {mount:()=>({ready:new Promise(resolve=>releases.push(resolve))})};
  let loaded;
  const window = {addEventListener(name,fn){if(name==="load")loaded=fn;},MosaIsinLookup:module,MosaMarketSentiment:module,MosaWeek:module,MosaHealth:module,MosaTickets:module};
  const context = {location:{href:url},document,window,URL,performance:{now:()=>2350},
    requestAnimationFrame:cb=>frames.push(cb),ResizeObserver:class{observe(){}}};
  if(useChannel) context.MessageChannel = class {
    port1={close(){}};
    port2={close(){},postMessage:()=>tasks.push(()=>this.port1.onmessage())};
  };
  vm.runInNewContext(code,context);
  assert.equal(releases.length,["week","health","tickets"].includes(page)?1:page==="market"?2:0);
  await flush();
  assert.equal(frames.length,0);
  loaded();
  for(const release of releases) {
    await flush();
    assert.equal(frames.length,0);
    release();
  }
  await flush();
  assert.equal(frames.length,1);
  frames.shift()();await flush();
  assert.equal(time.textContent,"— ms");
  (useChannel?tasks:frames).shift()();await flush();
  assert.equal(time.textContent,"2,35 s");
}
async function main(){
  for(const page of ["overview","market","week","health","tickets","home","ai","doku"]){
    await check(true,page);
    await check(false,page);
  }
  console.log("PASS shared readiness after document, view data and rendering with both scheduling paths");
}
main().catch(error=>{console.error(error);process.exitCode=1;});
