(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const places = [
    {name:"Hongkong",region:"Asien",code:"HK",lon:114.17,lat:22.3,x:97,y:61,start:0,end:78},
    {name:"Frankfurt",region:"Europa",code:"DE",lon:8.68,lat:50.11,x:3,y:21,start:78,end:180},
    {name:"New York",region:"USA",code:"US",lon:-74.01,lat:40.71,x:3,y:74,start:156,end:234}
  ];
  // Independent model portfolio. EUR demo quotes can move outside the three
  // reference sessions. One step = 5 minutes from 02:30 through 22:00 CET.
  const stocks = [
    ["UBT","UBTECH","UBTECH Robotics",0,10.82,2400,4.35],
    ["BYD","BYD","BYD Company",0,11.38,1450,-1.47],
    ["RHM","Rheinmetall","Rheinmetall AG",1,738.60,32,1.96],
    ["PNE","PNE","PNE AG",1,4.52,3100,-.93],
    ["IONQ","IonQ","IonQ Inc.",2,41.26,525,3.54],
    ["NVDA","Nvidia","NVIDIA Corporation",2,161.33,180,.82]
  ].map(([symbol,label,name,region,base,count,trend])=>({symbol,label,name,region,base,count,trend}));
  const last=234, seek=$("seek");
  let step=Number(seek.value), active=0, span=0, timer, speed=1, cursor=null;
  const nf=[0,1,2].map(n=>new Intl.NumberFormat("de-DE",{minimumFractionDigits:n,maximumFractionDigits:n}));
  const fmt=(n,d=2)=>nf[d].format(n);
  const signed=n=>(n>0?"+":"")+fmt(n);
  const pad=x=>String(x).padStart(2,"0");
  const time=i=>pad(Math.floor((150+5*i)/60))+":"+pad((150+5*i)%60);
  const pct=(n,ref)=>(n/ref-1)*100;
  const color=n=>n<0?"down":"up";
  const activity=(i,k)=>Math.exp(-Math.abs(i-k)/9);
  function simulate(s,id){
    let seed=341+id*173;
    function noise(){seed=(1664525*seed+1013904223)>>>0;return seed/4294967296-.5}
    let walk=0;
    const start=places[s.region].start;
    s.series=Array.from({length:last+1},(_,i)=>{
      const surge=activity(i,start)+.38*activity(i,78)+.52*activity(i,156);
      walk=walk*.94+noise()*(.34+surge*.4);
      const phase=.45*i/last+.55*Math.max(0,1-Math.exp(-(i-start)/14));
      const move=s.trend*phase+walk+.51*Math.sin(i/15+id)+.26*Math.sin(i/5.5+id)+.58*activity(i,162);
      const value=i?Math.round(s.base*(1+move/100)*100)/100:s.base;
      const qty=Math.round((.8+noise())*(54000+surge*204000)/s.base);
      const buy=Math.round(qty*Math.max(.09,Math.min(.91,.5+Math.sin(i/6+id)*.17+noise()*.3+move*.018)));
      return {value,qty,buy};
    });
    s.prices=s.series.map(p=>p.value);
  }
  stocks.forEach(simulate);
  const holdings=(i,region)=>stocks.reduce((v,s)=>v+(region===undefined||region===s.region?s.count*s.prices[i]:0),0);
  const totals=stocks[0].prices.map((_,i)=>Math.round(holdings(i)*100)/100);
  const globe=mountStudyGlobe(places,selectRegion);
  const rows=stocks.map((s,i)=>{
    const row=document.createElement("button");
    row.innerHTML='<span><strong>'+s.label+'</strong><small>'+s.symbol+' · '+places[s.region].code+'</small></span><span class="spark"><canvas aria-hidden="true"></canvas></span><span class="numbers"><b></b><em></em></span>';
    row.onclick=()=>{
      select(i);
      if(innerWidth<=980)document.querySelector(".detail").scrollIntoView({block:"nearest"});
    };
    $("stocks").append(row);
    return row;
  });
  const rings=places.map((p,i)=>{
    const b=document.createElement("button");b.onclick=()=>selectRegion(i);
    b.title=p.name+" und ersten Titel der Region anzeigen";
    $("rings").append(b);
    return b;
  });
  function select(index){
    active=index;cursor=null;globe.focus(stocks[index].region);
    render();
  }
  function selectRegion(id){
    select(stocks[active].region===id?active:stocks.findIndex(s=>s.region===id));
  }
  // An open 288-degree scale leaves the right-hand side for the readout.
  function ring(value,accent,detail=false){
    const c=detail?43:38,r=detail?33:29,h=c*2;
    const track=2*Math.PI*r*.8;
    const marks=Array.from({length:41},(_,i)=>
      '<path transform="rotate('+(36+i*7.2)+' '+c+' '+c+')" d="M'+(c+r+4)+' '+c+'h'+(i%5?2:4)+'" stroke="'+(i%5?'#37606b':'#7595a2')+'"/>').join("");
    const circle=(n,col)=>'<circle cx="'+c+'" cy="'+c+'" r="'+r+'" fill="none" stroke="'+col+'" stroke-width="4" transform="rotate(36 '+c+' '+c+')" stroke-dasharray="'+(track*n/100)+' 300"/>';
    return '<svg viewBox="0 0 108 '+h+'" aria-hidden="true">'+marks+circle(100,"#22424d")+circle(value,accent)+
      '<path d="M'+(c-4)+' '+(c+11)+'H105" stroke="#48737e" stroke-width=".8"/>'+
      '<text font-size="'+(detail?19:17)+'" font-weight="600" fill="'+accent+'" x="'+(c-7)+'" y="'+(c+5)+'">'+fmt(value,detail?0:1)+'<tspan font-size="12"> %</tspan></text></svg>';
  }
  function draw(canvas,values,kind,volumes=null,start=0){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    const ratio=Math.min(2,window.devicePixelRatio||1);
    const cw=Math.round(w*ratio),ch=Math.round(h*ratio);
    if(canvas.width!==cw||canvas.height!==ch){canvas.width=cw;canvas.height=ch}
    const g=canvas.getContext("2d");
    g.setTransform(ratio,0,0,ratio,0,0);g.clearRect(0,0,w,h);
    const full=kind==="line",mini=kind==="spark";
    const low=Math.min(...values),high=Math.max(...values);
    const label=Math.max(11,Math.min(16,w*.022));
    const bottom=h-(full?label*1.7:4);
    const lastX=w-(full?label*4.55:5);
    const x=i=>3+(i/Math.max(1,values.length-1))*(lastX-3);
    const y=n=>high===low?bottom/2:5+(high-n)/(high-low)*(bottom*(full?.7:.94)-8);
    const ink=mini?(values.at(-1)<values[0]?"#ff9379":"#59e1cc"):"#59e3ee";
    const barWidth=(lastX-2)/values.length;
    if(!mini){
      g.font=label+"px Consolas, monospace";g.fillStyle="#91b4c1";
      for(let j=0;j<=4;j++){
        const top=5+(bottom-5)*j/4;
        g.fillStyle="#37677866";g.fillRect(0,top,lastX,1);
        g.fillRect(j*lastX/4,4,1,bottom-4);
      }
      if(full){
        g.textAlign="right";g.fillStyle="#9abcd0";
        for(const v of high===low?[low]:[high,(high+low)/2,low]){
          g.fillText(fmt(v),w,Math.max(label,y(v)+label*.33));
        }
        const ticks=Math.min(w<440?3:5,values.length-1);
        for(let i=0;i<=ticks;i++){
          const k=Math.round(i/Math.max(ticks,1)*(values.length-1));
          g.textAlign=i===0?"left":i===ticks?"right":"center";
          g.fillText(time(start+k),x(k),h-2);
        }
        const max=Math.max(...volumes.map(v=>v.qty));
        volumes.forEach(({qty,buy},i)=>{
          const height=qty/max*bottom*.24;
          const width=Math.max(1,Math.min(barWidth*.7,15));
          g.fillStyle=buy>qty/2?"#47bec4a8":"#ee906fa8";
          g.fillRect(x(i)-width/2,bottom-height,width,height);
        });
      }
    }
    const p=new Path2D();
    values.forEach((v,i)=>p.lineTo(x(i),y(v)));
    const end=values.length-1;
    if(!mini){
      const shape=new Path2D(p);shape.lineTo(x(end),bottom);shape.lineTo(3,bottom);shape.closePath();
      const f=g.createLinearGradient(0,0,0,bottom);
      f.addColorStop(0,"#43ddf142");f.addColorStop(1,"#1ebed600");
      g.fillStyle=f;g.fill(shape);
    }
    g.strokeStyle=ink;g.lineJoin="round";g.lineWidth=mini?1.35:1.85;
    g.stroke(p);
    if(!mini||!end){
      g.fillStyle=ink;g.shadowColor=ink;g.shadowBlur=9;
      g.beginPath();g.arc(x(end),y(values[end]),mini?2:3.3,0,Math.PI*2);g.fill();g.shadowBlur=0;
    }
    if(full){
      $("cursor").hidden=cursor===null;
      if(cursor!==null){
        const index=Math.max(0,Math.min(end,Math.round((cursor-3)/(lastX-3)*end)));
        const tip=$("cursor");
        tip.textContent=time(start+index)+" · "+fmt(values[index])+" € · "+fmt(volumes[index].qty,0)+" Stk.";
        tip.style.left=Math.max(0,Math.min(w-tip.offsetWidth,x(index)-tip.offsetWidth/2))+"px";
        g.fillStyle="#ffc065";g.fillRect(x(index),0,1,bottom);
        g.beginPath();g.arc(x(index),y(values[index]),4,0,Math.PI*2);g.fill();
      }
    }
  }
  function trace(){
    const s=stocks[active],start=span?Math.max(0,step-span):0;
    draw($("line"),s.prices.slice(start,step+1),"line",s.series.slice(start,step+1),start);
  }
  function charts(){
    draw($("balance"),totals.slice(0,step+1),"balance");
    rows.forEach((b,id)=>draw(b.querySelector("canvas"),stocks[id].prices.slice(0,step+1),"spark"));
    trace();
  }
  function delta(id,a,b){
    $(id).className=color(a-b);
    $(id).innerHTML="<span>"+signed(Math.round((a-b)*100)/100)+" €</span><span>"+signed(pct(a,b))+" %</span>";
  }
  function money(n){return fmt(n).replace(",",'<span>,')+"</span>"}
  function render(){
    const total=totals[step], soFar=totals.slice(0,step+1);
    $("clock").value=time(step);
    seek.value=step;seek.style.setProperty("--progress",step/last*100+"%");
    seek.setAttribute("aria-valuetext",time(step)+" Uhr MEZ");
    $("total").innerHTML=money(total);delta("delta",total,totals[0]);
    $("low").textContent=fmt(Math.min(...soFar));$("high").textContent=fmt(Math.max(...soFar));
    const s=stocks[active],price=s.prices[step];
    globe.status(places.map((p,i)=>step<p.start?"ab "+time(p.start):step>=p.end?"Schluss":i===0&&step>=30&&step<42?"Pause":"offen"));
    rings.forEach((b,i)=>{
      const fraction=holdings(step,i)/total*100;
      b.setAttribute("aria-pressed",i===s.region);
      b.setAttribute("aria-label",places[i].region+" "+fmt(fraction,1)+" Prozent");
      b.innerHTML=ring(fraction,i===s.region?"var(--gold)":"var(--cyan)")+"<span>"+places[i].region+"</span>";
    });
    rows.forEach((row,i)=>{
      const st=stocks[i],v=st.prices[step],change=row.querySelector("em");
      row.querySelector("b").textContent=fmt(v);
      row.setAttribute("aria-pressed",i===active);
      change.className=color(v-st.base);change.textContent=signed(pct(v,st.base))+" %";
    });
    $("ticker").innerHTML=s.symbol+"<span>"+places[s.region].name+"</span>";
    $("name").textContent=s.name;$("price").innerHTML=money(price)+' <span>€</span>';
    delta("change",price,s.base);
    const impact=Math.round((price-s.base)*s.count*100)/100;
    $("impact").textContent=signed(impact)+" €";$("impact").style.color=impact<0?"var(--loss)":"var(--gain)";
    const period=s.series.slice(Math.max(0,step-2),step+1);
    const sum=fn=>period.reduce((v,s)=>v+fn(s),0);
    const buy=Math.round(100*sum(p=>p.buy)/sum(p=>p.qty));
    $("gauge").innerHTML=ring(buy,buy>=50?"var(--gain)":"var(--loss)",true);
    $("gauge").setAttribute("aria-label","Kaufanteil "+buy+" Prozent");
    $("buy").textContent=fmt(sum(p=>p.buy),0)+" Stk.";
    $("sell").textContent=fmt(sum(p=>p.qty-p.buy),0)+" Stk.";
    $("volume").textContent=fmt(sum(p=>p.qty*p.value))+" €";
    charts();
  }
  function play(run){
    clearInterval(timer);timer=null;
    const title=run?"Wiedergabe pausieren":"Handelstag abspielen";
    $("play").setAttribute("aria-label",title);$("play").title=title;
    $("play").querySelector("path").setAttribute("d",run?"M5 4h5v16H5ZM14 4h5v16h-5Z":"M6 3 21 12 6 21Z");
    if(!run)return;
    cursor=null;
    if(step===last){step=0;render()}
    timer=setInterval(()=>{
      step=Math.min(last,step+speed);render();
      if(step===last)play(false);
    },350);
  }
  function jump(i){play(false);step=i;cursor=null;render()}
  $("play").onclick=()=>play(!timer);
  $("speed").onclick=()=>{speed=speed===4?1:speed*2;$("speed").textContent=speed+"×";if(timer)play(true)};
  seek.oninput=()=>jump(Number(seek.value));
  places.forEach((p,i)=>{
    const b=document.createElement("button");
    b.innerHTML="<b>"+time(p.start)+"</b>"+p.name;
    b.style.left=p.start/last*100+"%";
    b.title="Zum Handelsstart in "+p.name;
    b.onclick=()=>{jump(p.start);selectRegion(i)};
    $("sessions").append(b);
  });
  for(const n of [0,42,78,114,156,198,234]){
    const mark=document.createElement("span");mark.style.left=n/last*100+"%";
    mark.textContent=time(n);$("marks").append(mark);
  }
  for(const b of $("modes").children)b.onclick=()=>{
    span=Number(b.dataset.range);
    for(const option of $("modes").children)option.setAttribute("aria-pressed",option===b);
    cursor=null;trace();
  };
  $("line").onpointermove=$("line").onpointerdown=e=>{cursor=e.offsetX;trace()};
  $("line").onpointerleave=()=>{cursor=null;trace()};
  $("theme").onclick=()=>{
    $("theme").setAttribute("aria-pressed",document.body.classList.toggle("ice"));globe.paint();
  };
  function motion(enable){
    document.body.classList.toggle("still",!enable);
    $("motion").setAttribute("aria-pressed",enable);
  }
  const pref=matchMedia("(prefers-reduced-motion: reduce)");
  motion(!pref.matches);
  pref.onchange=()=>motion(!pref.matches);
  $("motion").onclick=()=>motion(document.body.classList.contains("still"));
  const expand=$("expand");
  if(!document.fullscreenEnabled)expand.remove();
  expand.onclick=async()=>{
    try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}
    catch{expand.title="Vollbild vom Browser gesperrt"}
  };
  document.onfullscreenchange=()=>expand.setAttribute("aria-pressed",!!document.fullscreenElement);
  document.onvisibilitychange=()=>{
    document.body.classList.toggle("sleep",document.hidden);
    if(document.hidden)play(false);
  };
  window.addEventListener("pagehide",()=>play(false));
  const observer=new ResizeObserver(charts);
  observer.observe($("line"));observer.observe($("balance"));
  render();
  window.addEventListener("load",async()=>{
    await document.fonts.ready;
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      $("load").textContent=fmt(performance.now(),0)+" ms";
    }));
  },{once:true});
})();
