(() => {
  "use strict";
  const main=document.querySelector("main.activity");
  if (!main) return;
  const el=k=>main.querySelector("[data-ac-"+k+"]");
  const tabs=[...main.querySelectorAll("[data-filter]")];
  const options={timeZone:"Europe/Berlin"};
  const date=new Intl.DateTimeFormat("de-DE",{...options,day:"2-digit",month:"2-digit",year:"2-digit"});
  const clock=new Intl.DateTimeFormat("de-DE",{...options,timeStyle:"medium"});
  let rows=[], filter="all", ref="", limit=50, timer, controller, last="";
  function label(key){return "#"+key.slice(-6).toUpperCase()}
  const sorters=main.querySelectorAll("button[data-sort]");
  const collator=new Intl.Collator("de",{numeric:true,sensitivity:"base"});
  let key="time", direction=-1;
  function compare(a,b){
    if(key==="time") return direction*(a.time-b.time);
    if(key==="ref") return direction*label(a.ref).localeCompare(label(b.ref),"de");
    return direction*collator.compare(a[key],b[key]);
  }
  for(const button of sorters) button.onclick=()=>{
    const next=button.dataset.sort;
    direction=next===key?-direction:(next==="time"?-1:1);
    key=next;
    for(const b of sorters) {
      if(b===button) b.parentElement.setAttribute("aria-sort",direction===1?"ascending":"descending");
      else b.parentElement.removeAttribute("aria-sort");
    }
    draw();
  };
  function draw(){
    const visible=rows.filter(item=>ref ? item.ref===ref :
      filter==="all" || item.group===filter || (filter==="stop" && item.tone==="stop"));
    visible.sort(compare);
    el("reset").hidden=!ref;
    el("reset").textContent=ref ? "Vorgang "+label(ref)+" ×" : "";
    el("count").textContent=visible.length+(visible.length===1?" Eintrag":" Einträge");
    el("more").hidden=visible.length<=limit;
    el("empty").hidden=visible.length!==0;
    el("empty").textContent=rows.length?"Keine passenden Einträge.":"Noch keine Aktivitäten.";
    for (const tab of tabs) tab.setAttribute("aria-pressed",String(!ref && tab.dataset.filter===filter));
    const frag=document.createDocumentFragment();
    for (const item of visible.slice(0,limit)){
      const tr=document.createElement("tr");
      const time=item.time*1000;
      const day=document.createElement("span");
      day.textContent=date.format(time);
      tr.insertCell().append(day," ",clock.format(time));
      tr.insertCell().textContent=item.who;
      tr.insertCell().textContent=item.action;
      const result=tr.insertCell();
      result.className="ac-result";
      result.dataset.tone=item.tone;
      result.textContent=item.result;
      const button=document.createElement("button");
      button.type="button";
      button.className="ac-ref";
      button.textContent=label(item.ref);
      button.title=ref?"Alle Vorgänge anzeigen":"Nur diesen Vorgang anzeigen";
      button.setAttribute("aria-label",button.title+" "+button.textContent);
      button.onclick=()=>{ref=ref?"":item.ref;limit=50;draw();(ref?el("reset"):tabs.find(t=>t.dataset.filter===filter)).focus()};
      tr.insertCell().append(button);
      frag.append(tr);
    }
    el("rows").replaceChildren(frag);
  }
  for(const tab of tabs) tab.onclick=()=>{ref="";filter=tab.dataset.filter;limit=50;draw()};
  el("more").onclick=()=>{limit+=50;draw()};
  el("reset").onclick=()=>{ref="";limit=50;draw();tabs.find(t=>t.dataset.filter===filter).focus()};
  async function update(){
    clearTimeout(timer);
    if(controller) return;
    controller=new AbortController();
    try{
      const response=await fetch("/api/activities.php",{cache:"no-store",redirect:"error",mode:"same-origin",
        headers:{"X-M2-Activities":"1"},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(6000)])});
      if(!response.ok) throw Error();
      const data=await response.json();
      if(!Array.isArray(data.rows)||!Number.isInteger(data.now)) throw Error();
      const snapshot=JSON.stringify(data.rows);
      if(last!==snapshot){
        rows=data.rows;
        last=snapshot;
        draw();
      }
      el("update").dataset.state="ok";
      el("update").textContent="Stand "+clock.format(data.now*1000);
    }catch{
      rows=[];last="";ref="";
      draw();
      el("empty").textContent="Protokoll nicht verfügbar. M2 versucht es erneut.";
      el("update").textContent="Verbindung prüfen";
      el("update").dataset.state="stop";
    }finally{
      controller=null;
      if(!document.hidden) timer=setTimeout(update,5000);
    }
  }
  document.addEventListener("visibilitychange",()=>{clearTimeout(timer);if(!document.hidden)update()});
  addEventListener("pagehide",()=>{clearTimeout(timer);controller?.abort();rows=[];last="";ref="";draw()});
  addEventListener("pageshow",e=>{if(e.persisted)update()});
  const ready=document.readyState==="complete"?Promise.resolve():new Promise(r=>addEventListener("load",r,{once:true}));
  Promise.all([update(),ready]).then(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
    const ms=Math.round(performance.now());
    const timing=document.querySelector("[data-page-load-time]");
    timing.textContent=ms+" ms";
    timing.setAttribute("aria-label","Seitenladezeit "+ms+" ms");
  })));
})();
