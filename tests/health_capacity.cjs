"use strict";
const assert=require("node:assert/strict");
const {model,gauge}=require("../assets/js/health_capacity.js");
const quota={day:"2026-12-19",limitGB:150,oneHomeGB:7.58,pleskGB:18.3,slots:50,databases:5,m2Bytes:750094327};
const start=model(quota,quota.m2Bytes,null,7);
assert.equal(start.rows[0].actual.free,131.7);
assert.equal(start.rows[1].actual.free,142.42);
assert.equal(start.db.free,45);
assert.equal(start.rows[0].adjusted.used,18.3);
assert.equal(start.rows[0].days,null);
for(const [used,level] of [[104.99,0],[105,1],[127.49,1],[127.5,2],[142.49,2],[142.5,3],[150,4],[177,4]]){
  assert.equal(gauge(used,150).level,level);
}
assert.equal(gauge(52,50).free,0);
assert.equal(gauge(35,50).level,1);
assert.equal(gauge(48,50).level,3);
const added=model(quota,quota.m2Bytes+1e9,7e9,7);
assert.equal(added.rows[0].actual.used,18.3);
assert.equal(added.rows[0].adjusted.used,19.3);
assert.equal(added.rows[0].days,130.7);
assert.equal(added.rows[1].days,141.42);
assert.equal(model(quota,quota.m2Bytes+1e9,30e9,30).rows[0].days,130.7);
for(const d of [null,0,-1])assert.equal(model(quota,quota.m2Bytes,d,7).rows[0].days,null);
assert.equal(model(quota,quota.m2Bytes+150e9,null,7).rows[1].days,0);
assert.equal(model(quota,quota.m2Bytes-5e8,12,7).rows[0].adjusted.used,17.8);
assert.equal(model(quota,null,7e9,7).canModel,false);
assert.equal(model({...quota,fallback:true},quota.m2Bytes,7e9,7).rows[1].days,null);
assert.equal(model({...quota,oneHomeGB:0},quota.m2Bytes,7e9,7).rows[1].adjusted,null);
console.log("PASS distinct hosting readings, reference, package growth, remaining time, seven/thirty days, quotas, missing data");
