const assert=require("node:assert/strict");
const {hongKongLabel}=require("../assets/js/isin/hongKong");
const ref={mic:"XHKG",currency:"HKD",kind:"daily",price:79,session:"2026-12-18",symbol:"9880",pieces:19182874};
assert.equal(hongKongLabel(ref).amount,"79,00 HKD");
assert.equal(hongKongLabel(ref).short,"18.12. Schluss");
assert.equal(hongKongLabel({...ref,currency:"EUR"}),null);
for(const [date,time] of [["2026-12-21","02:31"],["2026-06-22","03:31"]]){
  const label=hongKongLabel({...ref,kind:"minute",session:date,market_at:date+"T01:31:00Z",age:16,pieces:100});
  assert.equal(label.short,time+" · 16 Min.");
  assert.match(label.full,/Minute 100 Stück/);
}
const {localGap}=require("../assets/js/isin/hongKong");
const {availableDays}=require("../assets/js/isin/weekly");
const {morningRows}=require("../assets/js/isin/weekHongKong");
const monday={items:[{name:"Ubtech",tracking:"depot",quotes:[],volume:[],hk:{0:ref}}],through:0};
assert.deepEqual(availableDays(monday,"depot"),[0]);
assert.deepEqual(availableDays(monday,"watch"),[]);
assert.equal(morningRows(monday,"depot",0)[0].name,"Ubtech");
assert.equal(morningRows(monday,"depot",1).length,0);
assert.equal(localGap({eur:10},{currency:"USD",venue:"Tradegate",price:10}),null);
assert.equal(localGap({eur:10},{currency:"EUR",venue:"Tradegate BSX",price:10}),0);
assert.equal(localGap({eur:10},{currency:"EUR",venue:"Unbekannt",price:10}),null);
