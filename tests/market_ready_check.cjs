// Exercise the real market navigation. A slow data source must not vanish from the timing.
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const code = fs.readFileSync(__dirname + "/../assets/js/navigation.js", "utf8");
const flush = () => new Promise(setImmediate);
async function check(useChannel, page="market") {
  const url = "https://example.test/"+(page==="week"?"wochenanalyse":"marktdaten")+".html";
  const link = {href:url, dataset:{page}};
  const nav = {querySelectorAll:()=>[link], querySelector:()=>link,
    closest:()=>({getBoundingClientRect:()=>({height:80})})};
  const time = {setAttribute(){},removeAttribute(){}};
  const document = {readyState:"complete",body:{hasAttribute:()=>true},
    querySelector:key=>key==="[data-site-nav]"?nav:time, getElementById:()=>({}),
    documentElement:{style:{setProperty(){}}},addEventListener(){}};
  const frames=[],tasks=[],releases=[];
  const module = {mount:()=>({ready:new Promise(resolve=>releases.push(resolve))})};
  const window = {addEventListener(){},MosaIsinLookup:module,MosaMarketSentiment:module,MosaWeek:module};
  const context = {location:{href:url},document,window,URL,performance:{now:()=>2350},
    requestAnimationFrame:cb=>frames.push(cb),ResizeObserver:class{observe(){}}};
  if(useChannel) context.MessageChannel = class {
    port1={close(){}};
    port2={close(){},postMessage:()=>tasks.push(()=>this.port1.onmessage())};
  };
  vm.runInNewContext(code,context);
  assert.equal(releases.length,page==="week"?1:2);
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
check(true).then(()=>check(false)).then(()=>check(true,"week")).then(()=>check(false,"week"))
  .then(()=>console.log("PASS market and weekly readiness after data and rendering"));
