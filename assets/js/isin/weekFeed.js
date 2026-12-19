"use strict";

const { acceptRevision } = require("./readState");
const { valid } = require("./quotes");
const { summarize } = require("./weekModel");
const INTERVAL=30000;

function validate(next,back,clock) {
  const revision=acceptRevision({marketClock:clock},next?.as_of,true);
  if(next.status!=="ok"||next.dates?.length!==5||!next.dates.every(d=>/^\d{4}-\d\d-\d\d$/.test(d))||
    !Number.isInteger(next.through)||next.through<0||next.through>4||
    typeof next.running!=="boolean"||(back>0&&next.running)||(!next.running&&next.through!==4)||
    !Number.isSafeInteger(next.next_monday)||next.next_monday*1000<=revision.asOf||
    !Array.isArray(next.items)||!next.items.every(i=>valid(i.isin)&&i.quotes?.length===5&&i.volume?.length===5))
    throw Error("Invalid week");
  summarize(next.items,"all",next.through);
  return revision;
}

// One visible current week, one in-flight request. Weekend reports sleep until
// Berlin's next Monday. The server supplies that instant, including the DST shift.
function weekFeed({signal,begin,accept,failed,settled}){
  let timer,active,clock,week,offset=0,stopped=false;
  const cancel=()=>{clearTimeout(timer);active?.abort();active=null;};
  const visible=()=>!document.hidden&&!signal.aborted;
  function schedule(started,ok){
    clearTimeout(timer);
    if(!visible()||offset!==0||active||stopped)return;
    const sleep=ok&&!week.running?week.next_monday*1000-clock.asOf+250:INTERVAL;
    timer=setTimeout(()=>{if(visible())load(0,true);},Math.max(250,sleep-(performance.now()-started)));
  }
  async function load(back,auto=false){
    if(signal.aborted||back<0||back>52||(auto&&(active||stopped||!visible())))return;
    cancel();
    const started=performance.now(),ctrl=new AbortController();
    active=ctrl;
    const timeout=setTimeout(()=>ctrl.abort(),6500);
    const clear=()=>clearTimeout(timeout);
    ctrl.signal.addEventListener("abort",clear,{once:true});
    let ok=false;
    if(!auto)stopped=false;
    begin(auto);
    try{
      const response=await fetch("api/market.php?view=week&back="+back,
        {cache:"no-store",credentials:"same-origin",signal:ctrl.signal,headers:{Accept:"application/json"}});
      if(active!==ctrl)return;
      if(response.status===401||response.status===403)stopped=true;
      if(!response.ok)throw Error("week");
      const next=await response.json();
      if(active!==ctrl||signal.aborted)return;
      if(ctrl.signal.aborted)throw Error("timeout");
      const revision=validate(next,back,clock);
      if(week&&back===offset&&next.dates[0]<week.dates[0])throw Error("OLD_WEEK");
      accept(next,auto,revision);
      week=next;offset=back;clock=revision;ok=true;
    }catch{
      if(active===ctrl&&!signal.aborted)failed(back,stopped,clock);
    }finally{
      clear();
      if(active===ctrl&&!signal.aborted){
        active=null;
        settled(offset);
        schedule(started,ok);
      }
    }
  }
  document.addEventListener("visibilitychange",()=>{
    if(!visible()){clearTimeout(timer);return;}
    if(offset===0&&!active&&!stopped)load(0,true);
  },{signal});
  signal.addEventListener("abort",cancel,{once:true});
  return {load};
}

module.exports={weekFeed};
