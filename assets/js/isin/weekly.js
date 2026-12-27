"use strict";

const { renderMorning }=require("./weekHongKong");
const { summarize }=require("./weekModel");
const { breadth, volume, venues, list, button, words }=require("./weekCharts");
const { weekFeed }=require("./weekFeed");
const { minutes }=require("./weekOpenings");
const { signals }=require("./weekSignals");
const { panels }=require("./weekPanels");
const { renderPodium }=require("./weekPodium");
const { date }=require("./format");

const unitPreference="m2.week.ranking.unit";
function rankingUnit(){
  try{if(window.localStorage.getItem(unitPreference)==="pieces")return "pieces";}catch{}
  return "turnover";
}

function availableDays(data,scope){
  const rows=data.items.filter(i=>scope==="all"||(scope==="watch")===(i.tracking==="watch"));
  const days=[];
  for(let i=0;i<=data.through;i++){
    if(rows.some(r=>r.quotes[i]||r.volume[i]||r.hk?.[i]))days.push(i);
  }
  return days;
}

function mount(root){
  const lifecycle=new AbortController();
  const el=key=>root.querySelector("[data-week-"+key+"]");
  const content=el("content"),status=el("status"),play=root.querySelector("[data-play]");
  const phase=el("phase"),shifts=root.querySelectorAll("[data-shift]");
  let data,offset=0,interval=null,days=[],signature,stale=false;
  const state={scope:"depot",key:"rate",dir:-1,unit:rankingUnit(),cut:0,expanded:null,measure:"mean",market:"de",minutes:null};
  const replay=el("replay");
  function showPlay(){
    play.textContent=interval?"Ⅱ Pause":"▶ Wochenlauf";
    replay.textContent=interval?"Ⅱ":"▶";
    replay.setAttribute("aria-label",interval?"Treppchen pausieren":"Treppchen abspielen");
    replay.title=interval?"Wochenlauf pausieren":"Wochenlauf am Treppchen starten";
  }
  const stop=()=>{clearInterval(interval);interval=null;showPlay();};
  const last=()=>days.at(-1)??0;
  function range(follow){
    days=availableDays(data,state.scope);
    if(follow||!days.includes(state.cut))state.cut=last();
    if(typeof state.key==="number"&&(state.key>state.cut||!state.cut)){state.key="rate";state.dir=-1;}
  }
  function showPhase(){
    if(!phase||!data)return;
    phase.hidden=false;
    phase.dataset.live=String(!stale&&data.running&&state.cut===last()&&!interval);
    phase.textContent=stale?"Letzter Stand":!data.running?"Wochenabschluss":
      state.cut!==last()||interval?"Rückblick":"Laufend";
  }
  function render(){
    // End the display at elapsed holiday columns without adding replay stops.
    let end=state.cut;
    if(end===last())while(end<data.through&&data.hours?.[end+1]?.de?.session===false)end++;
    const m=summarize(data.items,state.scope,end,data.hours);
    const print=d=>d.split("-").reverse().join(".");
    const title="KW "+data.kw+" · "+print(data.dates[0]).slice(0,6)+" – "+print(data.dates[4]);
    if(el("date").textContent!==title)el("date").textContent=title;
    showPhase();
    renderMorning(el("hk"),data,state.scope,state.cut);
    for(const b of root.querySelectorAll("[data-scope]")){
      const scope=b.dataset.scope;
      const n=data.items.filter(i=>scope==="all"||(scope==="watch")===(i.tracking==="watch")).length;
      b.textContent=({depot:"Depot",watch:"Beobachtet",all:"Alle"})[scope]+" · "+n;
      b.setAttribute("aria-pressed",String(scope===state.scope));
    }
    for(const b of root.querySelectorAll("[data-cut]")){
      const i=+b.dataset.cut;
      b.disabled=!days.includes(i);
      b.setAttribute("aria-pressed",String(!b.disabled&&i===state.cut));
    }
    const span=end===4?"Woche":state.cut===0?"Montag":"Mo – "+words[state.cut];
    root.querySelector("#wk-rank").textContent=days.length?"Rangliste · "+span:"Rangliste";
    breadth(el("breadth"),m,end);volume(el("amount"),m,end);venues(el("venues"),m);
    const insight=signals(m,data,state.scope,end,window.MosaIndicators,state.measure,state);
    const controls=document.activeElement?.dataset;
    const restore=["measure","market","minutes"].find(key=>controls?.[key]);
    panels(el,insight,m,state.scope);
    renderPodium(el,m.rows,end);
    if(restore)el("hours").querySelector('[data-'+restore+'="'+controls[restore]+'"]')?.focus({preventScroll:true});
    const target=el("list"),focused=document.activeElement?.dataset;
    const old=interval?[...root.querySelectorAll("[data-row]")]:[];
    const tops=new Map(old.map(r=>[r.dataset.row,r.getBoundingClientRect().top]));
    const detail=target.querySelector(".wk-detail");
    list(target,m,{...state,cut:end});
    if(detail){
      const next=target.querySelector(".wk-detail");
      if(next?.id===detail.id)next.scrollLeft=detail.scrollLeft;
    }
    if(focused?.expand||focused?.unit||focused?.sort){
      const attr=focused.expand?"expand":focused.unit?"unit":"sort";
      target.querySelector('[data-'+attr+'="'+CSS.escape(focused[attr])+'"]')?.focus({preventScroll:true});
    }
    if(interval && !window.matchMedia("(prefers-reduced-motion: reduce)").matches){
      for(const row of root.querySelectorAll("[data-row]")){
        const delta=tops.get(row.dataset.row)-row.getBoundingClientRect().top;
        if(delta && row.animate)row.animate([{transform:"translateY("+delta+"px)"},{transform:"translateY(0)"}],{duration:480,easing:"ease-out"});
      }
    }
    const expected=m.days.filter((_,i)=>!m.closed[i]);
    const reported=expected.reduce((sum,d)=>sum+d.reported,0);
    const gaps=m.rows.length*expected.length-reported;
    const coverage=gaps===0?"":" · Fehlende Volumendaten ("+gaps+"/"+(gaps+reported)+")";
    const estimated=state.unit==="turnover"&&m.rows.some(r=>r.pieces>0&&r.turnover!=null);
    el("coverage").textContent=m.covered+" von "+m.rows.length+" Titeln im Kursvergleich"+coverage+
      (estimated?" · ≈ Geschätzter Handelsumsatz":"")+
      (m.partial?" · * Enthält Mengen ohne bestätigten Tagesabschluss":"");
    replay.disabled=play.disabled=days.length<2;
  }
  function notice(){
    const waiting=!days.length;
    status.hidden=!waiting;
    status.textContent=waiting?(data.running?"Für diese Auswahl liegen noch keine Wochenwerte vor.":"Für diese Auswahl sind keine Wochenwerte gespeichert."):"";
    content.hidden=waiting;
  }
  const feed=weekFeed({
    signal:lifecycle.signal,
    begin(auto){
      if(auto)return;
      stop();
      for(const b of shifts)b.disabled=true;
      status.hidden=false;status.textContent="Wochenwerte werden geladen …";
      content.setAttribute("aria-busy","true");
    },
    accept(next,auto,revision){
      const fresh=!data||next.dates[0]!==data.dates[0];
      const follow=fresh||!auto||(!interval&&state.cut===last());
      const key=JSON.stringify([next.dates[0],next.running,next.through,next.items,next.model,next.hours]);
      if(fresh){
        stop();
        Object.assign(state,{key:"rate",dir:-1,expanded:null});
      }
      data=next;stale=false;
      if(phase)phase.title="Letzter Abruf · "+date(new Date(revision.asOf).toISOString());
      if(key!==signature||!auto){
        range(follow);
        render();
        signature=key;
      }else showPhase();
      notice();
    },
    failed(back,access,clock){
      stale=true;showPhase();
      const lastRead=clock?" · Letzter Abruf "+date(new Date(clock.asOf).toISOString()):"";
      status.hidden=false;
      status.textContent=(access?"Zugriff unterbrochen · Aktualisierung angehalten":"Abruf fehlgeschlagen")+lastRead+" ";
      const retry=button("","Erneut versuchen");retry.dataset.retry=String(back);status.append(retry);
    },
    settled(back){
      offset=back;
      content.setAttribute("aria-busy","false");
      for(const b of shifts)b.disabled=!data||offset+(+b.dataset.shift)<0||offset+(+b.dataset.shift)>52;
    }
  });
  const advance=()=>{
    const day=days.find(n=>n>state.cut);
    if(day==null){stop();showPhase();return;}
    state.cut=day;render();
    if(day===last()){stop();showPhase();}
  };
  root.addEventListener("click",event=>{
    const b=event.target.closest("button");if(!b||b.disabled)return;
    const d=b.dataset;
    if(d.retry!==undefined){feed.load(+d.retry);return;}
    if(!data)return;
    if(d.shift){feed.load(offset+(+d.shift));return;}
    if(["de","us","both"].includes(d.market)){
      state.market=d.market;render();return;
    }
    if(minutes.includes(+d.minutes)){
      state.minutes=state.minutes===+d.minutes?null:+d.minutes;render();return;
    }
    if(d.measure==="mean"||d.measure==="median"){
      state.measure=d.measure;render();return;
    }
    if(b===play||b===replay){
      if(interval){stop();showPhase();return;}
      Object.assign(state,{key:"rate",dir:-1,expanded:null});
      if(state.cut===last())state.cut=-1;
      interval=setInterval(advance,1700);showPlay();advance();return;
    }
    stop();
    if(d.podiumIsin||d.focusIsin){
      state.expanded=d.podiumIsin||d.focusIsin;
      render();
      const row=el("list").querySelector('[data-expand="'+CSS.escape(state.expanded)+'"]');
      row?.focus({preventScroll:true});
      row?.scrollIntoView({block:"start",behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
      return;
    }
    if(d.scope){
      const follow=state.cut===last();
      state.scope=d.scope;state.expanded=null;range(follow);
      if(!stale)notice();
    }else if(d.cut!==undefined){
      state.cut=+d.cut;range(false);
    }else if((d.unit==="pieces"||d.unit==="turnover")&&d.unit!==state.unit){
      if(state.key===state.unit)state.key=d.unit;
      state.unit=d.unit;
      try{window.localStorage.setItem(unitPreference,state.unit);}catch{}
    }else if(d.sort!==undefined){
      const k=/^[0-4]$/.test(d.sort)?Number(d.sort):d.sort;
      state.dir=k===state.key?-state.dir:k==="name"?1:-1;state.key=k;
    }else if(d.expand){
      state.expanded=state.expanded===d.expand?null:d.expand;
    }else return;
    render();
  },{signal:lifecycle.signal});
  document.addEventListener("visibilitychange",()=>{if(document.hidden){stop();showPhase();}},{signal:lifecycle.signal});
  return {ready:feed.load(0),dispose(){lifecycle.abort();stop();}};
}

module.exports={mount,availableDays};
