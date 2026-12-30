"use strict";

const { marketNow } = require("./store");
const { paintPhase } = require("./marketClock");
const { listClock } = require("./quoteDisplay");
const { paintTradegateNotice } = require("./tradegateNotice");
const minute=60000, hour=60*minute;

// Absolute targets keep the timer accurate after delayed callbacks and tab changes.
function countdown(mode,left) {
  if(mode==="late")return {text:"Überfällig",delay:Infinity};
  if(mode==="waiting")return {text:"Warte …",delay:5*minute+left+1};
  if(mode!=="sleep" && mode!=="wake")return {text:"",delay:Infinity};
  if(left>hour){
    const hours=Math.round(left/hour);
    return {text:"≈ "+hours+" h",delay:Math.min(left-hour,left-(hours-.5)*hour+1)};
  }
  const seconds=left<=5*minute;
  const unit=seconds?1000:minute;
  const count=Math.ceil(left/unit);
  return {text:count+(seconds?" s":" min"),delay:left-(count-1)*unit};
}

function createCountdown({store,header,signal,notice}) {
  let timer,entries=[];
  function stop(){clearTimeout(timer);}
  function tick(){
    stop();
    if(signal.aborted || document.hidden)return;
    const now=marketNow(store);
    let show=false,next=paintTradegateNotice(notice,store.tradegateNotice,now);
    for(const entry of entries){
      const {price,cell,isin}=entry;
      if(entry.next===undefined || now>=entry.next){
        const {plan,state}=listClock(store.registeredAssets.get(isin),store.storedQuotes.get(isin),now,store.storedStatus==="ok");
        const {text,delay}=countdown(state.mode,plan?.expected*1000-now);
        if(text!==cell.textContent)cell.textContent=text;
        if(text || cell.dataset.phase){
          if(price.dataset.quotePhase!==state.mode || entry.plan!==plan)paintPhase(price,state,plan);
          entry.plan=plan;
          const mode=text?state.mode:"";
          if(cell.dataset.phase!==mode)cell.dataset.phase=mode;
          const hint=text?price.dataset.phaseHint:"";
          if(cell.title!==hint)cell.title=hint;
          cell.style.setProperty("--wake",String(state.progress??1));
        }
        entry.next=text?Math.min(plan.end*1000,now+delay):Infinity;
      }
      show ||= !!cell.textContent;
      next=Math.min(next,entry.next);
    }
    if(header.hidden===show)header.hidden=!show;
    for(const {cell} of entries)if(cell.hidden===show)cell.hidden=!show;
    const detail=store.openDetail;
    if(detail){
      const span=Array.from(detail.owner.cells).filter(c=>!c.hidden).length;
      if(detail.row.cells[0].colSpan!==span)detail.row.cells[0].colSpan=span;
    }
    if(Number.isFinite(next))timer=setTimeout(tick,Math.max(1,Math.ceil(next-marketNow(store))));
  }
  signal.addEventListener("abort",stop,{once:true});
  document.addEventListener("visibilitychange",tick,{signal});
  return visible=>{entries=visible;tick();};
}

module.exports={countdown,createCountdown};
