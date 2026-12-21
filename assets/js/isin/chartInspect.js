"use strict";

const {chartDate,fmtPrice,focusPercent}=require("./format");
const {nearestPoint}=require("./chartScale");
const clock=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",timeStyle:"medium"});
const weekday=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",weekday:"short"});

// This wrapper survives live redraws. Coordinates, markers and hit testing use the same scale.
function instrumentPlot(plot,svg,node,points,xs,ys,markers,period,compact,unit,fan=false){
  const last=points.length-1;
  const active=plot.dataset.period===period?Number(plot.dataset.selected):NaN;
  plot.dataset.period=period;
  plot.replaceChildren(svg);
  plot.tabIndex=0;
  plot.setAttribute("role","slider");
  const help=compact?" · Zeitachse nach Kurspunkten, Pausen verkürzt":"";
  const description=svg.getAttribute("aria-label")+help+(markers.length?" · "+markers.map(m=>m.label).join(" · "):"");
  plot.setAttribute("aria-label",description);
  plot.setAttribute("aria-valuemin","1");
  plot.setAttribute("aria-valuemax",points.length);
  svg.setAttribute("aria-hidden","true");
  for(const {name,x,label} of markers){
    const start=node("span","course-open");
    const tag=node("span","",name);
    start.style.left=x*100+"%";
    if(x>.89)tag.style.right="3px";
    start.title=label;
    start.append(tag);
    plot.append(start);
  }
  function dot(kind,index){
    const mark=node("span","course-dot "+kind);
    mark.style.left=xs[index]*100+"%";
    mark.style.top=ys[index]+"%";
    plot.append(mark);
    return mark;
  }
  const hi=ys.indexOf(Math.min(...ys)),lo=ys.indexOf(Math.max(...ys));
  if(hi!==lo){
    if(hi!==last)dot("course-high",hi);
    if(lo!==last)dot("course-low",lo);
  }
  dot("course-last"+(hi===lo?"":hi===last?" course-high":lo===last?" course-low":""),last);
  const cursor=node("span","course-cursor");
  const point=dot("course-selected",last);
  const info=node("span","course-info");
  const stamp=node("span",""),price=node("strong",""),change=node("span","");
  info.append(stamp,price,change);
  plot.append(cursor,info);
  let selected,visible;
  function show(index,inspect=true){
    index=Math.max(0,Math.min(last,index));
    if(index===selected && visible===inspect)return;
    selected=index;
    visible=inspect;
    const [t,value]=points[index];
    const ms=t*1000;
    const when=weekday.format(ms)+" "+chartDate.format(ms)+" · "+clock.format(ms);
    const kind=hi===lo?"":index===hi?"Hoch · ":index===lo?"Tief · ":"";
    const amount=kind+fmtPrice(value)+" "+unit;
    const delta=focusPercent.format((Number(value)-Number(points[0][1]))/Number(points[0][1]));
    plot.setAttribute("aria-valuenow",index+1);
    plot.setAttribute("aria-valuetext",when+" · "+amount+" · "+delta+" seit Beginn");
    cursor.hidden=point.hidden=info.hidden=!inspect;
    if(!inspect){delete plot.dataset.selected;return;}
    plot.dataset.selected=String(t);
    cursor.style.left=point.style.left=xs[index]*100+"%";
    point.style.top=ys[index]+"%";
    info.style.insetInlineStart=xs[index]>.5?"4px":"auto";
    info.style.insetInlineEnd=xs[index]>.5?"auto":"4px";
    info.style.top=ys[index]>50?"4px":"auto";
    info.style.bottom=ys[index]>50?"auto":"4px";
    stamp.textContent=when;
    price.textContent=amount;
    change.textContent=delta;
  }
  const reset=()=>show(last,false);
  const restore=points.findIndex(([t])=>t===active);
  if(restore>=0)show(restore);else reset();
  function pick(e){
    const rect=plot.getBoundingClientRect();
    const x=(e.clientX-rect.left)/rect.width;
    if(fan && x>xs[last]+.01){reset();return;}
    show(nearestPoint(xs,x));
  }
  plot.onpointerdown=e=>{
    if(!e.isPrimary || e.button!==0)return;
    plot.setPointerCapture(e.pointerId);
    pick(e);
  };
  plot.onpointermove=e=>{if(e.isPrimary && (e.pointerType==="mouse"||e.buttons))pick(e);};
  plot.onpointerleave=e=>{if(e.pointerType==="mouse")reset();};
  plot.onblur=plot.onpointercancel=reset;
  plot.onfocus=()=>show(selected);
  plot.onkeydown=e=>{
    if(e.key==="Escape"){reset();return;}
    const keys={ArrowLeft:selected-1,ArrowRight:selected+1,ArrowDown:selected-1,ArrowUp:selected+1,Home:0,End:last};
    if(Object.hasOwn(keys,e.key)){e.preventDefault();show(keys[e.key]);}
  };
}

module.exports={instrumentPlot};
