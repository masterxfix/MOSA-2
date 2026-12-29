(() => {
  "use strict";
  const icon=document.querySelector("[data-ticket-icon]");
  if(!icon)return;
  const badge=icon.querySelector("b"), storage="m2.tickets.pending.v1";
  const uid=()=>crypto.randomUUID().replaceAll("-","");
  const stream=uid();
  const names={market:"Marktdaten · Browser",pulse:"Collector",db:"Datenbank",quotes:"Kursanbieter",
    volume:"Volumen",reader:"M2 · Serverabruf",nova:"NOVA",capacity:"Kapazität"};
  const time=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",dateStyle:"short",timeStyle:"medium"});
  const stamp=at=>time.format(at*1000);
  const number=id=>"#"+String(id).padStart(4,"0");
  let pending=[],sending=false,watch=false,active=null,first=true;
  try {
    pending=JSON.parse(sessionStorage.getItem(storage)||"[]").filter(s=>s.at>Date.now()/1000-86000);
  }catch{pending=[];}
  function save(){
    try{
      if(pending.length)sessionStorage.setItem(storage,JSON.stringify(pending));
      else sessionStorage.removeItem(storage);
    }catch{ /* The in-memory queue is independent of browser storage. */ }
  }
  async function api(search="",body=null,signal=null){
    const headers={"X-M2-Tickets":"1"};
    if(body)headers["Content-Type"]="application/json";
    const timeout=AbortSignal.timeout(6000);
    const res=await fetch("api/tickets.php"+search,{headers,method:body?"POST":"GET",
      credentials:"same-origin",mode:"same-origin",redirect:"error",cache:"no-store",
      body:body?JSON.stringify(body):undefined,signal:signal?AbortSignal.any([signal,timeout]):timeout});
    if(!res.ok)throw Error(String(res.status));
    return res.json();
  }
  function status(data){
    const n=Object.entries(data.counts).reduce((a,[s,v])=>a+(s==="Geschlossen"?0:v),0);
    watch=data.signals.some(s=>s.source==="market" && (s.bad || s.stable));
    icon.toggleAttribute("data-active",n>0);
    icon.removeAttribute("data-unknown");
    icon.title=n===1?"1 aktives Ticket":n+" aktive Tickets";
    icon.setAttribute("aria-label",icon.title);
    badge.textContent=String(n);
    badge.hidden=n===0;
  }
  function unavailable(){
    icon.title=pending.length?"Ticketprotokoll · Übertragung ausstehend":"Tickets nicht erreichbar";
    icon.setAttribute("aria-label",icon.title);
    icon.setAttribute("data-unknown","");
    badge.textContent="?";
    badge.hidden=false;
  }
  async function flush(){
    if(sending || !pending.length)return;
    const batch=pending.slice(0,40);
    sending=true;
    try{
      const data=await api("",{action:"market",samples:batch});
      pending=pending.filter(s=>!batch.includes(s));
      save();
      status(data);
    }catch{unavailable();}
    finally{sending=false;}
  }
  function sample(kind,http,ms,last){
    if(kind==="ok" && !first && !watch && !pending.length)return;
    first=false;
    if(kind!=="ok")watch=true;
    pending.push({stream,kind,http:http||0,ms:Math.min(3600000,Math.max(ms,0)),
      last:Number.isFinite(last)?Math.floor(last/1000):null,at:Math.floor(Date.now()/1000)});
    // Retain the first two measurements even during an extended disconnect.
    if(pending.length>40)pending.splice(2,pending.length-40);
    save();
    void flush();
  }
  async function pulse(){
    if(document.hidden)return;
    if(pending.length){
      pending=pending.filter(s=>s.at>Date.now()/1000-86000);
      await flush();
    }
    if(active)return active();
    if(pending.length || sending)return;
    try{status(await api("?brief=1"));}catch{unavailable();}
  }
  addEventListener("online",pulse);
  document.addEventListener("visibilitychange",pulse);
  setInterval(pulse,30000);
  if(!document.querySelector("main.tk") || pending.length)void pulse();

  function add(root,tag,text="",cls=""){
    const e=document.createElement(tag);
    if(cls)e.className=cls;
    e.textContent=text;
    root.append(e);
    return e;
  }
  function button(root,text,task,cls=""){
    const b=add(root,"button",text,cls);
    b.type="button";b.onclick=task;
    return b;
  }
  function options(select,values,picked){
    select.replaceChildren();
    for(const v of values)select.add(new Option(v,v,v===picked,v===picked));
  }
  function mount(main){
    const el=key=>main.querySelector("[data-tk-"+key+"]");
    const rows=el("rows"),form=main.querySelector("#tk-create"),find=el("find"),error=el("error");
    const scope=new AbortController(), {signal}=scope;
    let data=null,states=[],filter="",limit=60,focusId=0,busy=false,writing=false,serial=0;
    let key=uid(),shown=0,previous="",loaded=new Map();
    const open=new Set(),dirty=new Set();
    function warn(message=""){error.textContent=message;error.hidden=!message;}
    function trouble(e){
      if(signal.aborted)return;
      warn(e.message==="409"?"Ticket wurde inzwischen geändert. Bitte den Verlauf aktualisieren und die Eingabe prüfen.":
        e.message==="422"?"Eingaben prüfen. Mindestens eine Änderung oder Notiz ist erforderlich.":
        "Ticketdienst nicht erreichbar. Bitte erneut versuchen.");
    }
    async function write(body,control){
      if(writing)return;
      writing=true;control.disabled=true;warn();
      try{
        const r=await api("",body,signal);
        if(signal.aborted)return;
        if(body.action==="create"){key=uid();form.reset();showForm(false);}
        dirty.delete(r.saved);
        filter="";find.value="";open.add(r.saved);focusId=r.saved;
        previous="";
        await refresh(true);
      }catch(e){trouble(e);}
      finally{writing=false;control.disabled=false;}
    }
    function showForm(on){
      form.hidden=!on;
      el("new").setAttribute("aria-expanded",String(on));
      if(on)form.elements.title.focus();
    }
    el("new").onclick=()=>showForm(form.hidden);
    el("cancel").onclick=()=>showForm(false);
    form.onsubmit=e=>{
      e.preventDefault();
      void write({action:"create",key,...Object.fromEntries(new FormData(form))},e.submitter);
    };
    function meter(){
      const total=Object.values(data.counts).reduce((a,b)=>a+b,0);
      if(!el("meters").childElementCount){
        states.forEach((s,i)=>{
          const b=button(el("meters"),"",()=>{filter=filter===s?"":s;draw();});
          b.dataset.tone=i;add(b,"b");add(b,"span",s);
        });
      }
      [...el("meters").children].forEach((b,i)=>{
        const n=data.counts[states[i]];
        b.firstChild.textContent=String(n);
        b.style.setProperty("--fraction",total?n/total*100+"%":"0%");
        b.setAttribute("aria-pressed",String(filter===states[i]));
      });
      return total;
    }
    function choose(id){
      if(!data.items.some(t=>t.id===id)){
        if(limit<500){limit=500;focusId=id;void refresh(true);return;}
        warn("Vorgang liegt außerhalb der letzten 500 Tickets.");return;
      }
      filter="";find.value="";open.add(id);focusId=id;draw();
    }
    async function details(box,id){
      if(box.dataset.loaded)return;
      box.dataset.loaded="1";box.textContent="Verlauf wird geladen …";
      try{
        const t=await api("?id="+id,null,signal);
        if(signal.aborted || !box.isConnected)return;
        box.replaceChildren();
        loaded.set(id,t.revision);
        if(t.body)add(box,"p",t.body);
        const info=add(box,"small",(t.source?"Automatisch · "+names[t.source]:"Manuell")+" · Erstellt "+stamp(t.created));
        if(t.related.length){
          info.append(t.source?" · Gleiche Quelle":" · Gleicher Bereich");
          for(const p of t.related){
            const b=button(info,number(p.id),()=>choose(p.id),"tk-related");
            b.title=stamp(p.created)+" · "+p.state;
          }
        }
        const events=add(box,"ol","","tk-events");
        for(const v of t.events){
          const li=add(events,"li");
          li.toggleAttribute("data-nova",v.actor==="NOVA");
          li.toggleAttribute("data-error",v.kind==="error");
          add(li,"time",stamp(v.at));add(li,"b",v.actor);add(li,"span",v.note);
        }
        const update=add(box,"form","","tk-form");
        for(const [name,title,values] of [["state","Status",states],["priority","Priorität",data.priorities],["owner","Bearbeiter",data.people]]){
          const select=add(add(update,"label",title),"select");select.name=name;options(select,values,t[name]);
        }
        const note=add(add(update,"label","Notiz oder Lösung","tk-wide"),"textarea");
        note.name="note";note.maxLength=1200;note.rows=2;
        const actions=add(update,"div","","tk-wide tk-actions");
        add(actions,"small","NOVA erhält Titel, Beschreibung und Messwerte. Notizen bleiben intern.");
        const running=["running","queued"].includes(t.job);
        const nova=button(actions,t.job==="running"?"NOVA analysiert …":t.job==="queued"?"NOVA wartet …":"NOVA-Analyse",
          ()=>write({action:"analyse",id,revision:t.revision},nova));
        nova.disabled=running;
        const submit=add(actions,"button","Speichern","tk-primary");
        update.oninput=()=>{dirty.add(id);nova.disabled=true;};
        update.onsubmit=e=>{
          e.preventDefault();
          void write({action:"update",id,revision:t.revision,...Object.fromEntries(new FormData(update))},submit);
        };
        const hint=add(box,"p","","tk-change");hint.hidden=true;
      }catch(e){
        delete box.dataset.loaded;
        box.textContent="Verlauf nicht erreichbar. Zum erneuten Laden aufklappen.";
        trouble(e);
      }
    }
    function draw(){
      if(!data)return;
      const total=meter(),q=find.value.trim().toLocaleLowerCase("de");
      const items=data.items.filter(t=>(!filter || t.state===filter) &&
        [number(t.id),t.title,t.area,t.owner,t.priority,t.state].join(" ").toLocaleLowerCase("de").includes(q));
      el("total").textContent=items.length+" von "+total+(filter?" · "+filter:"");
      el("more").hidden=data.items.length>=total || limit>=500;
      if(limit>=500 && total>500)el("total").textContent+=" · letzte 500 geladen";
      const keep=new Set();
      for(const t of items){
        const id=t.id;
        let line=rows.querySelector('[data-id="'+id+'"]');
        if(!line){
          line=add(rows,"details");line.dataset.id=id;
          add(line,"summary","","tk-row");
          const panel=add(line,"div","","tk-panel");
          line.ontoggle=()=>{
            if(line.open){open.add(id);void details(panel,id);}
            else open.delete(id);
          };
        }
        keep.add(line);line.hidden=false;
        const head=line.firstElementChild,box=line.lastElementChild;
        head.replaceChildren();
        add(head,"b",number(id));
        add(head,"span",t.priority).style.color=["var(--tk-red)","var(--tk-yellow)","var(--muted)"][data.priorities.indexOf(t.priority)];
        const label=add(head,"span");
        if(!t.title.startsWith(t.area+" · "))add(label,"small",t.area+" · ");
        label.append(t.title);
        add(head,"span",t.owner);add(head,"time",stamp(t.updated));
        add(head,"em",t.state).dataset.tone=states.indexOf(t.state);add(head,"i");
        if(loaded.has(id) && loaded.get(id)!==t.revision){
          if(dirty.has(id)){
            const hint=box.querySelector(".tk-change");
            if(hint){
              hint.hidden=false;hint.replaceChildren("Neuer Stand vorhanden. ");
              button(hint,"Verlauf aktualisieren und Entwurf behalten",async()=>{
                const old=box.querySelector("form"),values=new FormData(old);
                const modified=[...old.elements].filter(e=>e.name && (e.tagName==="TEXTAREA" ||
                  !e.selectedOptions[0].defaultSelected)).map(e=>e.name);
                delete box.dataset.loaded;await details(box,id);
                const next=box.querySelector("form");
                if(next)for(const name of modified)next.elements[name].value=values.get(name);
                warn();
              });
            }
          }else{delete box.dataset.loaded;loaded.delete(id);}
        }
        if(open.has(id)){line.open=true;void details(box,id);}
        if(!dirty.size)rows.append(line);
      }
      for(const line of [...rows.children])if(!keep.has(line)){
        if(dirty.has(Number(line.dataset.id)))line.hidden=true;else line.remove();
      }
      if(!items.length)add(rows,"div",total?"Keine passenden Tickets in der geladenen Auswahl.":"Keine Tickets vorhanden.","tk-empty");
      if(focusId){
        rows.querySelector('[data-id="'+focusId+'"]')?.scrollIntoView({block:"nearest"});
        focusId=0;
      }
    }
    function logs(){
      el("singles").replaceChildren();
      el("singlecount").textContent=data.singles.length?"· "+data.singles.length:"· bisher keine";
      for(const s of data.singles){
        const r=add(el("singles"),"div");add(r,"time",stamp(s.at));add(r,"span",names[s.source]);add(r,"span",s.detail);
      }
      el("sources").replaceChildren();
      for(const [key,name] of Object.entries(names)){
        const s=data.signals.find(s=>s.source===key),r=add(el("sources"),"div");
        add(r,"time",s?stamp(s.at):"—");add(r,"span",name);
        const age=s?data.now-s.at:Infinity;
        add(r,"span",!s?"Noch kein Messwert":age>(key==="market"?48:90)?"Letzte Messung älter · Status offen":
          s.bad?s.bad+" auffällig in Folge":s.stable?"Beobachtung seit "+stamp(s.stable):"Unauffällig");
      }
    }
    async function refresh(force=false){
      if(signal.aborted || (!force && (busy || writing || document.hidden)))return;
      const call=++serial;
      busy=true;
      try{
        const d=await api("?limit="+limit,null,signal);
        if(signal.aborted || call!==serial)return;
        if(!data){
          states=Object.keys(d.counts);
          options(form.elements.area,d.areas,"Marktdaten");
          options(form.elements.priority,d.priorities,"Mittel");
          options(form.elements.owner,d.people,"Frank");
          el("new").disabled=false;
        }
        data=d;
        if(force || error.textContent.startsWith("Ticketdienst"))warn();
        status(d);
        el("time").textContent="Stand "+stamp(d.now)+" Uhr";
        const signature=JSON.stringify([d.counts,d.items]);
        if(force || signature!==previous){draw();previous=signature;}
        logs();
      }catch(e){
        if(!signal.aborted){trouble(e);unavailable();el("time").textContent="Aktualisierung ausstehend";}
      }finally{if(serial===call)busy=false;}
    }
    find.oninput=draw;
    el("refresh").onclick=()=>refresh(true);
    el("more").onclick=()=>{limit=Math.min(500,limit+60);void refresh(true);};
    active=refresh;
    const ready=refresh(true);
    return {ready,dispose(){scope.abort();if(active===refresh)active=null;}};
  }
  window.MosaTickets={mount,sample};
})();
