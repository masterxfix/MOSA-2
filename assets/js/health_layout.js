(function(){
  "use strict";
  const key="m2-health-layout-v1";

  // A row is one full-width module or two neighbors. Only known identifiers are accepted.
  function restore(value,defaults){
    if(!Array.isArray(value))return defaults;
    const valid=new Set(defaults.flat()),used=new Set();
    const rows=[];
    for(const row of value){
      if(!Array.isArray(row)||!row.length||row.length>2)return defaults;
      for(const id of row){
        if(!valid.has(id)||used.has(id))return defaults;
        used.add(id);
      }
      rows.push(row);
    }
    if(!used.size)return defaults;
    for(const row of defaults){
      const extra=row.filter(id=>!used.has(id));
      if(extra.length)rows.push(extra);
    }
    return rows;
  }
  function move(rows,from,to){
    const order=rows.flat();
    if(from===to||!order[from]||!order[to])return rows;
    order.splice(to,0,order.splice(from,1)[0]);
    // Preserve existing pairs while they stay neighbors, including left/right swaps.
    const next=[];
    for(let i=0;i<order.length;i++){
      const id=order[i],other=order[i+1];
      if(rows.some(r=>r.includes(id)&&r.includes(other)))next.push([id,order[++i]]);
      else next.push([id]);
    }
    return next;
  }
  function toggle(rows,id){
    const i=rows.findIndex(row=>row.includes(id));
    if(i<0)return rows;
    const row=rows[i],next=rows[i+1];
    if(row.length===2)return [...rows.slice(0,i),[row[0]],[row[1]],...rows.slice(i+1)];
    if(next?.length!==1)return rows;
    return [...rows.slice(0,i),[id,next[0]],...rows.slice(i+2)];
  }

  function mount(main,options){
    const get=s=>main.querySelector(s),stage=get("[data-stage]");
    const button=get("[data-arrange]"),editor=get("#hm-layout");
    if(!stage||!button||!editor)return;
    const list=get("[data-module-list]"),message=get("[data-layout-status]"),announce=get("[data-layout-announce]");
    const modules=new Map(Array.from(stage.children,el=>[el.dataset.module,el]));
    const names=id=>modules.get(id).dataset.label;
    const defaults=[];
    for(const id of modules.keys()){
      if(id==="venues"&&defaults.at(-1)?.[0]==="collector")defaults.at(-1).push(id);
      else defaults.push([id]);
    }
    function read(){
      try{return restore(JSON.parse(localStorage.getItem(key)),defaults);}
      catch{return defaults;}
    }
    let saved=read(),draft=null,drag=null;
    function place(rows){
      const focus=stage.contains(document.activeElement)?document.activeElement:null;
      const bands=rows.map(row=>{
        const band=document.createElement("div");
        band.className=row.length===2?"hm-band hm-split":"hm-band";
        band.append(...row.map(id=>modules.get(id)));
        return band;
      });
      stage.replaceChildren(...bands);
      focus?.focus({preventScroll:true});
    }
    function render(id,action){
      const order=draft.flat();
      list.replaceChildren(...order.map((name,i)=>{
        const idx=draft.findIndex(r=>r.includes(name)),row=draft[idx],joined=row.length===2;
        const li=document.createElement("li");
        li.dataset.item=name;
        const side=joined?(row[0]===name?"left":"right"):"";
        li.dataset.side=side;
        const label=names(name);
        const title=joined?"Zeile trennen":draft[idx+1]?.length===1?
          "Neben "+names(draft[idx+1][0])+" stellen":"Zwei einzelne Module untereinander anordnen";
        li.innerHTML='<span class="hm-grip"><i aria-hidden="true"></i><span></span></span>'+
          '<button type="button" data-edit="pair"><i class="hm-columns" aria-hidden="true"></i></button>'+
          '<button type="button" data-edit="up">↑</button><button type="button" data-edit="down">↓</button>';
        li.querySelector(".hm-grip span").textContent=label;
        for(const [which,text,disabled] of [["pair",title,!joined&&draft[idx+1]?.length!==1],
          ["up","Nach oben",i===0],["down","Nach unten",i===order.length-1]]){
          const b=li.querySelector("[data-edit="+which+"]");
          b.title=text;
          b.setAttribute("aria-label",label+" · "+text);
          b.disabled=disabled;
          if(which==="pair")b.setAttribute("aria-pressed",String(joined));
        }
        return li;
      }));
      if(id){
        const li=list.children[order.indexOf(id)];
        const focus=li.querySelector("[data-edit="+action+"]:enabled")||li.querySelector("button:enabled");
        focus?.focus({preventScroll:true});
        announce.textContent=names(id)+" · Position "+(order.indexOf(id)+1)+" von "+order.length+
          (li.dataset.side==="left"?" · links":li.dataset.side==="right"?" · rechts":" · eigene Zeile");
      }
    }
    function change(next,id,action){
      if(!draft||drag)return;
      draft=next;
      place(draft);
      render(id,action);
    }
    function stopDrag(){
      if(!drag)return;
      const {pointer}=drag;
      drag=null;
      list.querySelectorAll("[data-mark]").forEach(li=>li.removeAttribute("data-mark"));
      if(list.hasPointerCapture(pointer))list.releasePointerCapture(pointer);
    }
    function close(save){
      stopDrag();
      if(save){
        saved=draft;
        try{
          if(JSON.stringify(saved)===JSON.stringify(defaults))localStorage.removeItem(key);
          else localStorage.setItem(key,JSON.stringify(saved));
          message.hidden=true;
        }catch{
          message.textContent="Anordnung nur für diesen Aufruf · Browserspeicher nicht verfügbar";
          message.hidden=false;
        }
      }else place(saved);
      draft=null;
      editor.hidden=true;
      button.setAttribute("aria-expanded","false");
      button.focus({preventScroll:true});
    }
    button.addEventListener("click",()=>{
      if(draft){close(false);return;}
      draft=saved;
      editor.hidden=false;
      button.setAttribute("aria-expanded","true");
      render();
      list.querySelector("button:enabled")?.focus({preventScroll:true});
    },options);
    editor.addEventListener("click",e=>{
      const b=e.target.closest("button");
      if(!b||!draft||drag)return;
      const a=b.dataset.layoutAction;
      if(a==="default"){change(defaults);announce.textContent="Standard als Vorschau";return;}
      if(a){close(a==="save");return;}
      const item=b.closest("li").dataset.item,i=draft.flat().indexOf(item);
      const what=b.dataset.edit;
      change(what==="pair"?toggle(draft,item):move(draft,i,i+(what==="up"?-1:1)),item,what);
    },options);
    document.addEventListener("keydown",e=>{
      if(!draft)return;
      if(e.key==="Escape"){e.preventDefault();if(drag)stopDrag();else close(false);return;}
      const li=e.target.closest?.("[data-item]");
      if(!li||!list.contains(li)||!["ArrowUp","ArrowDown"].includes(e.key))return;
      e.preventDefault();
      const id=li.dataset.item,i=draft.flat().indexOf(id),down=e.key==="ArrowDown";
      change(move(draft,i,i+(down?1:-1)),id,down?"down":"up");
    },options);
    list.addEventListener("pointerdown",e=>{
      const grip=e.target.closest(".hm-grip");
      if(!grip||e.button!==0||!e.isPrimary||drag)return;
      const li=grip.closest("li"),from=draft.flat().indexOf(li.dataset.item);
      list.setPointerCapture(e.pointerId);
      drag={pointer:e.pointerId,from,to:from,id:li.dataset.item};
      li.dataset.mark="picked";
    },options);
    function target(e){
      if(!drag||drag.pointer!==e.pointerId)return;
      const bounds=list.getBoundingClientRect();
      list.children[drag.to].removeAttribute("data-mark");
      let to=drag.from;
      if(e.clientX>=bounds.left-12&&e.clientX<=bounds.right+12&&e.clientY>=bounds.top-18&&e.clientY<=bounds.bottom+18){
        to=Array.from(list.children).findIndex(li=>li.getBoundingClientRect().bottom>=e.clientY);
        if(to<0)to=list.children.length-1;
      }
      drag.to=to;
      list.children[drag.from].dataset.mark="picked";
      if(to!==drag.from)list.children[to].dataset.mark=to<drag.from?"before":"after";
    }
    list.addEventListener("pointermove",target,options);
    list.addEventListener("pointerup",e=>{
      if(!drag||e.pointerId!==drag.pointer)return;
      target(e);
      const {from,to,id}=drag;
      stopDrag();
      if(to!==from)change(move(draft,from,to),id,to>from?"down":"up");
    },options);
    for(const type of ["pointercancel","lostpointercapture"])list.addEventListener(type,stopDrag,options);
    options.signal.addEventListener("abort",stopDrag,{once:true});
    window.addEventListener("storage",e=>{
      if(e.key!==key&&e.key!==null)return;
      saved=read();
      if(!draft)place(saved);
    },options);
    place(saved);
    button.hidden=false;
  }
  if(typeof module!=="undefined")module.exports={restore,move,toggle};
  else window.MosaHealthLayout={mount};
}());
