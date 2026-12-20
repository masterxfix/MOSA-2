"use strict";

const number=new Intl.NumberFormat("de-DE");
const clock=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",hour:"2-digit",minute:"2-digit"});
const ratio=new Intl.NumberFormat("de-DE",{style:"percent",minimumFractionDigits:2,maximumFractionDigits:2});

// A display-only overlay. The official venue totals, comparisons and weekly feed
// never receive the sum of the minutes, including when Hong Kong is first to open.
function volumeDays(data){
  const hk=data.hk, sessions=data.sessions??[];
  const today=data.daily_volume;
  const before=sessions.find(day=>day.session_date!==today?.session_date&&(!hk||day.session_date<hk.today));
  if(!hk)return [today,before];
  const newDay=hk.days[hk.today];
  const current=today?.session_date===hk.today?today:
    newDay?{session_date:hk.today,venues:{},pieces:null,closed:false}:null;
  return [current,before].map(day=>{
    if(!day)return day;
    const profile=hk.days[day.session_date],total=day.venues?.XHKG;
    if(!profile||(!Number.isSafeInteger(total)&&day!==current)||total<profile.sum)return day;
    return {...day,hkProfile:profile,intervals:{...day.intervals,XHKG:profile.bins}};
  });
}

function coverage(profile,total){
  const text=number.format(profile.sum)+" Stück aus "+profile.count+" Minuten";
  const share=total>0?profile.sum/total:null;
  const status=share!=null?ratio.format(share)+" des Tagesvolumens · "+number.format(total-profile.sum)+" Stück ohne Zeitzuordnung":
    "Zwischenstand · letzter Minutenwert "+clock.format(profile.last*1000)+" Uhr";
  return {share,text:text+" · "+status};
}

function addCoverage(amount,profile,total){
  const info=coverage(profile,total),badge=document.createElement("span");
  badge.setAttribute("role","img");
  badge.title=info.text;
  badge.setAttribute("aria-label",info.text);
  const circle=info.share==null?"background:transparent;border:1.5px dashed currentColor":
    "background:conic-gradient(currentColor "+(info.share*360)+"deg,var(--line) 0);mask:radial-gradient(circle,transparent 39%,black 42%)";
  badge.setAttribute("style","display:inline-block;vertical-align:middle;box-sizing:border-box;width:12px;height:12px;border-radius:50%;margin-left:.38rem;cursor:help;color:var(--accent);"+circle);
  amount.append(badge);
}
module.exports={volumeDays,coverage,addCoverage};
