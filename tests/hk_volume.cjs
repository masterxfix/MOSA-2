const {test}=require("node:test");
const assert=require("node:assert/strict");
const {volumeDays,coverage}=require("../assets/js/isin/hkVolume");
const {paintVenueVolume}=require("../assets/js/isin/venueVolume");
const {E}=require("./fixtures/isin_dom.cjs");
const today="2026-12-21",friday="2026-12-18";
const prior={session_date:friday,venues:{XHKG:19182874,XFRA:4144},pieces:19187018,intervals:{XFRA:{50:4144}}};
const profile={first:10,bins:{10:100,11:300},sum:400,count:14,closed:false,last:Date.parse("2026-12-21T01:46:00Z")/1000};
const past={first:10,bins:{10:7949000,35:6046650},sum:13995650,count:297,closed:true};
const data={daily_volume:null,sessions:[prior],hk:{today,days:{[today]:profile,[friday]:past}}};
test("03:00 overlay independent of official volume and time-aligned with Friday",()=>{
 const [now,before]=volumeDays(data);
 assert.equal(now.pieces,null);
 assert.equal(now.venues.XHKG,undefined);
 assert.equal(now.intervals.XHKG[10],100);
 assert.equal(before.venues.XHKG,19182874);
 assert.equal(before.intervals.XFRA[50],4144);
 assert.equal(prior.intervals.XHKG,undefined);
 assert.match(coverage(past,19182874).text,/72,96.*5\.187\.224/);
 assert.equal(coverage(profile,null).share,null);
 assert.equal(volumeDays({...data,hk:undefined})[0],null);
 assert.equal(volumeDays({...data,sessions:[]})[0].intervals.XHKG[11],300);
 const de={session_date:today,venues:{XFRA:1200},pieces:1200};
 assert.equal(volumeDays({...data,daily_volume:de})[0].pieces,1200);
});
test("render the Monday profile before the first domestic session and preserve empty lunch",t=>{
 const old=global.document;
 class Element extends E{
   append(...items){super.append(...items.map(v=>typeof v==="string"?Object.assign(new E(),{textContent:v}):v));}
 }
 global.document={createElement:tag=>new Element(tag),createElementNS:(_,tag)=>new Element(tag)};
 t.after(()=>{global.document=old;});
 const volume=new E();
 const view=paintVenueVolume(data,new E(),volume);
 assert.ok(view.labels.has("XHKG"));
 const bars=view.profiles.get("XHKG").heights;
 assert.deepEqual([...bars[0].keys()],[10,11]);
 assert.deepEqual([...bars[1].keys()],[10,35]);
 assert.doesNotMatch(volume.textContent,/nur Tagesstand|NaN/);
 assert.match(volume.textContent,/02:30.*05:30.*09:00/);
 assert.match(volume.textContent,/19\.182\.874/);
})
