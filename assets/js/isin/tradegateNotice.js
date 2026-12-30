"use strict";

const { todayInBerlin, axisClock } = require("./format");
const weekday=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",weekday:"short"});
const labels={year_end:"Jahresschlussbörse",short:"Verkürzter Handel",holiday:"Feiertagspause"};

function tradegateNotice(plan,now) {
  if(!plan || !Object.hasOwn(labels,plan.kind) || !Number.isSafeInteger(plan.until)
      || !(now<plan.until*1000) || plan.until*1000-now>11*86400000)return null;
  const {kind,open,close}=plan;
  if(open!==null && open!==plan.until)return null;
  const parts=["Tradegate",labels[kind]];
  let next=plan.until*1000;
  if(kind!=="holiday"){
    if(!Number.isSafeInteger(close) || close>=plan.until || plan.until-close>11*86400)return null;
    const end=close*1000;
    if(now<end)next=end;
    const sameDay=todayInBerlin(now)===todayInBerlin(end);
    parts.push(now<end?"heute bis "+axisClock.format(end)+" Uhr":
      sameDay?"Handel beendet um "+axisClock.format(end)+" Uhr":"geschlossen");
  }
  if(open!==null){
    const time=open*1000;
    const day=todayInBerlin(now)===todayInBerlin(time)?"heute":weekday.format(time);
    parts.push("Wiedereröffnung "+day+" "+axisClock.format(time)+" Uhr");
  }
  return {text:parts.join(" · "),next};
}

function paintTradegateNotice(element,plan,now){
  if(!element)return Infinity;
  const notice=tradegateNotice(plan,now);
  const text=notice?.text??"";
  if(element.textContent!==text)element.textContent=text;
  if(element.hidden!==!notice)element.hidden=!notice;
  return notice?.next??Infinity;
}

module.exports={tradegateNotice,paintTradegateNotice};
