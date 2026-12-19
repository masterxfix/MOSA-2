"use strict";

const { summarize }=require("./weekModel");
const { breadth, volume, venues, list, button, words }=require("./weekCharts");
const { valid }=require("./quotes");

function mount(root){
  const lifecycle=new AbortController();
  const el=key=>root.querySelector("[data-week-"+key+"]");
  const content=el("content"),status=el("status"),play=root.querySelector("[data-play]");
  let data,offset=0,request,interval=null;
  const state={scope:"depot",key:"rate",dir:-1,cut:4,expanded:null};
  const stop=()=>{clearInterval(interval);interval=null;play.textContent="▶ Wochenlauf";};
  const reset=()=>{stop();Object.assign(state,{cut:4,key:"rate",dir:-1,expanded:null});};
  function render(){
    const m=summarize(data.items,state.scope,state.cut);
    const print=d=>d.split("-").reverse().join(".");
    el("date").textContent="KW "+data.kw+" · "+print(data.dates[0]).slice(0,6)+" – "+print(data.dates[4]);
    for(const b of root.querySelectorAll("[data-scope]")){
      const scope=b.dataset.scope;
      const n=data.items.filter(i=>scope==="all"||(scope==="watch")===(i.tracking==="watch")).length;
      b.textContent=({depot:"Depot",watch:"Beobachtet",all:"Alle"})[scope]+" · "+n;
      b.setAttribute("aria-pressed",String(scope===state.scope));
    }
    for(const b of root.querySelectorAll("[data-cut]"))b.setAttribute("aria-pressed",String(+b.dataset.cut===state.cut));
    const span=state.cut===4?"Woche":state.cut===0?"Montag":"Mo – "+words[state.cut];
    root.querySelector("#wk-rank").textContent="Rangliste · "+span;
    breadth(el("breadth"),m,state.cut);volume(el("amount"),m,state.cut);venues(el("venues"),m);
    const old=new Map([...root.querySelectorAll("[data-row]")].map(r=>[r.dataset.row,r.getBoundingClientRect().top]));
    list(el("list"),m,state);
    if(interval && !window.matchMedia("(prefers-reduced-motion: reduce)").matches){
      for(const row of root.querySelectorAll("[data-row]")){
        const delta=old.get(row.dataset.row)-row.getBoundingClientRect().top;
        if(delta && row.animate)row.animate([{transform:"translateY("+delta+"px)"},{transform:"translateY(0)"}],{duration:480,easing:"ease-out"});
      }
    }
    const total=m.rows.length*(state.cut+1);
    const gaps=total-m.reported;
    const coverage=gaps===0?"":" · "+gaps+(gaps===1?" fehlender Tagesstand":" fehlende Tagesstände");
    el("coverage").textContent=m.covered+" von "+m.rows.length+" Titeln im Kursvergleich"+coverage+
      (m.partial?" · * Enthält Mengen ohne bestätigten Tagesabschluss":"");
    play.disabled=!m.rows.length || !data.items.some(i=>i.quotes.some(Boolean)||i.volume.some(Boolean));
  }
  async function load(back){
    stop();
    request?.abort();
    const ctrl=new AbortController();request=ctrl;
    const timeout=setTimeout(()=>ctrl.abort(),6500);
    for(const b of root.querySelectorAll("[data-shift]"))b.disabled=true;
    status.hidden=false;status.textContent="Wochenwerte werden geladen …";
    content.setAttribute("aria-busy","true");
    try{
      const response=await fetch("api/market.php?view=week&back="+back,
        {cache:"no-store",credentials:"same-origin",signal:ctrl.signal,headers:{Accept:"application/json"}});
      if(!response.ok)throw Error("week");
      const next=await response.json();
      if(request!==ctrl || lifecycle.signal.aborted)return;
      if(next.status!=="ok"||next.dates?.length!==5||!Array.isArray(next.items)||
        !next.items.every(i=>valid(i.isin)&&i.quotes?.length===5&&i.volume?.length===5))throw Error("data");
      summarize(next.items,"all");
      data=next;offset=back;reset();render();content.hidden=false;
      status.hidden=data.items.some(i=>i.quotes.some(Boolean)||i.volume.some(Boolean));
      status.textContent=status.hidden?"":"Für diese Woche sind keine Daten gespeichert.";
    }catch{
      if(request!==ctrl || lifecycle.signal.aborted)return;
      status.hidden=false;
      status.textContent=data?"Abruf fehlgeschlagen. Die angezeigte Woche bleibt erhalten. ":"Wochenwerte sind gerade nicht verfügbar. ";
      const retry=button("","Erneut versuchen");retry.dataset.retry=String(back);status.append(retry);
    }finally{
      clearTimeout(timeout);
      if(request===ctrl&&!lifecycle.signal.aborted){
        content.setAttribute("aria-busy","false");
        for(const b of root.querySelectorAll("[data-shift]"))b.disabled=!data||offset+(+b.dataset.shift)<0||offset+(+b.dataset.shift)>52;
      }
    }
  }
  root.addEventListener("click",event=>{
    const b=event.target.closest("button");if(!b||b.disabled)return;
    const d=b.dataset;
    if(d.retry!==undefined){load(+d.retry);return;}
    if(!data)return;
    if(d.shift){load(offset+(+d.shift));return;}
    if(b===play){
      if(interval){stop();return;}
      if(state.cut===4)state.cut=0;
      else state.cut++;
      Object.assign(state,{key:"rate",dir:-1,expanded:null});
      if(state.cut<4){
        play.textContent="Ⅱ Pause";
        interval=setInterval(()=>{
          state.cut++;render();
          if(state.cut===4)stop();
        },1700);
      }
      render();return;
    }
    stop();
    let focus;
    if(d.scope){state.scope=d.scope;state.expanded=null;}
    else if(d.cut!==undefined){
      state.cut=+d.cut;
      if(typeof state.key==="number"&&(state.key>state.cut||state.cut===0)){state.key="rate";state.dir=-1;}
    }else if(d.sort!==undefined){
      const k=/^[0-4]$/.test(d.sort)?Number(d.sort):d.sort;
      state.dir=k===state.key?-state.dir:k==="name"?1:-1;state.key=k;
      focus='[data-sort="'+d.sort+'"]';
    }else if(d.expand){
      state.expanded=state.expanded===d.expand?null:d.expand;
      focus='[data-expand="'+d.expand+'"]';
    }else return;
    render();
    if(focus)root.querySelector(focus)?.focus({preventScroll:true});
  },{signal:lifecycle.signal});
  document.addEventListener("visibilitychange",()=>{if(document.hidden)stop();},{signal:lifecycle.signal});
  return {ready:load(0),dispose(){lifecycle.abort();request?.abort();stop();}};
}

module.exports={mount};
