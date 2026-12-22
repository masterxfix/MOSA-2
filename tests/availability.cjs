"use strict";
const assert=require("node:assert/strict");
const vm=require("node:vm");
const fs=require("node:fs");
const ctx={window:{}};
vm.runInNewContext(fs.readFileSync("assets/js/health.js","utf8")
  .replace("window.MosaHealth={mount};","window.status=nelStatus;"),ctx);
const status=ctx.window.status;
const sample={at:100,next:0,count:0,kind:"ok",code:200,ms:205};
assert.equal(status(null,100)[1],"Keine Messung");
assert.equal(status(sample,100)[0],"hm-green");
assert.match(status(sample,176)[1],/veraltet/);
assert.match(status({...sample,count:1,kind:"timeout",code:0},120)[1],/Einzelabweichung/);
assert.equal(status({...sample,count:2,kind:"server",since:70,code:503},120)[0],"hm-bad");
assert.match(status({...sample,kind:"limited",code:429,next:400},200)[1],/Pause bis.*Gedrosselt/);
console.log("PASS Nel display, stale, paused and outage states");
