"use strict";

const {todayInBerlin,date}=require("./format");
const {clock,dayLabel,hongKongLabel}=require("./hongKong");
const minute=60000;
const nextTime=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",weekday:"short",hour:"2-digit",minute:"2-digit"});
const isDomestic=q=>q?.currency==="EUR"&&(!q.unit||q.unit==="EUR")&&
  /Tradegate|Lang & Schwarz|Frankfurt|gettex|XETR|XETA|XFRA|FRA[A-Z]|XGAT|XGRM|TGAT|MUND/i.test(q.venue||"");

function phase(plan,now,stamp,delay,healthy=true){
  if(!healthy)return {mode:"offline"};
  if(stamp<=now&&now-stamp<=delay*minute)return {mode:"active"};
  if(!plan||![plan.start,plan.expected,plan.end].every(Number.isFinite)||
    plan.start>plan.expected||plan.expected>=plan.end||now>=plan.end*1000)return {mode:"unknown"};
  // Don't report a missed opening once a real quote for that session exists.
  if(stamp>=plan.start*1000&&stamp<=now)return {mode:"stale",progress:1,age:Math.floor((now-stamp)/minute)};
  const left=(plan.expected*1000-now)/minute;
  if(left>15)return {mode:"sleep",progress:0};
  if(left>0)return {mode:"wake",progress:1-left/15};
  return {mode:left>=-5?"waiting":"late",progress:1};
}

function domesticPhase(plan,now,q,healthy){
  if(q&&!isDomestic(q))return {mode:"unknown"};
  return phase(plan,now,Date.parse(q?.market_at),15,healthy);
}

function paintPhase(element,state,plan){
  if(!element||!element.dataset)return;
  const {mode,progress}=state;
  element.dataset.quotePhase=mode;
  if(element.style?.setProperty)element.style.setProperty("--wake",String(progress??1));
  let hint="";
  if(plan&&["sleep","wake","waiting","late"].includes(mode)){
    const when=nextTime.format(plan.expected*1000);
    hint=({sleep:"Ruhephase",wake:"Kurs erwartet",waiting:"Warte auf Kurs",late:"Kurs überfällig"})[mode]+
      " · ca. "+when+" (Berlin) · "+(plan.samples?plan.samples+(plan.samples===1?" Vergleichstag":" Vergleichstage"):"Schätzung");
  }else if(mode==="stale")hint="Letzter Kurs vor "+state.age+" Min.";
  else if(mode==="offline")hint="Letzter gespeicherter Stand · Abruf prüfen";
  if(hint)element.title=hint;
  else if(element.dataset.phaseHint&&element.title===element.dataset.phaseHint)element.title="";
  element.dataset.phaseHint=hint;
}

// Only the header changes priority. The stored EUR quote, chart series and portfolio stay in EUR.
function referenceState(asset,q,now,healthy,previous){
  const hk=asset?.hongKong;
  const plan=asset?.windows?.hk;
  if((!hk&&!plan)||(q&&!isDomestic(q)))return null;
  const day=todayInBerlin(now);
  const local=Date.parse(q?.market_at),seen=Date.parse(q?.captured_at);
  const stamp=Date.parse(hk?.market_at),received=hk?.received*1000;
  const valid=hk?.kind==="minute"&&hk.mic==="XHKG"&&hk.currency==="HKD"&&Number.isFinite(hk.price)&&hk.price>0&&
    hk.session===day&&stamp<=received&&received<=now&&todayInBerlin(stamp)===day;
  const de=local<=seen&&seen<=now&&todayInBerlin(local)===day&&seen-local<=30*minute;
  const prior=previous?.day===day?previous:null;
  const domestic=de||!!prior?.domestic;
  const fresh=valid&&now-stamp<=30*minute;
  const lead=!!(valid&&!domestic&&(prior?.lead||(fresh&&healthy)));
  const state=phase(plan,now,valid?stamp:NaN,30,healthy);
  return {day,lead,domestic,state,stamp,fresh};
}

function euroLabel(quote,archive,day){
  const market=Date.parse((quote||archive)?.market_at);
  return Number.isFinite(market)?(quote?"EUR":"Archiv")+" · "+
    (todayInBerlin(market)===day?"":dayLabel(todayInBerlin(market))+" ")+clock.format(market):"EUR · —";
}

function renderReference(body,stats,asset,quote,now,side,node){
  let group=body.querySelector(".market-pair");
  if(!side){
    if(group){group.before(stats);group.remove();stats.title="";}
    return;
  }
  const hk=asset.hongKong;
  let ref=group?.querySelector(".market-hk");
  if(!group){
    group=node("div","market-pair");
    ref=node("div","market-hk");
    stats.before(group);
    group.append(stats,ref);
  }
  const old=group.dataset.lead;
  const lead=side.lead?"hk":"de";
  const moving=old&&lead!==old&&group.animate&&!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const boxes=moving?[stats,ref].map(el=>el.getBoundingClientRect()):[];
  group.dataset.lead=lead;
  const primary=quote||asset.archive;
  stats.title=quote?quote.venue+" · "+quote.quote_type+" · "+date(quote.market_at,""):primary?"Archivkurs":"Noch kein EUR-Kurs";
  const dayBar=hk?.kind==="daily";
  const data=hongKongLabel(hk);
  const stamp=dayBar?dayLabel(hk.session)+" Schluss":data?clock.format(side.stamp)+" · "+Math.floor((now-side.stamp)/minute)+" Min.":"—";
  const description=node("small","","HK · "+stamp);
  const amount=node("strong","",data?.amount||"—");
  const change=node("span","",data?.move||"");
  change.title="Zum vorigen Schlusskurs in Hongkong";
  if(hk?.change)change.dataset.direction=hk.change>0?"up":"down";
  const comparison=node("span","");
  comparison.append(change);
  if(data&&hk.eur>0){
    const value=data.converted.replaceAll(" ","\u00a0");
    comparison.append(node("small","",(data.move?" ":"")+"("+value+")"));
  }
  ref.replaceChildren(description,amount,comparison);
  const chart=body.querySelector(".focus-chart");
  if(chart)chart.dataset.currency="EUR";
  paintPhase(ref,side.state,asset.windows?.hk);
  ref.title=[ref.dataset.phaseHint,data?.full].filter(Boolean).join(" · ");
  if(moving){
    const after=[stats,ref].map(el=>el.getBoundingClientRect());
    [stats,ref].forEach((el,i)=>{
      const x=boxes[i].left-after[i].left,y=boxes[i].top-after[i].top;
      el.animate([{transform:"translate("+x+"px,"+y+"px)",opacity:.75},{opacity:0,offset:.46},
        {opacity:0,offset:.54},{transform:"translate(0,0)",opacity:1}],{duration:800,easing:"ease-in-out"});
    });
  }
}
module.exports={phase,domesticPhase,paintPhase,referenceState,euroLabel,renderReference};
