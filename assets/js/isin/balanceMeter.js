"use strict";

const {focusPercent}=require("./format");
const BALANCE_MOVE_MS=1300;
const BALANCE_RELEASE_MS=2600;
const MEMORY_KEY="mosa2-depot-movement-v1";
const SCALE_KEY="m2.depot.scale";
// One continuous, symmetric scale for the bar and both ends of the arrow.
// 10 of 25 LEDs up to 0.25%, then logarithmic compression to 5%.
const fineLimit=25,fullLimit=500,fineShare=10/25;
const logSpan=Math.log(fullLimit/fineLimit);
function clampBalance(value){
  const points=displayedHundredths(value);
  const size=Math.abs(points);
  if(size<=fineLimit)return points*fineShare/fineLimit;
  return Math.sign(points)*Math.min(1,fineShare+(1-fineShare)*Math.log(size/fineLimit)/logSpan);
}
const onTrack=level=>(level+1)*50;
const pointsFormat=new Intl.NumberFormat("de-DE",{minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:"exceptZero"});

// Subtract the same rounded percentages the user sees, not a relative percent change.
function displayedHundredths(balance){
  const number=focusPercent.formatToParts(balance).filter(part=>["plusSign","minusSign","integer","decimal","fraction"].includes(part.type))
    .map(part=>part.type==="decimal"?".":part.value).join("");
  return Math.round(Number(number)*100);
}

// The measured return and the movement since the last comparable snapshot are separate.
function comparable(previous,next){
  return !!previous && !!next && typeof next.key==="string" && !!next.key
    && previous.key===next.key && previous.date===next.date;
}

// Save only the two displayed observations, never holdings or individual prices.
function validSnapshot(snapshot){
  return !!snapshot && Number.isFinite(snapshot.balance) && Number.isFinite(snapshot.asOf)
    && typeof snapshot.key==="string" && !!snapshot.key && /^\d{4}-\d{2}-\d{2}$/.test(snapshot.date)
    && snapshot.value===focusPercent.format(snapshot.balance);
}
function restoreMemory(storage){
  try{
    const memory=JSON.parse(storage()?.getItem(MEMORY_KEY)||"null");
    if(!validSnapshot(memory?.current))return null;
    const from=memory.from;
    if(from!==null && (!validSnapshot(from) || !comparable(from,memory.current)
        || from.value===memory.current.value || from.asOf>memory.current.asOf))return null;
    return {current:memory.current,from,gap:memory.gap===true};
  }catch{return null;}
}
function saveMemory(storage,memory){
  try{
    // Do not let an older response in another tab overwrite a newer observation.
    const existing=restoreMemory(storage);
    if(existing && existing.current.asOf>memory.current.asOf)return;
    storage()?.setItem(MEMORY_KEY,JSON.stringify(memory));
  }catch{/* Storage is optional; the live display still works. */}
}

// Draw the divisions with the same projection as the two readings, once per view.
function bindScale(element,signal,storage){
  const control=element.closest?.(".focus-aside")?.querySelector(".depot-scale-switch");
  const ruler=element.querySelector(".trend-balance-ruler");
  if(!control || !ruler)return;
  const steps=[5,10,15,20,fineLimit,50,100,200,300,400,fullLimit];
  const points=[...steps.map(n=>-n).reverse(),0,...steps];
  ruler.replaceChildren(...points.map(n=>{
    const tick=ruler.ownerDocument.createElement("span");
    tick.style.left=onTrack(clampBalance(n/10000))+"%";
    if(n===0 || Math.abs(n)===100 || Math.abs(n)===fullLimit){
      tick.textContent=(n<0?"−":n>0?"+":"")+Math.abs(n)/100+(Math.abs(n)===fullLimit?" %":"");
    }
    return tick;
  }));
  function display(hifi){
    element.dataset.scale=hifi?"hifi":"line";
    control.setAttribute("aria-pressed",String(hifi));
    control.dataset.hint=hifi?"Feine Grundlinie anzeigen":"HiFi-Skala anzeigen";
  }
  let initial=false;
  try{initial=storage()?.getItem(SCALE_KEY)==="hifi";}catch{}
  display(initial);
  control.hidden=false;
  control.addEventListener("click",()=>{
    display(element.dataset.scale!=="hifi");
    try{storage()?.setItem(SCALE_KEY,element.dataset.scale);}catch{/* Keep the choice for this view. */}
  },{signal});
}

function createBalanceMeter(element,signal,options={}){
  const track=element?.querySelector(".trend-balance-track");
  const peak=element?.querySelector(".trend-balance-peak");
  const arrow=element?.querySelector(".trend-balance-motion");
  const delta=element?.querySelector(".trend-balance-delta");
  if(!track || !peak || !arrow || !delta)return {paint:()=>""};
  const frameRequest=options.frameRequest??(fn=>requestAnimationFrame(fn));
  const frameCancel=options.frameCancel??(id=>cancelAnimationFrame(id));
  const visible=options.visible??(()=>!document.hidden && !element.hidden);
  const reduced=options.reduced??(()=>window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const storage=options.storage??(()=>globalThis.localStorage);
  bindScale(element,signal,storage);
  let previous=null,shown=null,target=0,frame=null,lastChange="",disposed=false;

  function draw(level){
    if(level===shown)return;
    shown=level;
    // At every animation frame only one half is lit, even while crossing zero.
    track.style.setProperty("--balance-up",Math.max(0,level)*100+"%");
    track.style.setProperty("--balance-down",Math.max(0,-level)*100+"%");
  }
  function stopFrame(){
    if(frame!==null)frameCancel(frame);
    frame=null;
  }
  function hideMarkers(){
    peak.hidden=true;
    arrow.hidden=true;
    delta.hidden=true;
    delta.textContent="";
  }
  function reset(next){
    stopFrame();hideMarkers();
    previous=next;
    target=next?clampBalance(next.balance):0;
    element.dataset.movement="none";
    lastChange="";
    draw(target);
  }
  function showMovement(old,next,gap){
    const difference=displayedHundredths(next.balance)-displayedHundredths(old.balance);
    const direction=difference>0?"up":"down";
    const change=pointsFormat.format(difference/100);
    lastChange=(gap?" Änderung seit letzter gespeicherter Anzeige: ":" Letzte Änderung: ")+old.value+" → "+next.value+" ("+(direction==="up"?"gestiegen":"gefallen")+", "+change+" Prozentpunkte).";
    element.dataset.movement=direction;
    target=clampBalance(next.balance);
    const oldPosition=onTrack(clampBalance(old.balance)),newPosition=onTrack(target);
    track.style.setProperty("--balance-peak",oldPosition+"%");
    track.style.setProperty("--balance-arrow-left",Math.min(oldPosition,newPosition)+"%");
    track.style.setProperty("--balance-arrow-width",Math.abs(newPosition-oldPosition)+"%");
    track.style.setProperty("--balance-end",newPosition+"%");
    peak.hidden=false;
    arrow.hidden=false;
    delta.textContent=change+" Pp.";
    delta.hidden=false;
  }
  function paint(next){
    if(disposed)return "";
    if(!next || !Number.isFinite(next.balance)){
      // Loading/error is not a new measurement. Hide the markers, but keep the last valid pair.
      reset(null);
      return "";
    }
    next={...next,asOf:Number.isFinite(next.asOf)?next.asOf:Date.now()};
    const saved=restoreMemory(storage);
    const usable=saved && comparable(saved.current,next) && saved.current.asOf<=next.asOf;
    if(!comparable(previous,next)){
      reset(next);
      if(usable){
        if(saved.current.value===next.value){
          // Repaint the exact stored endpoints, no animation on mount.
          if(saved.from)showMovement(saved.from,saved.current,saved.gap);
          target=clampBalance(next.balance);
          return lastChange;
        }
        showMovement(saved.current,next,true);
        saveMemory(storage,{current:next,from:saved.current,gap:true});
      }else if(validSnapshot(next)){
        saveMemory(storage,{current:next,from:null,gap:false});
      }
      return lastChange;
    }
    // Keep the last measured movement visible through duplicate reads and invisible rounding changes.
    if(previous.value===next.value)return lastChange;
    const from=shown??clampBalance(previous.balance);
    stopFrame();
    // If a second tab already observed this endpoint, reuse its last movement rather than inventing a new one.
    if(usable && saved.current.asOf>=previous.asOf && saved.current.value===next.value && saved.from){
      showMovement(saved.from,saved.current,saved.gap);
    }else{
      const old=usable && saved.current.asOf>previous.asOf?saved.current:previous;
      showMovement(old,next,false);
      if(validSnapshot(next) && validSnapshot(old))saveMemory(storage,{current:next,from:old,gap:false});
    }
    previous=next;
    if(!visible() || reduced() || from===target){draw(target);return lastChange;}
    // Let a large peak recede gently. Never hold a stale sign across zero,
    // and never move the bar back out just because the scale gets finer.
    const release=from*target>=0 && Math.abs(from)>fineShare && Math.abs(target)<Math.abs(from);
    const duration=release?BALANCE_RELEASE_MS:BALANCE_MOVE_MS;
    let start=null;
    function step(now){
      frame=null;
      if(disposed)return;
      if(!visible() || reduced()){draw(target);return;}
      if(start===null)start=now;
      const progress=Math.max(0,Math.min(1,(now-start)/duration));
      const eased=release?1-(1-progress)**3:progress*progress*(3-2*progress);
      draw(progress===1?target:from+(target-from)*eased);
      if(progress<1)frame=frameRequest(step);
    }
    frame=frameRequest(step);
    return lastChange;
  }
  signal?.addEventListener("abort",()=>{
    disposed=true;stopFrame();hideMarkers();
  },{once:true});
  return {paint};
}

module.exports={createBalanceMeter,clampBalance,BALANCE_MOVE_MS,BALANCE_RELEASE_MS,MEMORY_KEY};
