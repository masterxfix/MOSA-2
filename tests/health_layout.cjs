"use strict";
const assert=require("node:assert/strict");
const {restore,move,toggle}=require("../assets/js/health_layout.js");
const initial=[["health"],["capacity"],["collector","venues"],["history"],["storage"]];
const keys=initial.flat();
for(const invalid of [null,42,[],["health"],[["unknown"]],[["health"],["health"]],[["capacity","health","history"]],[[]]]){
  assert.deepEqual(restore(invalid,initial),initial);
}
assert.deepEqual(restore([["storage"]],initial),[["storage"],...initial.slice(0,-1)]);
assert.deepEqual(move(initial,0,1).flat().slice(0,2),["capacity","health"]);
assert.deepEqual(move(initial,2,3)[2],["venues","collector"]);
assert.deepEqual(move(initial,4,3).slice(2,5),[["collector"],["history"],["venues"]]);
assert.deepEqual(toggle(toggle(initial,"collector"),"collector"),initial);
assert.deepEqual(toggle(initial,"storage"),initial);
assert.deepEqual(toggle(initial,"health")[0],["health","capacity"]);
assert.deepEqual(move(initial,0,-1),initial);
assert.deepEqual(move(initial,5,6),initial);
for(let from=0;from<keys.length;from++)for(let to=0;to<keys.length;to++){
  const result=move(initial,from,to);
  assert.equal(result.flat()[to],keys[from]);
  assert.deepEqual(result.flat().sort(),keys.slice().sort());
  assert.deepEqual(restore(JSON.parse(JSON.stringify(result)),initial),result);
  for(const id of keys)assert.deepEqual(toggle(result,id).flat(),result.flat());
}
console.log("PASS six independent modules, 36 moves, split rows, corrupt or missing preferences, future modules");
