"use strict";

const BALANCE_SCALE=0.05;
const BALANCE_MOVE_MS=1300;
const BALANCE_HOLD_MS=3000;
const clampBalance=value=>Math.max(-1,Math.min(1,value/BALANCE_SCALE));

// The measured return and the movement since the last comparable snapshot are separate.
function comparable(previous,next){
  return !!previous && !!next && typeof next.key==="string" && !!next.key
    && previous.key===next.key && previous.date===next.date;
}

function createBalanceMeter(element,signal,options={}){
  const track=element?.querySelector(".trend-balance-track");
  const peak=element?.querySelector(".trend-balance-peak");
  const arrow=element?.querySelector(".trend-balance-motion");
  if(!track || !peak || !arrow)return {paint:()=>""};
  const frameRequest=options.frameRequest??(fn=>requestAnimationFrame(fn));
  const frameCancel=options.frameCancel??(id=>cancelAnimationFrame(id));
  const timerRequest=options.timerRequest??((fn,ms)=>setTimeout(fn,ms));
  const timerCancel=options.timerCancel??(id=>clearTimeout(id));
  const visible=options.visible??(()=>!document.hidden && !element.hidden);
  const reduced=options.reduced??(()=>window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  let previous=null,shown=null,target=0,frame=null,timer=null,lastChange="",disposed=false;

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
  function hidePeak(){
    if(timer!==null)timerCancel(timer);
    timer=null;
    peak.hidden=true;
  }
  function reset(next){
    stopFrame();hidePeak();
    previous=next;
    target=next?clampBalance(next.balance):0;
    element.dataset.movement="none";
    arrow.textContent="";
    lastChange="";
    draw(target);
  }
  function paint(next){
    if(disposed)return "";
    if(!next || !Number.isFinite(next.balance) || !comparable(previous,next)){
      reset(next && Number.isFinite(next.balance)?next:null);
      return "";
    }
    // Do not retrigger a pulse for duplicate reads or changes invisible at the displayed precision.
    if(previous.value===next.value)return lastChange;
    const from=shown??clampBalance(previous.balance);
    const direction=next.balance>previous.balance?"up":"down";
    lastChange=" Letzte Änderung: "+previous.value+" → "+next.value+" ("+(direction==="up"?"gestiegen":"gefallen")+").";
    element.dataset.movement=direction;
    arrow.textContent=direction==="up"?"↑":"↓";
    stopFrame();hidePeak();
    target=clampBalance(next.balance);
    if(visible()){
      // Remember the previous measured endpoint, not the current interpolated bar.
      track.style.setProperty("--balance-peak",(clampBalance(previous.balance)+1)*50+"%");
      peak.hidden=false;
      timer=timerRequest(()=>{timer=null;peak.hidden=true;},BALANCE_HOLD_MS);
    }
    previous=next;
    if(!visible() || reduced() || from===target){draw(target);return lastChange;}
    let start=null;
    function step(now){
      frame=null;
      if(disposed)return;
      if(!visible() || reduced()){draw(target);if(!visible())hidePeak();return;}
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
    disposed=true;stopFrame();hidePeak();
  },{once:true});
  return {paint};
}

module.exports={createBalanceMeter,clampBalance,BALANCE_MOVE_MS,BALANCE_HOLD_MS};
