const assert=require("node:assert/strict"),fs=require("node:fs");
assert.doesNotMatch(fs.readFileSync("assets/js/lab_compare.js","utf8"),/baader_lab|baadertrading/i);
assert.doesNotMatch(fs.readFileSync("api/baader_lab.php","utf8"),/curl_|https?:|require|include/);
assert.match(fs.readFileSync("anbieter-labor.html","utf8"),/Baader Bank · geprüft/);
