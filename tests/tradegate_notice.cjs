"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {tradegateNotice,paintTradegateNotice}=require("../assets/js/isin/tradegateNotice");
const {applySnapshot,createStore}=require("../assets/js/isin/store");
const {createCountdown}=require("../assets/js/isin/quoteCountdown");

const close=Date.parse("2026-12-30T13:00Z")/1000;
const open=Date.parse("2027-01-04T06:30Z")/1000;
const plan={kind:"year_end",close,open,until:open};

test("Berlin closing and reopening boundaries use official times, not a quote estimate",()=>{
  assert.equal(tradegateNotice(plan,close*1000-1).next,close*1000);
  assert.match(tradegateNotice(plan,close*1000-1).text,/heute bis 14:00 Uhr/);
  const notice=tradegateNotice(plan,close*1000);
  assert.equal(notice.next,open*1000);
  assert.match(notice.text,/^Tradegate · Jahresschlussbörse · Handel beendet um 14:00 Uhr · Wiedereröffnung Mo\.? 07:30 Uhr$/);
  assert.match(tradegateNotice(plan,open*1000-1).text,/geschlossen · Wiedereröffnung heute 07:30 Uhr/);
  assert.equal(tradegateNotice(plan,open*1000),null);
});

test("Summer time, missing dates, no invented next session, no stale text",()=>{
  const end=Date.parse("2027-05-06T18:00Z")/1000;
  const until=Date.parse("2027-05-07T05:30Z")/1000;
  const short={kind:"short",close:end,open:until,until};
  const el={hidden:true,textContent:""};
  assert.equal(paintTradegateNotice(el,short,end*1000),until*1000);
  assert.match(el.textContent,/20:00 Uhr · Wiedereröffnung Fr\.? 07:30 Uhr/);
  assert.equal(el.hidden,false);
  assert.doesNotMatch(tradegateNotice({...plan,open:null},close*1000).text,/Wiedereröffnung/);
  assert.match(tradegateNotice({...plan,kind:"holiday",close:null},close*1000).text,/Feiertagspause/);
  for(const missing of [undefined,{}, {...plan,close:NaN}, {...plan,kind:"x"}, {...plan,open:0}]){
    assert.equal(paintTradegateNotice(el,missing,close*1000),Infinity);
    assert.deepEqual(el,{hidden:true,textContent:""});
  }
});

test("Snapshot updates and empty filters share countdown lifecycle",t=>{
  global.document=new EventTarget();
  const scope=new AbortController();
  t.after(()=>{scope.abort();delete global.document;});
  const store=createStore();
  const notice={hidden:true,textContent:""};
  const update=createCountdown({store,notice,header:{hidden:true},signal:scope.signal});
  const result={items:[],registered:[],as_of:"2026-12-30 13:20:00Z"};
  applySnapshot(store,{...result,tradegate_notice:plan},true);
  update([]);
  assert.match(notice.textContent,/Jahresschlussbörse/);
  assert.throws(()=>applySnapshot(store,result,true),/OLD_REVISION/);
  assert.equal(store.tradegateNotice,plan);
  applySnapshot(store,{...result,as_of:"2027-01-04 06:30:00Z"},true);
  update([]);
  assert.equal(notice.hidden,true);
});
