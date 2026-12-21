const test=require("node:test");
const assert=require("node:assert/strict");
const {E}=require("./fixtures/isin_dom.cjs");
const {courseScale}=require("../assets/js/isin/chartScale");
const {createChartReader}=require("../assets/js/isin/chartData");
const {weeklyPilot,forecast,paintFan,comparison,forecastPanel}=require("../assets/js/isin/chartForecast");
const isin="DE000A0JBPG2",monday=Date.parse("2026-12-21T00:00:00+01:00")/1000;
const start=monday+12*3600,day=86400;
const data={isin,model:"eur-log-rms-10-v1",status:"fixed",price:4.5,start,issued:start+24,sigma:.023,
  targets:[1,2].map(n=>({time:start+n*day,bands:[-2,-1,1,2].map(k=>4.5*Math.exp(k*.023*Math.sqrt(n)))}))};
const node=(tag,cls,label)=>{const el=new E(tag);el.className=cls;if(label!=null)el.textContent=label;return el;};

test("PNE only, no portfolio, other periods or cross-week leakage",()=>{
  assert.equal(weeklyPilot(isin,"week",false),true);
  for(const period of ["day","five","all"])assert.equal(weeklyPilot(isin,period,false),false);
  assert.equal(weeklyPilot("DE0005936124","week",false),false);
  assert.equal(weeklyPilot(isin,"week",true),false);
  assert.equal(forecast(data,monday,start),data);
  assert.equal(forecast(data,monday+7*day,start+8*day),null);
  for(const change of [{price:NaN},{sigma:-1},{start:start+5},{targets:[]},{targets:[null]},
    {targets:[{...data.targets[0],time:start+5*day}]},{targets:[{...data.targets[0],bands:[1,1,1,2]}]}])
    assert.equal(forecast({...data,...change},monday,start),null);
});
test("Saved bounds and measured course share coordinates without extending the price series",t=>{
  const original=global.document;
  global.document={createElementNS:(_,tag)=>new E(tag)};
  t.after(()=>{global.document=original;});
  const points=[[start-600,4.51],[start,4.5]];
  const scale=courseScale(points,"week");
  assert.equal(scale.monday,monday);
  const svg=new E("svg");
  const y=p=>50-(p-4.5)*100;
  paintFan(svg,data,monday,y);
  assert.equal(svg.children.length,6);
  assert.equal(svg.children[2].getAttribute("points"),"64.00,50.00 192.00,50.00");
  assert.equal(svg.children[5].getAttribute("points"),"192.00,50.00 320.00,50.00");
  assert.ok(svg.children[3].getAttribute("points").includes("320.00,"+y(data.targets[1].bands[0]).toFixed(2)));
  assert.equal(scale.xs.at(-1),.1);
  assert.equal(points.length,2);
});
test("Pending, missing and all three comparison outcomes are distinct",()=>{
  const t=data.targets[0],show=value=>comparison({...t,actual:[t.time,value]});
  assert.equal(comparison(t),"ausstehend");
  assert.match(comparison({...t,actual:null}),/kein zeitnaher Kurs/);
  assert.match(show(t.bands[1]),/im Innenband/);
  assert.match(show(t.bands[3]),/im Außenband/);
  assert.match(show(t.bands[0]-.01),/außerhalb/);
  const body=new E();
  forecastPanel(body,node,data,"fixed");
  assert.match(body.textContent,/Prognose · Experiment/);
  assert.match(body.textContent,/12:00:24/);
  assert.match(body.textContent,/22\.12\./);
  assert.doesNotMatch(body.textContent,/24\.12\./);
  body.map={".course-forecast":body.children[0]};
  forecastPanel(body,node,null,null);
  assert.equal(body.children.length,0);
});
test("Explicit first week read, then reuse until a quote or due checkpoint changes",async t=>{
  const calls=[];
  t.mock.method(global,"fetch",async (_,options)=>{
    calls.push(options.headers);
    return {ok:true,json:async()=>({isin,ranges:{week:options.headers["X-M2-Forecast"]?{forecast:data}:{}}})};
  });
  const reader=createChartReader(new AbortController().signal,()=>{}),quote={currency:"EUR",price:"4.50"};
  reader.select(isin,quote);
  await new Promise(setImmediate);
  const request=reader.select(isin,quote,true,start*1000);
  await new Promise(setImmediate);
  assert.equal(request,reader.select(isin,quote));
  assert.equal(request,reader.select(isin,quote,true,(start+day-1)*1000));
  assert.deepEqual(calls,[{},{"X-M2-Forecast":"week"}]);
  const second=reader.select(isin,quote,true,(start+day)*1000);
  await new Promise(setImmediate);
  assert.notEqual(request,second);
  assert.equal(second,reader.select(isin,quote,true,(start+day+30)*1000));
  assert.equal(calls.length,3);
});
