"use strict";

const {focusPercent}=require("./format");
const BALANCE_SCALE=0.05;
const BALANCE_MOVE_MS=1300;
const clampBalance=value=>Math.max(-1,Math.min(1,value/BALANCE_SCALE));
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
  function paint(next){
    if(disposed)return "";
    if(!next || !Number.isFinite(next.balance) || !comparable(previous,next)){
      reset(next && Number.isFinite(next.balance)?next:null);
      return "";
    }
    // Keep the last measured movement visible through duplicate reads and invisible rounding changes.
    if(previous.value===next.value)return lastChange;
    const from=shown??clampBalance(previous.balance);
    const direction=next.balance>previous.balance?"up":"down";
    const change=pointsFormat.format((displayedHundredths(next.balance)-displayedHundredths(previous.balance))/100);
    lastChange=" Letzte Änderung: "+previous.value+" → "+next.value+" ("+(direction==="up"?"gestiegen":"gefallen")+", "+change+" Prozentpunkte).";
    element.dataset.movement=direction;
    stopFrame();
    target=clampBalance(next.balance);
    // The marker and horizontal arrow describe the two measured endpoints, not intermediate frames.
    const oldPosition=onTrack(clampBalance(previous.balance)),newPosition=onTrack(target);
    track.style.setProperty("--balance-peak",oldPosition+"%");
    track.style.setProperty("--balance-arrow-left",Math.min(oldPosition,newPosition)+"%");
    track.style.setProperty("--balance-arrow-width",Math.abs(newPosition-oldPosition)+"%");
    track.style.setProperty("--balance-end",newPosition+"%");
    peak.hidden=false;
    arrow.hidden=false;
    delta.textContent=change+" Pp.";
    delta.hidden=false;
    previous=next;
    if(!visible() || reduced() || from===target){draw(target);return lastChange;}
    let start=null;
    function step(now){
      frame=null;
      if(disposed)return;
      if(!visible() || reduced()){draw(target);return;}
      if(start===null)start=now;
      const progress=Math.max(0,Math.min(1,(now-start)/BALANCE_MOVE_MS));
      const eased=progress*progress*(3-2*progress);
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

module.exports={createBalanceMeter,clampBalance,BALANCE_MOVE_MS};
