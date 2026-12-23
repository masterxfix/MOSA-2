// Orthographic projection. Paint the globe only on geometry or selection changes.
// Small light pulses travel on a separate layer without redrawing the continents.
function mountStudyGlobe(places, choose) {
  "use strict";
  const canvas = document.querySelector("#globe"), ctx = canvas.getContext("2d");
  const ports = document.querySelector("#ports"), coords = document.querySelector("#coords");
  const deg = Math.PI/180, tau = Math.PI*2;
  const cx=450, cy=325, R=245;
  let lon=20, lat=34, drag, selected=-1, request;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const buttons = places.map((city,i) => {
    const b = document.createElement("button");
    b.className = "port" + (city.x>50 ? " east":"");
    b.style.left = city.x+"%";
    b.style.top = city.y+"%";
    b.innerHTML = "<strong>"+city.name+"</strong><b></b>";
    b.title = city.name+" fokussieren";
    b.onclick = () => choose(i);
    ports.append(b);
    return b;
  });
  const point = (lng,phi) => {
    const a=lng*deg,b=phi*deg;
    return [Math.sin(a)*Math.cos(b), Math.sin(b), Math.cos(a)*Math.cos(b)];
  };
  // Precompute the equal-angle grid's intersections with the coastlines.
  const shores=[], dots=[];
  for(const ring of studyLand) {
    const shore=[];
    let min=90,max=-90;
    for(let i=0;i<ring.length;i+=2){
      const y=ring[i+1]/10;
      min=Math.min(min,y);max=Math.max(max,y);
      shore.push(point(ring[i]/10,y));
    }
    shores.push(shore);
    for(let k=Math.ceil(min/.86);k*.86<=max;k++){
      const y=k*.86, intersections=[];
      for(let j=2;j<ring.length;j+=2){
        const y0=ring[j-1]/10,y1=ring[j+1]/10;
        if((y0>y)!==(y1>y)) intersections.push((ring[j-2]+(y-y0)/(y1-y0)*(ring[j]-ring[j-2]))/10);
      }
      intersections.sort((a,b)=>a-b);
      const step=.86/Math.cos(y*deg);
      for(let j=0;j<intersections.length;j+=2)
        for(let x=Math.ceil(intersections[j]/step)*step;x<intersections[j+1];x+=step)
          dots.push([...point(x,y),Math.abs(Math.sin(x*731+y*64))]);
    }
  }
  const lines=[];
  for(let l=-180;l<180;l+=15)lines.push(Array.from({length:91},(_,i)=>point(l,i*2-90)));
  for(let a=-75;a<=75;a+=15)lines.push(Array.from({length:181},(_,i)=>point(i*2-180,a)));
  const stops=places.map(p=>point(p.lon,p.lat));
  const cities=[[2,49],[12,42],[31,30],[55,25],[72,19],[103,1],[121,31],[139,36],[37,56],[28,-26],[-46,-24],[-3,40],[18,59],[-.1,51],[77,29],[100,14],[4,52],[29,41],[116,40],[127,37],[11,60],[-74,40],[-99,19]].map(p=>point(...p));
  const paths=[];
  function route(a,b,main){
    const arc=[];
    const angle=Math.acos(Math.max(-1,Math.min(1,a.reduce((s,n,i)=>s+n*b[i],0))));
    for(let k=0;k<=60;k++){
      const t=k/60,s=(1+(main ? .21 : .095)*Math.sin(Math.PI*t))/Math.sin(angle);
      arc.push(a.map((n,i)=>s*(Math.sin((1-t)*angle)*n+Math.sin(t*angle)*b[i])));
    }
    paths.push({arc,main});
  }
  cities.forEach((v,i)=>route(stops[i===10||i>=21?2:[4,5,6,7,14,15,18,19].includes(i)?0:1],v,false));
  route(stops[1],stops[0],true);route(stops[2],stops[1],true);
  const pulses = paths.filter(p=>p.main).map(()=>{
    const el=document.createElement("i");el.className="pulse";ports.append(el);return el;
  });
  function stroke(col,w=1){
    ctx.strokeStyle=col;ctx.lineWidth=w;ctx.stroke();
  }
  function arc(r,a=0,b=360,x=cx,y=cy){
    ctx.beginPath();ctx.arc(x,y,r,a*deg,b*deg);
  }
  function fill(color){ctx.fillStyle=color;ctx.fill()}
  function line(a,b){ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b)}
  function paint(){
    const scale=canvas.width/900;
    ctx.setTransform(scale,0,0,scale,0,0);ctx.clearRect(0,0,900,650);
    const gold = document.body.classList.contains("ice")?"116,235,255":"255,181,74";
    const tint=alpha=>"rgba("+gold+","+alpha+")";
    const si=Math.sin(lon*deg),co=Math.cos(lon*deg),sa=Math.sin(lat*deg),ca=Math.cos(lat*deg);
    function project([x,y,z]){
      const f=si*x+co*z;
      return [cx+R*(co*x-si*z),cy-R*(ca*y-sa*f),sa*y+ca*f];
    }
    function path(nodes){
      ctx.beginPath();
      let previous=false;
      for(const node of nodes){
        const [x,y,z]=project(node);
        if(z>0)previous?ctx.lineTo(x,y):ctx.moveTo(x,y);
        previous=z>0;
      }
    }
    const normalized=((lon+540)%360+360)%360-180;
    coords.textContent=Math.abs(lat).toFixed(1)+"° "+(lat<0?"S":"N")+"  "+Math.abs(normalized).toFixed(1)+"° "+(normalized<0?"W":"O");
    const glow=ctx.createRadialGradient(cx,cy,R*.35,cx,cy,R*1.35);
    glow.addColorStop(0,"#0a1c24");glow.addColorStop(.68,"#17404c");
    glow.addColorStop(.69,"#23536199");glow.addColorStop(1,"#16495500");
    arc(335);fill(glow);
    // Graduated orientation scale and sparse sight marks.
    for(let k=0;k<360;k++){
      const c=Math.cos(k*deg),s=Math.sin(k*deg);
      const r=k%15===0?281:k%5===0?275:270;
      line([cx+c*266,cy+s*266],[cx+c*r,cy+s*r]);
      stroke(k%15===0?"#9adbe6":k%5===0?"#498798":"#346273",k%15===0?1.8:1);
      if(k%30===0){
        ctx.fillStyle="#82aebc";ctx.font="12px monospace";ctx.textAlign="center";
        ctx.fillText(String((k+90)%360).padStart(3,"0")+"°",cx+c*298,cy+s*298+4);
      }
    }
    arc(261);stroke("#386471");
    for(let a=0;a<360;a+=90){
      arc(282,a+7,a+23);stroke("#4fc7d6aa",3);
      arc(282,a+25,a+28);stroke("#4fc7d6aa",3);
      arc(282,a+32,a+84);stroke("#346271");
      arc(254,a+36,a+52);stroke(tint(.8),2);
    }
    for(const x of [36,864])for(let i=-6;i<=6;i++){
      const y=cy+i*13,d=x===36?1:-1;
      line([x,y],[x+(i%3===0?15:6)*d,y]);stroke(i===0?"#74e3f2":"#427181");
    }
    const ocean=ctx.createRadialGradient(cx-55,cy-65,0,cx,cy,R);
    ocean.addColorStop(0,"#123440");ocean.addColorStop(.82,"#091e2a");ocean.addColorStop(.96,"#112f39");ocean.addColorStop(1,"#214957");
    arc(R);fill(ocean);stroke("#6ab6c6",1.3);
    for(const grid of lines){path(grid);stroke("#34657899",.9)}
    // A soft second pass creates the illuminated relief behind the dot matrix.
    ctx.save();arc(R);ctx.clip();
    for(const shore of shores){path(shore);stroke(tint(.52),1)}
    for(const v of dots){
      const [x,y,z]=project(v);
      if(z<=0)continue;
      ctx.fillStyle=tint(.26+v[3]*.54+z*.18);
      const size=1.15+v[3]*.8+z*.58;
      ctx.fillRect(x-size/2,y-size/2,size,size);
    }
    ctx.restore();
    for(const p of paths){
      path(p.arc);stroke(p.main?"#71f5ff":tint(.52),p.main?2:1.1);
    }
    for(const v of cities){
      const [x,y,z]=project(v);if(z<=0)continue;
      arc(2.4,0,360,x,y);fill("#fff6d5");
      arc(5,0,360,x,y);stroke(tint(.85));
    }
    paths.filter(p=>p.main).forEach(({arc},idx)=>{
      const coords=arc.map(project);
      const el=pulses[idx];
      el.hidden=coords.some(p=>p[2]<0);
      if(!el.hidden)el.style.offsetPath='path("M'+coords.map(([x,y])=>(x*scaleCSS).toFixed(1)+' '+(y*scaleCSS).toFixed(1)).join(" L")+'")';
    });
    places.forEach(({x,y},i)=>{
      const [px,py,z]=project(stops[i]);
      const on=selected===i;
      if(z<0)return;
      const ex=x*9,ey=y*6.5,side=x>50?-1:1;
      const col=on?"#ffce83":"#83ecf6";
      ctx.beginPath();ctx.moveTo(px,py);
      // Route the Frankfurt leader above New York on the initial Atlantic view.
      const bend = i===1 ? Math.max(ex+160,px-78) : ex+side*160;
      ctx.lineTo(bend,ey);ctx.lineTo(ex,ey);stroke(col,1.3);
      arc(15,0,360,px,py);fill("#09212ccc");stroke(col,1.25);
      arc(9,0,360,px,py);stroke(col,1);
      ctx.shadowColor=col;ctx.shadowBlur=12;
      arc(4.7,0,360,px,py);fill(col);ctx.shadowBlur=0;
    });
  }
  let scaleCSS=1;
  function size(){
    scaleCSS=canvas.clientWidth/900;
    const s=Math.min(2,Math.max(1,scaleCSS*devicePixelRatio));
    canvas.width=Math.round(900*s);canvas.height=Math.round(650*s);
    paint();
  }
  new ResizeObserver(size).observe(canvas);
  function stop(){cancelAnimationFrame(request)}
  function turn(x,y){
    lon=(x+540)%360-180;lat=Math.max(-75,Math.min(75,y));paint();
  }
  function focus(index){
    stop();selected=index;
    buttons.forEach((b,i)=>b.setAttribute("aria-pressed",i===index));
    const a=lon,b=lat;
    const dest=places[index]??{lon:20,lat:34};
    const delta=((dest.lon-a+540)%360)-180;
    const start=performance.now();
    function animate(now){
      const t=reduced.matches||document.body.classList.contains("still")?1:Math.min(1,Math.max(0,(now-start)/650));
      const f=t*t*(3-2*t);
      turn(a+delta*f,b+(dest.lat-b)*f);
      if(t<1)request=requestAnimationFrame(animate);
    }
    animate(start);
  }
  function clear(){
    stop();selected=-1;buttons.forEach(b=>b.setAttribute("aria-pressed","false"));
  }
  canvas.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return;
    clear();canvas.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY,a:lon,b:lat};
  };
  canvas.onpointermove=e=>{
    if(!drag||!e.isPrimary)return;
    const unit=220/canvas.clientWidth;
    turn(drag.a-(e.clientX-drag.x)*unit,drag.b+(e.clientY-drag.y)*unit);
  };
  canvas.onlostpointercapture=()=>{drag=null};
  canvas.onkeydown=e=>{
    const d={ArrowLeft:[-10,0],ArrowRight:[10,0],ArrowUp:[0,10],ArrowDown:[0,-10]}[e.key];
    if(e.key==="Home"){e.preventDefault();focus(-1)}
    if(d){e.preventDefault();clear();turn(lon+d[0],lat+d[1])}
  };
  document.querySelector("#reset").onclick=()=>focus(-1);
  return {focus, paint, status(states){
    buttons.forEach((b,i)=>{
      b.dataset.closed=states[i]!=="offen";
      b.lastChild.textContent=states[i];
    });
  }};
}
