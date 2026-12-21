"use strict";

const {todayInBerlin,chartDate,axisClock,weekDays}=require("./format");

const weekday=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",weekday:"long"});

function weekScale(points,start){
  const stamp=start*1000;
  const [hour,minute]=axisClock.format(stamp).split(":").map(Number);
  const monday=Math.floor(start/60)*60-(weekDays.indexOf(weekday.format(stamp))*1440+hour*60+minute)*60;
  // Monday through Friday occupy one fifth each. Do not stretch Monday over future days.
  const xs=points.map(([time])=>(time-monday)/(5*86400));
  const ticks=weekDays.map((name,i)=>({x:(i+.5)/5,label:i===0||i===4?name:chartDate.format((monday+(i+.5)*86400)*1000)}));
  return {xs,compact:false,ticks,monday};
}

// Use actual dates, not interpolated timestamps on a compressed axis.
function pointTicks(points,sessions){
  const last=points.length-1, firstDay=todayInBerlin(points[0][0]*1000), lastDay=todayInBerlin(points[last][0]*1000);
  const indices=[0];
  if(sessions?.length && firstDay!==lastDay){
    const wanted=new Set(sessions);
    let previous=firstDay;
    for(let i=1;i<last;i++){
      const day=todayInBerlin(points[i][0]*1000);
      if(day!==previous && day!==lastDay && wanted.has(day))indices.push(i);
      previous=day;
    }
  }else{
    for(let i=1;i<4;i++)indices.push(Math.round(i*last/4));
  }
  indices.push(last);
  const ticks=[];
  const fmt=firstDay===lastDay?axisClock:chartDate;
  const endLabel=fmt.format(points[last][0]*1000);
  for(const index of indices){
    const x=index/last,label=fmt.format(points[index][0]*1000);
    if(index!==0 && index!==last && (x-ticks.at(-1).x<(ticks.length===1 ? .18 : .16) || x>.80 || label===endLabel))continue;
    if(ticks.at(-1)?.label===label)continue;
    ticks.push({x,label});
  }
  const candidates=ticks.filter(t=>t.x>=.34 && t.x<=.66);
  const middle=candidates.find(t=>t===ticks[2]) ?? candidates[0];
  if(middle)middle.mobile=true;
  return ticks;
}

function courseScale(points,period,sessions){
  const start=points[0][0],end=points.at(-1)[0];
  if(period==="week")return weekScale(points,start);
  const compact=period==="five"||period==="all";
  const xs=points.map(([t],i)=>compact||end===start?i/(points.length-1):(t-start)/(end-start));
  if(compact)return {xs,compact,ticks:pointTicks(points,sessions)};
  const intervals=Math.min(4,Math.max(1,Math.floor((end-start)/60)));
  const count=Math.floor(start/60)===Math.floor(end/60)?1:intervals+1;
  const fmt=chartDate.format(start*1000)===chartDate.format(end*1000)?axisClock:chartDate;
  const ticks=Array.from({length:count},(_,i)=>({x:i/intervals,label:fmt.format((start+(end-start)*i/intervals)*1000)}));
  return {xs,compact,ticks};
}

function nearestPoint(xs,x){
  let a=0,b=xs.length-1;
  while(a<b){
    const i=(a+b)>>1;
    if(x>(xs[i]+xs[i+1])/2)a=i+1;
    else b=i;
  }
  return a;
}

function openingMarkers(open,start,end,calendar){
  if(!open || end<=start)return [];
  const result=[];
  for(const [name,time] of [["DE",open.de],["US",open.us]]){
    if(!Number.isFinite(time)||time<start||time>end)continue;
    if(name==="US"&&!calendar?.session(open.date))continue;
    result.push({name,x:(time-start)/(end-start),label:name+" · "+axisClock.format(time*1000)+" Uhr"});
  }
  return result;
}

module.exports={courseScale,nearestPoint,openingMarkers};
