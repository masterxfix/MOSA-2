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
