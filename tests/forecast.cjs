const test=require("node:test");
const assert=require("node:assert/strict");
const {E}=require("./fixtures/isin_dom.cjs");
const {courseScale}=require("../assets/js/isin/chartScale");
const {createChartReader}=require("../assets/js/isin/chartData");
const {weeklyPilot,forecast,paintFan,comparison,forecastPanel}=require("../assets/js/isin/chartForecast");
const isin="DE000A0JBPG2",monday=Date.parse("2026-12-21T00:00:00+01:00")/1000;
const nvda="US67066G1040";
const start=monday+12*3600,day=86400;
const data={isin,model:"eur-log-rms-10-v1",status:"fixed",price:4.5,start,issued:start+24,sigma:.023,
  targets:[1,2].map(n=>({time:start+n*day,bands:[-2,-1,1,2].map(k=>4.5*Math.exp(k*.023*Math.sqrt(n)))}))};
const node=(tag,cls,label)=>{const el=new E(tag);el.className=cls;if(label!=null)el.textContent=label;return el;};

test("PNE and Nvidia only, no portfolio, other periods or cross-week leakage",()=>{
  assert.equal(weeklyPilot(isin,"week",false),true);
  assert.equal(weeklyPilot(nvda,"week",false),true);
  const second={...data,isin:nvda};
  assert.equal(forecast(second,monday,start,nvda),second);
  assert.equal(forecast(data,monday,start,nvda),null);
  assert.equal(forecast(second,monday,start,isin),null);
  assert.equal(weeklyPilot(nvda,"five",false),false);
  assert.equal(weeklyPilot(nvda,"week",true),false);
  for(const period of ["day","five","all"])assert.equal(weeklyPilot(isin,period,false),false);
  assert.equal(weeklyPilot("DE0005936124","week",false),false);
  assert.equal(weeklyPilot(isin,"week",true),false);
  assert.equal(forecast(data,monday,start,isin),data);
  assert.equal(forecast(data,monday+7*day,start+8*day,isin),null);
  for(const change of [{price:NaN},{sigma:-1},{start:start+5},{targets:[]},{targets:[null]},
    {targets:[{...data.targets[0],time:start+5*day}]},{targets:[{...data.targets[0],bands:[1,1,1,2]}]}])
    assert.equal(forecast({...data,...change},monday,start,isin),null);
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
  assert.match(svg.getAttribute("aria-label"),/für PNE/);
  const other=new E("svg");
  paintFan(other,{...data,isin:nvda},monday,y);
  assert.match(other.getAttribute("aria-label"),/für Nvidia/);
  assert.doesNotMatch(other.getAttribute("aria-label"),/PNE/);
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
  forecastPanel(body,node,data,data);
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

test("Eight of ten closes and conditional date without imaginary forecast or hit",()=>{
  const body=new E();
  const zeros={n:0,inner:0,outer:0,outside:0,error:null,width:null,pending:0,missing:0};
  const stats={model:data.model,rows:{[isin]:{...zeros,pending:2},[nvda]:zeros},paired:{[isin]:zeros,[nvda]:zeros}};
  const waiting={isin:nvda,status:"history",available:8,missing:["2026-12-07","2026-12-08"],earliest:"2026-12-28",stats};
  forecastPanel(body,node,null,waiting);
  const panel=body.children[0];
  assert.equal(panel.dataset.isin,nvda);
  assert.match(panel.textContent,/8 von 10 Tagesendständen/);
  assert.match(panel.textContent,/07\.12\.26 und 08\.12\.26/);
  assert.match(panel.textContent,/Frühestens 28\.12\.26/);
  assert.match(panel.textContent,/Noch keine gemeinsamen Prüftage/);
  assert.match(panel.textContent,/Ausstehend20/);
  assert.doesNotMatch(panel.textContent,/Fixiert|Mitte 4|Trefferquote|0 ?%|undefined/);
  const scored={n:1,inner:1,outer:0,outside:0,error:.021,width:.20,pending:0,missing:0};
  const group={[isin]:scored,[nvda]:scored};
  const ready={...data,isin:nvda,stats:{model:data.model,rows:group,paired:group}};
  body.map={".course-forecast":panel};
  forecastPanel(body,node,ready,ready);
  assert.match(panel.textContent,/1 gemeinsamer Prüftag/);
  assert.match(panel.textContent,/Direktvergleich/);
  assert.match(panel.textContent,/Ø Abweichung2,1\s*%/);
  assert.match(panel.textContent,/Ø Fächerbreite20\s*%/);
  assert.doesNotMatch(panel.textContent,/Vorbereitung|Frühestens/);
});
test("A partner checkpoint is refreshed even when the displayed quote is unchanged",async t=>{
  let count=0;
  t.mock.method(global,"fetch",async ()=>{
    count++;
    return {ok:true,json:async()=>({isin:nvda,ranges:{week:{forecast:{isin:nvda,status:"history",stats:{next:start+day}}}}})};
  });
  const reader=createChartReader(new AbortController().signal,()=>{}),quote={currency:"EUR",price:"132.04"};
  reader.select(nvda,quote,true,start*1000);
  await new Promise(setImmediate);
  reader.select(nvda,quote,true,(start+day)*1000);
  await new Promise(setImmediate);
  reader.select(nvda,quote,true,(start+day+30)*1000);
  assert.equal(count,2);
});

test("Directional replay is separate, labelled, and never obscures actual prices",()=>{
  const {directionLabels}=require("../assets/js/isin/chartForecast");
  const direction={model:"eur-clock-replay-60-v1",status:"fixed",isin,start,fanIssued:data.issued,
    middle:data.price,issued:start+3600,quote:[start+3590,4.4],
    rows:data.targets.map((t,i)=>({time:t.time,above:3+i,below:5-i,equal:1,percentAbove:i?50:40}))};
  const source={...data,direction};
  const draw=(s,end=start+3600)=>{
    const plot=new E();
    directionLabels(plot,(...args)=>Object.assign(node(...args),{style:{}}),s,monday,()=>51,end);
    return plot;
  };
  const labels=draw(source);
  assert.deepEqual(labels.children.map(x=>x.textContent),["↑ 40 %","↓ 60 %","↑ 50 %","↓ 50 %"]);
  assert.equal(labels.children[0].style.left,"30%");
  assert.equal(labels.children[3].style.left,"50%");
  assert.equal(draw(source,start+day-60).children.length,2);
  assert.equal(draw({...source,isin:nvda}).children.length,0);
  assert.equal(draw({...source,direction:{...direction,middle:4}}).children.length,0);
  assert.equal(draw({...source,direction:{...direction,rows:[{...direction.rows[0],percentAbove:99},direction.rows[1]]}}).children.length,0);
  const panel=new E();
  const actual={...source,targets:source.targets.map(t=>({...t,actual:[t.time,data.price]}))};
  forecastPanel(panel,node,actual,actual);
  assert.match(panel.textContent,/Richtung · Test/);
  assert.match(panel.textContent,/40 % darüber↓ 60 % darunter8 Fälle/);
  assert.match(panel.textContent,/Ist · auf der Mitte/);
  assert.equal(draw(actual).children.length,0);
  const waiting={...data,direction:{status:"history"}};
  const empty=new E();
  forecastPanel(empty,node,waiting,waiting);
  assert.match(empty.textContent,/Weniger als fünf/);
  assert.doesNotMatch(empty.textContent,/↑|↓/);
});

test("PNE keeps manual forecast separate from impulse milestones",()=>{
  const body=new E();
  const manual={base:4.565,target:4.585,issued:start,time:start+day,bands:[[4,5],[3,6],[4.5,4.6]]};
  const item={...manual,actual:[start+day,4.585],errors:[.01,0],correct:[false,true],hits:[true,true,true],widths:[.1,.2,.05]};
  forecastPanel(body,node,data,{...data,trials:{manual,rows:Array(9).fill(item)}});
  assert.match(body.textContent,/4,585/);
  assert.doesNotMatch(body.textContent,/Erste 10 Fälle/);
  forecastPanel(body,node,data,{...data,trials:{manual,rows:Array(10).fill(item)}});
  assert.match(body.textContent,/Erste 10 Fälle/);
});
