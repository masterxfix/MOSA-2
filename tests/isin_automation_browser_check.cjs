const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {E}=require('./fixtures/isin_dom.cjs');
const script=fs.readFileSync(__dirname+'/../assets/js/isin_bundle.js','utf8');
const key='mosa2-isin-lookup-v1', a='DE0007030009', b='DE0005313704';
const base=Date.parse('2026-11-08T12:00:00Z');
const initial=[{isin:a,name:'Alpha',quotes:[],errors:[]},{isin:b,name:'Beta',quotes:[],errors:[]}];
const asset=(isin,name,price)=>({isin,name,price,source:'Tradegate',venue:'Tradegate BSX',
  quote_type:'Mid',currency:'EUR',market_at:'2026-11-08 11:59:00.000000Z',
  observed_at:'2026-11-08 11:59:10.000000Z',status:'stored'});
const stored=[asset(a,'Alpha','10.00'),asset(b,'Beta','20.00')];
const flush=()=>new Promise(setImmediate);
function harness({withClock=false,portfolio_day,reducedMotion=false,market=true,entries=initial,lifecycle=false,actions=false,completeGroup=false,volume=false,dbRegistry=false,registered=[],initialItems=stored,clock=base,registerBusy=0,registerConflict=null}={}){
  let ms=0,timerId=0,http=200,items=initialItems,hold=false,release,active=0,maxActive=0,writes=0,focused=true,registryAttempts=0;
  const timers=new Map(),calls=[],events={},windowEvents={};
  const storage=new Map([[key,JSON.stringify(entries)],['mosa2-isin-automation-v1','{"enabled":false}']]);
  const form=new E('form'),input=new E('input'),submit=new E('button'),refresh=new E('button');
  const table=new E('tbody'),root=new E('body'),summary=new E('span'),countdown=new E('span');
  const clockHeader=new E("th");
  if(withClock){
    clockHeader.textContent="Nächster Kurs";clockHeader.hidden=true;
    table.dataset.dailyReturn="";table.dataset.impulse="";
  }
  if(actions)table.dataset.isinActions='';
  if(volume)table.dataset.volumeRating='';
  const marketNode=market?new E('section'):null;
  const observationCount=new E('span');
  if(dbRegistry && marketNode)marketNode.dataset.marketRegistry='';
  const error=new E('p');error.hidden=true;
  form.parentElement={querySelector:selector=>selector==='[data-isin-error]'?error:null};
  form.map={'[data-isin-input]':input,'button[type=submit]':submit};
  const document={hidden:false,hasFocus:()=>focused,querySelectorAll:selector=>({
    '[data-isin-form]':[form],'[data-isin-refresh]':market?[refresh]:[],'[data-isin-table]':market?[table]:[],
    '[data-isin-summary]':market?[summary]:[]
  }[selector]??[]),querySelector:selector=>({
    '[data-isin-stored-quotes]':root,'[data-isin-market-view]':marketNode,
    '[data-quote-countdown]':withClock?clockHeader:null,
    '[data-isin-next-check]':market?countdown:null,
    '[data-observation-count]':market?observationCount:null,
    '[data-volume-rating]':volume?table:null,
    '[data-site-shell]':lifecycle?root:null
  }[selector]??null),createTextNode:value=>{const node=new E('#text');node.textContent=value;return node;},createElementNS:(_,tag)=>new E(tag),createElement:tag=>{
    const node=new E(tag);
    if(withClock)node.style={setProperty(){}};
    return node;
  },addEventListener:(name,fn)=>{
    const prior=events[name];
    events[name]=prior?()=>{prior();fn();}:fn;
  }};
  class TestDate extends Date {constructor(...args){super(...(args.length?args:[TestDate.now()]));} static now(){return clock+ms;}}
  const setTimeout=(fn,delay)=>{timers.set(++timerId,{at:ms+delay,fn});return timerId;};
  const clearTimeout=id=>timers.delete(id);
  async function advance(delay){
    const target=ms+delay;
    for(;;){
      const next=[...timers].filter(([,timer])=>timer.at<=target).sort(([,x],[,y])=>x.at-y.at)[0];
      if(!next)break;
      const [id,timer]=next;timers.delete(id);ms=timer.at;timer.fn();await flush();
    }
    ms=target;await flush();
  }
  async function fetch(url,opts){
    calls.push({url,at:ms,opts});active++;maxActive=Math.max(maxActive,active);
    try{
      if(url==='api/market_registry.php') {
        if(opts.method==='GET')return {ok:true,status:200,json:async()=>({status:'ok',csrf:'test-csrf'})};
        assert.equal(opts.method,'POST','Registration uses the existing CSRF-protected endpoint');
        const action=JSON.parse(opts.body);
        assert.equal(action.action,'register');
        assert.equal(action.csrf,'test-csrf');
        registryAttempts++;
        if(registerConflict!==null)return {ok:false,status:409,json:async()=>({status:'error',code:registerConflict})};
        if(registryAttempts<=registerBusy)return {ok:false,status:409,json:async()=>({status:'error',code:'COLLECTOR_BUSY'})};
        registered=[...registered,{isin:action.isin,name:action.isin,asset_class:'unknown'}];
        return {ok:true,status:200,json:async()=>({status:'registered',isin:action.isin,readback:'passed'})};
      }
      if(url===(market?'api/market.php?view=registered':'api/market.php?view=best')){
        assert.equal(opts.method,undefined,'The background read is a GET');
        assert.equal(opts.credentials,'same-origin');
        assert.equal(opts.cache,'no-store');
        if(hold)await new Promise(resolve=>{release=resolve;});
        const ratings={status:"ok",errors:0,items:{[a]:{rating:{level:'normal',percent:100,days:4,until:'12:00',venues:['test']}}}};
        if(completeGroup)ratings.group={levels:{},total:0};
        return {ok:http===200,status:http,json:async()=>({status:'ok',as_of:new TestDate().toISOString().replace('Z',String(calls.length).padStart(3,'0')+'Z'),items,registered,portfolio_day,volume:ratings})};
      }
      assert.equal(url,'api/isin_quote.php');
      assert.equal(opts.method,'POST');
      assert.equal(opts.headers['X-MOSA2-Quote-Intent'],'manual');
      const {isin,provider}=JSON.parse(opts.body);
      assert.equal(provider,'all');
      const providers=['lang_schwarz_quote','lang_schwarz_trade','tradegate_quote','tradegate_trade','boerse_frankfurt_trade','yahoo_home_market'];
      const records=providers.map(provider=>({isin,provider,status:'ok',source:'Tradegate',currency:'EUR',price:'30.00',quote_type:'Trade',
        market_at:'2026-11-08T12:00:00Z',captured_at:'2026-11-08T12:00:10Z'}));
      return {ok:true,status:200,body:null,json:async()=>({status:'ok',isin,name:'Manual AG',records})};
    }finally{active--;}
  }
  const localStorage={getItem:k=>storage.get(k),setItem:(k,v)=>{writes++;storage.set(k,v);},
    removeItem:k=>{writes++;storage.delete(k);}};
  const sandbox={document,window:{matchMedia:query=>({matches:reducedMotion && query==="(prefers-reduced-motion: reduce)"}),addEventListener:(name,fn)=>{windowEvents[name]=fn;}},localStorage,fetch,AbortController,AbortSignal,
    Date:TestDate,performance:{now:()=>ms},setTimeout,clearTimeout,requestAnimationFrame:fn=>fn()};
  vm.runInNewContext(fs.readFileSync(__dirname+"/../assets/js/rolling_number.js","utf8"),sandbox);
  vm.runInNewContext(script,sandbox);
  root.querySelector=document.querySelector;
  root.querySelectorAll=document.querySelectorAll;
  return {clockHeader,table,input,form,refresh,root,summary,countdown,observationCount,calls,error,storage,advance,
    prepare(signal){return sandbox.MosaIsinLookup.prepare(signal);},
    mount(first){return sandbox.MosaIsinLookup.mount(root,first);},
    get writes(){return writes;},get maxActive(){return maxActive;},get registryAttempts(){return registryAttempts;},
    hide(value){document.hidden=value;events.visibilitychange();},
    focus(value){focused=value;windowEvents[value?"focus":"blur"]?.();},
    update(value){items=value;},setRegistered(value){registered=value;},status(value){http=value;},
    hold(){hold=true;},release(){hold=false;release();}};
}

(async()=>{
  {
    const parallel=harness({lifecycle:true,volume:true,completeGroup:true});
    const menu=new AbortController();
    parallel.hold();
    const first=parallel.prepare(menu.signal);
    assert.equal(parallel.calls.length,1,"Begin registered read with fragment request");
    await parallel.advance(750);
    const started=parallel.mount(first);
    let ready=false;
    started.ready.then(()=>{ready=true;});
    await flush();
    assert.equal(ready,false,"Wait for the prepared data even if the shell is ready");
    assert.equal(parallel.calls.length,1,"Do not request the same data twice");
    parallel.release();
    await started.ready;
    assert.equal(parallel.root.dataset.dataSuccess,"true");
    assert.equal(parallel.root.dataset.isinReadDurationMs,"750");
    await parallel.advance(29250);
    assert.equal(parallel.calls.length,2,"Next read follows the original 30 s clock");
    started.dispose();
    const abandoned=harness({lifecycle:true});
    const leaving=new AbortController();
    const unused=abandoned.prepare(leaving.signal);
    leaving.abort();
    assert.equal(unused.controller.signal.aborted,true);
    assert.equal(abandoned.prepare(leaving.signal),null);
  }
  const plan={start:base/1000-30,expected:base/1000+3,end:base/1000+3600};
  const timed=harness({withClock:true,dbRegistry:true,entries:[],lifecycle:true,
    initialItems:[{...stored[0],market_at:"2026-11-07T12:00:00Z"},stored[1]],registered:[
    {isin:a,name:"Alpha",quote_windows:{de:plan}},{isin:b,name:"Beta"}]});
  const mounted=timed.mount();
  await mounted.ready;
  const timedRow=timed.table.children[0],counter=timedRow.cells[3];
  assert.equal(timed.clockHeader.hidden,false);
  assert.equal(counter.textContent,"3 s");
  assert.match(counter.title,/Berlin/);
  assert.equal(timedRow.cells[4].dataset.label,"Tag %");
  assert.equal(timedRow.cells[5].dataset.label,"Impuls 5 Min.");
  assert.equal(timed.table.children[1].cells[3].textContent,"");
  assert.equal(timed.table.children[1].cells[3].hidden,false);
  await timed.advance(1000);
  assert.equal(counter.textContent,"2 s");
  timed.hide(true);await timed.advance(2000);
  assert.equal(counter.textContent,"2 s");
  timed.hide(false);await flush();
  assert.equal(counter.textContent,"Warte …");
  assert.equal(timed.calls.length,1,"Local ticks never fetch quotes");
  timed.update([{...stored[0],market_at:"2026-11-08T12:00:02Z",observed_at:"2026-11-08T12:00:04Z"},stored[1]]);
  await timed.advance(30000);
  assert.equal(counter.textContent,"","Same price, new timestamp");
  assert.equal(timed.clockHeader.hidden,true);
  assert.equal(counter.hidden,true);
  assert.equal(timedRow.cells[2].dataset.quotePhase,"active");
  mounted.dispose();
  {
    // One row across three snapshots: a live HKD price must not replace the EUR series.
    const monday=Date.parse("2026-12-21T01:46:50Z");
    const windows={de:{start:monday/1000+12000,expected:monday/1000+15600,end:monday/1000+70000},
      hk:{start:monday/1000-1010,expected:monday/1000+10,end:monday/1000+9500}};
    const listing={isin:a,name:"Alpha",quote_windows:windows};
    const euro={...stored[0],bid:"9.9",ask:"10.1",market_at:"2026-12-20T17:56:00Z",observed_at:"2026-12-20T17:57:00Z",
      history:[[monday/1000-28800,"9.95"],[monday/1000-28500,"10.00"]]};
    const daily={positions:{[a]:{daily_return:0.0123}}};
    const hkPoint={mic:"XHKG",currency:"HKD",kind:"minute",session:"2026-12-21",price:79,
      market_at:"2026-12-21T01:31:00Z",received:monday/1000+10,change:0.7};
    const dual=harness({clock:monday,withClock:true,dbRegistry:true,entries:[],lifecycle:true,
      initialItems:[euro],registered:[listing],portfolio_day:daily});
    const mountedDual=dual.mount();
    await mountedDual.ready;
    const cells=dual.table.children[0].cells;
    assert.equal(cells[3].textContent,"10 s");
    assert.equal(cells[2].getAttribute("aria-label"),"10,00 €");
    const trend=cells[7].textContent,history=cells[9].firstElementChild;
    assert.match(cells[4].textContent,/1,23/);
    dual.setRegistered([{...listing,hong_kong:hkPoint}]);
    await dual.advance(30000);
    assert.equal(dual.clockHeader.hidden,true);
    assert.equal(cells[2].getAttribute("aria-label"),"79,00 HKD");
    assert.equal(cells[2].dataset.direction,"neutral");
    assert.equal(cells[2].firstElementChild.dataset.priceLens,undefined);
    assert.equal(cells[2].dataset.quotePhase,"active");
    assert.equal(cells[10].textContent,"16 Min.");
    assert.match(cells[6].textContent,/€ · Geld 9,90/);
    assert.equal(cells[7].textContent,trend);
    assert.equal(cells[9].firstElementChild,history);
    assert.match(cells[4].textContent,/1,23/);
    assert.equal(cells[5].textContent,"—");
    dual.update([{...euro,market_at:"2026-12-21T01:47:21Z",observed_at:"2026-12-21T01:47:31Z"}]);
    await dual.advance(30000);
    assert.equal(cells[2].getAttribute("aria-label"),"10,00 €");
    assert.doesNotMatch(cells[2].title,/Hongkong/);
    assert.equal(cells[2].firstElementChild.dataset.priceLens,undefined);
    assert.equal(dual.clockHeader.hidden,true);
    assert.equal(dual.calls.length,3);
    mountedDual.dispose();
    const onlyHK=harness({clock:monday+30000,withClock:true,dbRegistry:true,entries:[],initialItems:[],
      registered:[{...listing,hong_kong:hkPoint}]});
    await flush();
    const hkCells=onlyHK.table.children[0].cells;
    assert.equal(hkCells[2].getAttribute("aria-label"),"79,00 HKD");
    for(const i of [4,5,6,7,9])assert.equal(hkCells[i].textContent,"—");
  }
  const session=has_session_volume=>[{isin:a,name:'Alpha',has_session_volume}];
  const archived = {price:10,currency:"EUR",mic:"XFRA",market_at:"2026-11-06T20:58:10Z"};
  const fallback = archive_price=>[{...session(false)[0],archive_price}];
  const reference=harness({dbRegistry:true,entries:[],registered:fallback(archived),initialItems:[]});
  await flush();
  const archiveCell=()=>reference.table.children[0].cells[2];
  assert.equal(archiveCell().dataset.archive,"true");
  assert.match(archiveCell().textContent,/Archiv/);
  assert.match(reference.table.children[0].cells[9].textContent,/Frankfurt/);
  assert.equal(reference.table.children[0].cells[4].textContent,"—");
  reference.update([stored[0]]);
  await reference.advance(30000);
  assert.equal(archiveCell().dataset.archive,undefined,"First live quote replaces even an identical archive price");
  assert.doesNotMatch(archiveCell().textContent,/Archiv/);
  reference.update([]);
  for(const invalid of [{mic:"XTST"},{currency:"USD"},{price:-1},{market_at:"2026-10-31T12:00:00Z"},{market_at:"2026-11-09T12:00:00Z"}]){
    reference.setRegistered(fallback({...archived,...invalid}));
    await reference.advance(30000);
    assert.equal(archiveCell().textContent,"—");
  }
  const volume=harness({dbRegistry:true,volume:true,entries:[],registered:session(false),initialItems:[stored[0]]});
  await flush();
  assert.equal(volume.calls.length,1,'No extra volume query without a session');
  assert.equal(volume.table.children[0].cells[10].title,'Keine vergleichbaren Volumendaten');
  const stable = harness({dbRegistry:true,volume:true,entries:[],registered:session(false),initialItems:[stored[0]]});
  await flush();
  const stableRow = stable.table.children[0];
  const initialAge = stableRow.cells[7].textContent;
  let volumeWrites = 0;
  const volumeCell = stableRow.cells[10];
  const setAttribute = volumeCell.setAttribute.bind(volumeCell);
  volumeCell.setAttribute = (...args) => { volumeWrites++; setAttribute(...args); };
  await stable.advance(30000);
  assert.notEqual(stableRow.cells[7].textContent, initialAge, 'Age advances on an unchanged observation');
  assert.equal(volumeWrites, 0, 'Unchanged volume is not repainted');
  assert.deepEqual(stable.calls.map(call => call.url), Array(2).fill('api/market.php?view=registered'));
  const ageBadge=stableRow.cells[7].firstElementChild;
  for (const [minutes,level] of [[4,undefined],[5,"warning"],[6,"late"],[7,"late"]]) {
    await stable.advance(minutes===4?120000:60000);
    assert.equal(ageBadge.textContent,minutes+" Min.");
    assert.equal(ageBadge.dataset.ageLevel,level);
  }
  stable.update([{...stored[0],market_at:"2026-11-08 12:06:00.000000Z",observed_at:"2026-11-08 12:06:00.000000Z"}]);
  await stable.advance(30000);
  assert.equal(stableRow.cells[7].firstElementChild,ageBadge);
  assert.equal(ageBadge.textContent,"0 Min.");
  assert.equal(ageBadge.dataset.ageLevel,undefined);
  volume.setRegistered(session(true));await volume.advance(30000);
  assert.equal(volume.calls.length,2,'First session in the same quarter hour must be rated');
  assert.equal(volume.table.children[0].cells[10].textContent,'Normal');
  volume.setRegistered(session(false));await volume.advance(30000);
  assert.equal(volume.calls.length,3);
  assert.equal(volume.table.children[0].cells[10].title,'Keine vergleichbaren Volumendaten');
  const counts=harness({entries:[],registered:[{isin:a,name:'Alpha'}]});
  await flush();
  assert.equal(counts.observationCount.textContent,'2','Count each visible ISIN once across registry and quotes');
  counts.update([]);await counts.advance(30000);
  assert.equal(counts.observationCount.textContent,'1','Registered rows count even without a quote');
  counts.setRegistered([]);await counts.advance(30000);
  assert.equal(counts.observationCount.textContent,'0');
  const movement = harness();
  await flush();
  const prices = () => movement.table.children.map(row => row.cells[2].dataset.direction);
  assert.deepEqual(prices(), ["neutral", "neutral"]);
  movement.update([{...stored[1],price:"19.00"}, {...stored[0],price:"11.00"}]);
  await movement.advance(30000);
  assert.deepEqual(prices(), ["up", "down"]);
  const amount = movement.table.children[0].cells[2].firstElementChild;
  assert.equal(amount.dataset.priceLens, "", "A changed price automatically opens the lens");
  const integer = amount.firstElementChild;
  const slot = integer.children[1];
  assert.equal(integer.textContent, "11");
  assert.equal(slot.dataset.roll, "up");
  assert.equal(slot.firstElementChild.dataset.from, "0");
  assert.equal(slot.textContent, "1");
  assert.equal(integer.children[0].tagName, "#text", "Unchanged digit stays still");
  const falling = movement.table.children[1].cells[2].firstElementChild.firstElementChild;
  assert.ok(falling.children.every(digit => digit.dataset.roll === "down"));
  for (const [target,animationName] of [[amount,"market-lens-open"],[slot.firstElementChild,"market-digit-roll"]]) {
    amount.events.animationend({target,animationName});
    assert.equal(amount.dataset.priceLens, "", "Lens stays open through the roll");
  }
  slot.firstElementChild.events.animationend();
  assert.equal(integer.textContent, "11");
  assert.ok(integer.children.every(child => child.tagName === "#text"),
    "Settled digits share the original text baseline, even while the magnifier is open");
  const fallingSlot = falling.children[0];
  fallingSlot.firstElementChild.events.animationcancel();
  assert.equal(falling.children[0].tagName, "#text", "Cancelled motion restores normal text");
  assert.equal(falling.textContent, "19");
  amount.events.animationend({target:amount,animationName:"market-lens-close"});
  assert.equal(amount.dataset.priceLens, undefined);
  const reduced=harness({reducedMotion:true});
  await flush();
  reduced.update([{...stored[0],price:"11.00"},stored[1]]);
  await reduced.advance(30000);
  const reducedPrice=reduced.table.children[0].cells[2];
  assert.equal(reducedPrice.getAttribute("aria-label"),"11,00 €");
  assert.equal(reducedPrice.firstElementChild.dataset.priceLens,undefined);
  assert.equal(reducedPrice.firstElementChild.firstElementChild.children.length,0);
  await movement.advance(30000);
  assert.deepEqual(prices(), ["up", "down"], "Reading the same observations preserves both directions");
  assert.equal(movement.table.children[0].cells[2].firstElementChild, amount, "Duplicate reads do not replay the roll");
  movement.update(stored.map((item, index) => ({...item, price: index ? "19.00" : "11.00",
    market_at: "2026-11-08 12:00:00.000000Z", observed_at: "2026-11-08 12:00:01.000000Z"})));
  await movement.advance(30000);
  assert.deepEqual(prices(), ["neutral", "neutral"]);
  movement.update([{...stored[0],currency:"USD",price:"12.00"}, {...stored[1],market_at:"2026-11-08 12:00:02.000000Z",observed_at:"2026-11-08 12:00:02.000000Z"}]);
  await movement.advance(30000);
  assert.deepEqual(prices(), ["neutral", "up"]);
  const chart=harness({initialItems:[{...stored[0],history:[[1794139080,"9"],[1794139140,"10"]]}]});
  await flush();
  const graphic=chart.table.children[0].cells[6].firstElementChild;
  assert.match(graphic.getAttribute("aria-label"), /9,00 → 10,00$/);
  assert.equal(graphic.children[0].getAttribute("points"),"2.00,22.00 62.00,2.00");
  assert.equal(graphic.children[1].getAttribute("fill"),"#52d397");
  const book=harness({initialItems:[{...stored[0],bid:"9.9",ask:"10.1"}, {...stored[1],bid:null,ask:"20.01"}]});
  await flush();
  const terms=()=>book.table.children.map(row=>row.cells[3].textContent);
  assert.deepEqual(terms(),["Geld 9,90 / Brief 10,10\nSpread 0,20 · 2 %","Brief 20,01"]);
  assert.equal(book.table.children[0].cells[3].dataset.label,"Geld / Brief");
  book.update([{...stored[0],bid:"9.91",ask:"10.09"}, stored[1]]);
  await book.advance(30000);
  const termsCell = book.table.children[0].cells[3];
  assert.match(termsCell.textContent, /^Geld 9,91 \/ Brief 10,09/);
  const directions = node => [node.dataset.roll, ...node.children.flatMap(directions)].filter(Boolean);
  assert.ok(directions(termsCell).includes("up") && directions(termsCell).includes("down"),
    "Bid and ask roll independently when they move in opposite directions");
  book.update([{...stored[0],currency:"GBP",unit:"GBX",bid:"10",ask:"10"},stored[1]]);
  await book.advance(30000);
  assert.deepEqual(terms(),["GBP / GBX · Geld 10,00 / Brief 10,00\nSpread 0,00 GBX · 0 %","Mid"]);
  const m=harness();await flush();
  assert.equal(m.root.dataset.dataSuccess,'true');
  // Compare Berlin calendar days, not the rounded "Datenalter" field.
  const today=m.table.children[0];
  assert.match(today.cells[5].textContent,/^12:59:00 Uhr$/,'Todays market time is clock only');
  assert.equal(today.cells[6].textContent,"—");
  const midnight=harness({
    clock:Date.parse('2026-11-08T23:00:05Z'),
    entries:[],
    registered:[{isin:a,name:'Verified Corp.',asset_class:'equity'}],
    initialItems:[{...asset(a,'Verified Corp.','10.00'),
      market_at:'2026-11-08 22:59:59.000000Z',
      observed_at:'2026-11-08 23:00:04.000000Z'}]
  });
  await flush();
  const acrossMidnight=midnight.table.children[0];
  assert.equal(acrossMidnight.cells[5].textContent,'08.11.26, 23:59:59 Uhr',
    'Yesterday market time must retain date despite age 0 min after midnight');
  assert.equal(acrossMidnight.cells[6].textContent,"—");
  assert.equal(acrossMidnight.cells[7].textContent,'0 Min.',
    'Midnight boundary is independent of rounded data age');
  const minutes=acrossMidnight.cells[7];
  assert.deepEqual(directions(minutes), [], "Initial minutes appear without rolling");
  await midnight.advance(30000);
  assert.equal(minutes.textContent, "1 Min.");
  assert.deepEqual(directions(minutes), ["up"]);
  const minuteDisplay=minutes.firstElementChild;
  await midnight.advance(30000);
  assert.equal(minutes.firstElementChild, minuteDisplay, "The same rounded minute keeps its display");
  midnight.update([{...asset(a,"Verified Corp.","10.00"),
    market_at:"2026-11-08 23:01:34.000000Z",observed_at:"2026-11-08 23:01:35.000000Z"}]);
  await midnight.advance(30000);
  assert.equal(minutes.textContent, "0 Min.");
  assert.deepEqual(directions(minutes), ["down"], "A fresh price resets the age even when its value is unchanged");
  const older=harness({clock:Date.parse('2026-11-12T14:55:00Z'),entries:[],
    registered:[{isin:a,name:'Verified Corp.',asset_class:'equity'}],
    initialItems:[{...asset(a,'Verified Corp.','10.00'),
      market_at:'2026-11-11 12:30:04.000000Z',
      observed_at:'2026-11-11 12:30:08.000000Z'}]});
  await flush();
  assert.equal(older.table.children[0].cells[5].textContent,'11.11.26, 13:30:04 Uhr',
    'Previous day market timestamp retains full date');
  assert.equal(older.table.children[0].cells[6].textContent,"—");

  assert.deepEqual(m.calls.map(call=>call.at),[0]);
  assert.equal(m.table.children.length,2);
  const [first,second]=m.table.children, cells=[...first.cells], secondCells=[...second.cells];
  const inserts=m.table.insertions, before=cells.map(c=>c.textWrites);
  const secondBefore=secondCells.map(c=>c.textWrites);
  assert.equal(m.countdown.textContent,'Nächste automatische Aktualisierung in 30 s');
  await m.advance(1000);
  assert.equal(m.countdown.textContent,'Nächste automatische Aktualisierung in 29 s');
  m.update([{...stored[0],price:'11.00'},stored[1]]);
  await m.advance(28999);assert.equal(m.calls.length,1);
  await m.advance(1);
  assert.deepEqual(m.table.children,[first,second]);
  assert.deepEqual(first.cells,cells);assert.deepEqual(second.cells,secondCells);
  assert.equal(m.table.insertions,inserts);
  assert.equal(cells[2].getAttribute('aria-label'),'11,00 €');
  assert.equal(m.countdown.textContent,'Nächste automatische Aktualisierung in 30 s',
    'The deadline restarts after the actual stored GET, not after a made-up collector tick');
  assert.deepEqual(cells.map((cell,i)=>cell.textWrites-before[i]),[0,0,0,0,0,0,0,0,0,0]);
  assert.deepEqual(secondCells.map((cell,i)=>cell.textWrites-secondBefore[i]),[0,0,0,0,0,0,0,0,0,0]);
  assert.deepEqual(directions(cells[7]), ["up"]);
  assert.deepEqual(directions(secondCells[7]), ["up"]);
  const stableRows=[...m.table.children], stableInserts=m.table.insertions;
  m.input.value='draft ISIN';
  await m.advance(60000);
  assert.deepEqual(m.calls.map(call=>call.at),[0,30000,60000,90000]);
  assert.deepEqual(m.table.children,stableRows);assert.equal(m.table.insertions,stableInserts);
  assert.equal(m.input.value,'draft ISIN');
  assert.equal(m.writes,0,'Background data never rewrites the user list');
  assert.equal(m.root.dataset.isinReadCount,'4');
  assert.equal(m.root.dataset.isinReadHttp,'200');

  m.hide(true);
  assert.match(m.countdown.textContent,/pausiert.*Tab inaktiv/,'No imaginary countdown while hidden');
  await m.advance(90000);
  assert.equal(m.calls.length,4,'Hidden tab makes no new requests');
  m.status(503);m.hide(false);await m.advance(0);
  assert.equal(m.countdown.textContent,'Nächste automatische Aktualisierung in 30 s',
    'Overdue read is performed on tab resume and the timer resets');
  assert.equal(m.calls.length,5,'An overdue read resumes when visible');
  assert.equal(m.root.dataset.isinReadHttp,'503');
  assert.deepEqual(m.table.children,stableRows);
  assert.equal(stableRows[0].cells[2].getAttribute('aria-label'),'11,00 €');
  assert.match(stableRows[0].cells[9].textContent,/Veraltet/);
  m.status(200);m.hold();await m.advance(30000);await m.advance(35000);
  assert.equal(m.calls.length,6,'Slow read cannot overlap the next cycle');
  m.release();await flush();await m.advance(0);
  assert.equal(m.calls.length,7);
  assert.equal(m.maxActive,1);
  assert.equal(stableRows[0].cells[9].textContent,'Gespeichert');

  m.focus(false);m.update([{...stored[0],price:'12.00'},stored[1]]);await m.advance(30000);
  assert.equal(stableRows[0].cells[2].getAttribute('aria-label'),'12,00 €');
  assert.equal(m.calls.length,8,'A visible monitor continues polling without keyboard focus');
  assert.equal(m.root.dataset.isinTabActive,'true');
  m.status(403);m.focus(true);await m.advance(0);await m.advance(30000);
  assert.equal(m.countdown.textContent,'Automatische Aktualisierung angehalten',
    'Authorization denial must stop the countdown');
  assert.equal(m.calls.length,9,'The next scheduled read stops on authorization failure');

  const home=harness({market:false});await flush();await home.advance(45000);
  assert.deepEqual(home.calls.map(call=>call.url),['api/market.php?view=best']);
  const empty=harness({entries:[],initialItems:[]});await flush();await empty.advance(30000);
  assert.equal(empty.calls.length,2,'An empty personal list still reads the DB every 30 seconds');

  const registeredOnly=harness({entries:[],actions:true,dbRegistry:true,initialItems:[],
    registered:[{isin:a,name:'DB AG',asset_class:'equity'}]});
  await flush();
  const row=registeredOnly.table.children[0];
  assert.equal(row.cells.length,11,'Original table columns remain visible immediately after registration');
  assert.equal(row.cells[0].textContent,'DB');
  assert.equal(row.cells[0].title,'DB AG');
  assert.equal(row.cells[1].textContent,'Aktie');
  assert.equal(row.cells[2].textContent,'—');
  assert.equal(row.cells[8].textContent,a);
  assert.match(row.cells[9].textContent,/In DB registriert · Kein gespeicherter Kurs/);
  assert.equal(row.cells[10].firstElementChild.dataset.isinDbDelete,a);
  assert.match(registeredOnly.summary.textContent,/Abgefragte und gespeicherte Kurse/);
  assert.equal(registeredOnly.writes,0,'DB registrations never overwrite browser storage');
  const incompleteWithQuote=harness({entries:[],initialItems:[asset(a,a,'10.00')],
    registered:[{isin:a,name:a,asset_class:'unknown'}]});
  await flush();
  assert.equal(incompleteWithQuote.table.children[0].cells[0].textContent,a,'ISIN placeholder remains visible');
  assert.equal(incompleteWithQuote.table.children[0].cells[1].textContent,'Unbekannt',
    'Unverified asset class is honestly shown as unknown');
  assert.equal(incompleteWithQuote.table.children[0].cells[2].getAttribute('aria-label'),'10,00 €',
    'A real stored quote is not hidden just because metadata is incomplete');
  incompleteWithQuote.update([asset(a,'Fully Verified Corp.','10.00')]);
  await incompleteWithQuote.advance(30000);
  assert.equal(incompleteWithQuote.table.children[0].cells[1].textContent,'Unbekannt',
    'Provider quote alone must not silently rewrite registry metadata');
  incompleteWithQuote.setRegistered([{isin:a,name:'Fully Verified Corp.',asset_class:'equity'}]);
  await incompleteWithQuote.advance(30000);
  assert.equal(incompleteWithQuote.table.children[0].cells[0].textContent,'Fully Verified');
  assert.equal(incompleteWithQuote.table.children[0].cells[0].title,'Fully Verified Corp.');
  assert.equal(incompleteWithQuote.table.children[0].cells[1].textContent,'Aktie');
  assert.equal(incompleteWithQuote.table.children[0].cells[2].getAttribute('aria-label'),'10,00 €');
  const directlyRegistered=harness({market:true,entries:[],actions:true,dbRegistry:true,registered:[],initialItems:[]});
  await flush();
  directlyRegistered.input.value=a;
  directlyRegistered.form.events.submit({preventDefault(){}});
  await flush();await flush();await flush();
  assert.equal(directlyRegistered.table.children[0].cells.length,11,
    'After OK the complete original table layout is present, including all empty quote columns');
  assert.equal(directlyRegistered.table.children[0].cells[0].textContent,a);
  assert.equal(directlyRegistered.table.children[0].cells[1].textContent,'Unbekannt');
  assert.equal(directlyRegistered.table.children[0].cells[2].textContent,'—');
  assert.match(directlyRegistered.table.children[0].cells[9].textContent,/Kein gespeicherter Kurs/);
  assert.equal(directlyRegistered.table.children[0].cells[10].firstElementChild.dataset.isinDbDelete,a);

  const lockCollision=harness({market:true,entries:[],actions:true,dbRegistry:true,registered:[],initialItems:[],registerBusy:2});
  await flush();
  lockCollision.input.value=a;
  lockCollision.form.events.submit({preventDefault(){}});
  await flush();await flush();
  assert.equal(lockCollision.registryAttempts,1,'Initial registration tries once without a waiting lock');
  assert.match(lockCollision.error.textContent,/Collector arbeitet gerade.*automatisch erneut/,
    'A locked collector shows a precise, not a generic locked-database explanation');
  assert.equal(lockCollision.form.map['button[type=submit]'].disabled,true,'Retry keeps duplicate submissions disabled');
  await lockCollision.advance(2999);
  assert.equal(lockCollision.registryAttempts,1,'No flood of database writes during lock contention');
  await lockCollision.advance(1);
  assert.equal(lockCollision.registryAttempts,2,'Only COLLECTOR_BUSY is automatically retried');
  await lockCollision.advance(3000);
  assert.equal(lockCollision.registryAttempts,3,'Register succeeds when the collector releases its lock');
  assert.equal(lockCollision.calls.filter(call=>call.url==='api/market_registry.php'&&call.opts.method==='GET').length,1,
    'Same CSRF token reused instead of obtaining one for every retry');
  assert.equal(lockCollision.table.children[0].cells[8].textContent,a,'One ISIN registered after retry');
  assert.equal(lockCollision.error.hidden,true,'Temporary busy hint clears after successful independent readback');
  assert.equal(lockCollision.input.value,'','Input clears only on confirmed registration');

  const inactive=harness({market:true,entries:[],actions:true,dbRegistry:true,registered:[],initialItems:[],registerConflict:'INACTIVE_IDENTITY'});
  await flush();
  inactive.input.value=a;inactive.form.events.submit({preventDefault(){}});
  await flush();await flush();
  assert.equal(inactive.registryAttempts,1,'An inactive identity is not a transient collector lock');
  assert.match(inactive.error.textContent,/bereits inaktiv registriert/,'Real registration conflict is identified precisely');
  await inactive.advance(9000);
  assert.equal(inactive.registryAttempts,1,'No automatic retries on an inactive identity');
  assert.equal(inactive.input.value,a,'Failed registration preserves original ISIN input');

  const prolonged=harness({market:true,entries:[],actions:true,dbRegistry:true,registered:[],initialItems:[],registerBusy:100});
  await flush();
  prolonged.input.value=a;prolonged.form.events.submit({preventDefault(){}});
  await flush();await flush();
  await prolonged.advance(92000);
  assert.equal(prolonged.registryAttempts,31,'Retries stop after the bounded 90-second period');
  assert.match(prolonged.error.textContent,/nicht registriert/,'No false confirmation when lock remains busy');
  assert.equal(prolonged.input.value,a,'Unsuccessful time-limited registration keeps the ISIN for retry');
  assert.equal(prolonged.form.map['button[type=submit]'].disabled,false,'Controls are restored after timeout');

  assert.equal(directlyRegistered.input.value,'','The input resets after registration readback');
  assert.equal(directlyRegistered.countdown.textContent,'Nächste automatische Aktualisierung in 30 s',
    'Visible seconds countdown starts from the real 30-second read deadline');
  directlyRegistered.update([asset(a,'Fully Verified Corp.','10.00')]);
  directlyRegistered.setRegistered([{isin:a,name:'Fully Verified Corp.',asset_class:'equity'}]);
  await directlyRegistered.advance(30000);
  assert.equal(directlyRegistered.table.children[0].cells[0].textContent,'Fully Verified',
    'Next stored-data read replaces placeholders with complete verified asset');
  assert.equal(directlyRegistered.table.children[0].cells[1].textContent,'Aktie');
  assert.equal(directlyRegistered.table.children[0].cells[2].getAttribute('aria-label'),'10,00 €');
  assert.equal(directlyRegistered.table.children[0].cells[10].firstElementChild.dataset.isinDbDelete,a);
  const registeredFund=harness({entries:[],initialItems:[],registered:[{isin:a,name:'Portfolio Fonds',asset_class:'fund'}]});
  await flush();
  assert.equal(registeredFund.table.children[0].cells[0].textContent,'Portfolio Fonds');
  assert.equal(registeredFund.table.children[0].cells[1].textContent,'Fonds');
  assert.equal(registeredFund.table.children[0].cells[2].textContent,'—');
  const registeredOther=harness({entries:[],initialItems:[],registered:[{isin:a,name:'Portfolio Zertifikat',asset_class:'other'}]});
  await flush();
  assert.equal(registeredOther.table.children[0].cells[1].textContent,'Sonstiges');

  const etfIsin='IE00BMYDM794';
  const fullEtf='L&G Hydrogen Economy UCITS ETF - USD Acc ETF Class';
  const compact=harness({entries:[],initialItems:[asset(etfIsin,fullEtf,'6.06')],
    registered:[{isin:etfIsin,name:fullEtf,asset_class:'etf'}]});
  await flush();
  assert.equal(compact.table.children[0].cells[0].textContent,'L&G Hydrogen Economy (Acc)',
    'One general ETF display rule, no ISIN-specific branch');
  assert.equal(compact.table.children[0].cells[0].title,fullEtf,'Full provider name remains accessible');
  assert.equal(compact.table.children[0].cells[8].textContent,etfIsin,'ISIN identity is unchanged');
  assert.equal(compact.table.children[0].cells[1].textContent,'ETF','Asset classification remains unchanged');
  assert.equal(compact.writes,0,'Compact display never modifies locally stored asset identities');
  const distributing=harness({entries:[],initialItems:[asset(etfIsin,'iShares Core MSCI World UCITS ETF EUR Dist','6.06')],
    registered:[{isin:etfIsin,name:'iShares Core MSCI World UCITS ETF EUR Dist',asset_class:'etf'}]});
  await flush();
  assert.equal(distributing.table.children[0].cells[0].textContent,'iShares Core MSCI World (Dist)',
    'A different ETF uses the same rule, retaining its distributing share class');
  const nameAlreadyShort=harness({entries:[],initialItems:[asset(etfIsin,'L&G Hydrogen Economy (Acc)','6.06')],
    registered:[{isin:etfIsin,name:'L&G Hydrogen Economy (Acc)',asset_class:'etf'}]});
  await flush();
  assert.equal(nameAlreadyShort.table.children[0].cells[0].textContent,'L&G Hydrogen Economy (Acc)',
    'Already concise ETF labels do not get duplicate accumulation suffixes');
  const stockFull='ETF Global Investments Inc.';
  const stock=harness({entries:[],initialItems:[asset(a,stockFull,'10.00')],
    registered:[{isin:a,name:stockFull,asset_class:'equity'}]});
  await flush();
  assert.equal(stock.table.children[0].cells[0].textContent,'ETF Global Investments',
    'ETF in the company name is preserved');
  assert.equal(stock.table.children[0].cells[0].title,stockFull);
  const robotics='Ubtech Robotics Corp. Ltd. Bearer Shares H YC 1';
  const equities=harness({entries:[],initialItems:[],registered:[
    {isin:a,name:robotics,asset_class:'equity'},
    {isin:b,name:'IonQ Inc. Reg. Shares Cl.A DL-,0001',asset_class:'equity'}]});
  await flush();
  assert.deepEqual(equities.table.children.map(row=>row.cells[0].textContent),['Ubtech Robotics','IonQ']);
  assert.equal(equities.table.children[0].cells[0].title,robotics);
  equities.setRegistered([{isin:a,name:robotics,asset_class:'equity'},
    {isin:b,name:'Ubtech Robotics Corp. Ltd. Bearer Shares A',asset_class:'equity'}]);
  await equities.advance(30000);
  assert.deepEqual(equities.table.children.map(row=>row.cells[0].textContent),
    ['Ubtech Robotics · '+a,'Ubtech Robotics · '+b],'Same-name share classes remain distinguishable');
  assert.equal(equities.writes,0,'Equity abbreviations are display-only');
  const watchedNames=harness({entries:[],initialItems:[],registered:[
    {isin:a,name:'Space Exploration Techs. Corp. Cl.A',asset_class:'equity',tracking:'watch'},
    {isin:b,name:'Anthropic PBC Cl. A',asset_class:'equity',tracking:'watch'}]});
  await flush();
  assert.deepEqual(watchedNames.table.children.map(row=>row.cells[0].textContent),
    ['Space Exploration Techs.','Anthropic']);
  assert.equal(watchedNames.table.children[1].cells[0].title,'Anthropic PBC Cl. A');


  empty.input.value=b;empty.form.events.submit({preventDefault(){}});await flush();
  assert.equal(empty.calls[2].url,'api/isin_quote.php','The first new ISIN is queried immediately');
  assert.equal(JSON.parse(empty.storage.get(key))[0].isin,b);
  await empty.advance(60000);
  assert.equal(empty.calls[3].url,'api/market.php?view=registered');
  assert.equal(empty.calls[4].at-empty.calls[3].at,30000);
  await empty.refresh.events.click();
  assert.equal(empty.calls.at(-1).url,'api/isin_quote.php','Manual refresh preserves the source comparison');
  assert.equal(empty.error.hidden,true);
  assert.equal(empty.maxActive,1);
  const scoped=harness({lifecycle:true});
  assert.equal(scoped.calls.length,0,'A shared shell does not start the ISIN module automatically');
  scoped.hold();
  const firstVisit=scoped.mount();await flush();
  firstVisit.dispose();
  assert.equal(scoped.calls[0].opts.signal.aborted,true,'Leaving cancels the outstanding stored GET');
  scoped.release();await firstVisit.ready;
  await scoped.advance(30000);
  assert.equal(scoped.calls.length,1,'Disposed Market schedules no further reads');
  const secondVisit=scoped.mount();await secondVisit.ready;
  await scoped.advance(30000);
  assert.equal(scoped.calls.length,3,'A new visit starts a single 30-second polling loop');
  secondVisit.dispose();
  assert.equal(scoped.writes,0,'Mounting and leaving views does not change stored ISINs');
  const mixed=harness({entries:[initial[0]],actions:true});await flush();
  assert.equal(mixed.table.children.length,2,'Database-only results still appear in the same table');
  const owned=mixed.table.children[0].cells[10].firstElementChild;
  assert.equal(owned.dataset.isinRemove,a);
  assert.equal(mixed.table.children[1].cells[10].firstElementChild,null,'Database-only rows cannot be removed');
  mixed.table.events.click({target:{closest:()=>owned}});
  assert.equal(mixed.table.children.length,2,'Removing a local ISIN does not remove its database quote');
  assert.equal(mixed.table.children[0].cells[10].firstElementChild,null);
  console.log('PASS stored-only poll: 30 s, keyed cells, visible tabs, recovery, no overlap, manual source requests');
})().catch(error=>{console.error(error);process.exitCode=1;});
