/* Shared indicator definitions and pure calculations. No DOM or network access. */
(() => {
  "use strict";
  const day = 86400000;
  const ny = new Intl.DateTimeFormat("sv-SE", {timeZone:"America/New_York"});
  const nyClock = new Intl.DateTimeFormat("en-GB", {timeZone:"America/New_York",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  const date = key => key.slice(8,10)+"."+key.slice(5,7)+"."+key.slice(2,4);
  const localStamp = new Intl.DateTimeFormat("de-DE", {timeZone:"Europe/Berlin",day:"2-digit",month:"2-digit",year:"2-digit",hour:"2-digit",minute:"2-digit"});
  const iso = ms => new Date(ms).toISOString().slice(0,10);
  const decimal = (n, digits=2, signed=false) => Number.isFinite(n)
    ? n.toLocaleString("de-DE",{minimumFractionDigits:digits,maximumFractionDigits:digits,
        signDisplay:signed?"exceptZero":"auto"}).replace("-","−") : "—";

  // US regular options sessions, in New York time. Exceptional closures extend this set.
  const closures = new Set(["2025-01-09","2018-12-05","2012-10-29","2012-10-30"]);
  const holidays = new Map();
  function calendar(year) {
    if (holidays.has(year)) return holidays.get(year);
    const closed = new Set();
    function fixed(month, d) {
      const ms=Date.UTC(year,month-1,d), weekday=new Date(ms).getUTCDay();
      if (month===1 && weekday===6) return; // No Friday in lieu of Saturday New Year's Day.
      closed.add(iso(ms+(weekday===0?1:weekday===6?-1:0)*day));
    }
    function nth(month, weekday, n) {
      const start = Date.UTC(year,month-1,1);
      closed.add(iso(start+((weekday-new Date(start).getUTCDay()+7)%7+(n-1)*7)*day));
    }
    fixed(1,1); nth(1,1,3); nth(2,1,3);
    const mayEnd=Date.UTC(year,4,31);
    closed.add(iso(mayEnd-(new Date(mayEnd).getUTCDay()+6)%7*day));
    if(year>=2022) fixed(6,19);
    fixed(7,4); nth(9,1,1); nth(11,4,4); fixed(12,25);
    // Gregorian computus. The regular market closes on Good Friday.
    const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4;
    const f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30;
    const l=(32+2*e+2*Math.floor(c/4)-h-c%4)%7, m=Math.floor((a+11*h+22*l)/451);
    const easter=h+l-7*m+114;
    closed.add(iso(Date.UTC(year,Math.floor(easter/31)-1,easter%31-1)));
    holidays.set(year,closed);
    return closed;
  }
  function session(key) {
    const weekday = new Date(key).getUTCDay();
    return weekday>0 && weekday<6 && !closures.has(key) && !calendar(Number(key.slice(0,4))).has(key);
  }
  function preceding(key) {
    let ms=Date.parse(key);
    do { ms-=day; } while(!session(iso(ms)));
    return iso(ms);
  }
  function earlyClose(key) {
    const md=key.slice(5);
    return md==="12-24" || md==="07-03" ||
      (md.startsWith("11-") && new Date(key).getUTCDay()===5 && +md.slice(3)>=23 && +md.slice(3)<=29);
  }
  function expectedClose(now) {
    const key=ny.format(now), early=earlyClose(key);
    // Allow time for publication and the existing hourly collector.
    return session(key) && nyClock.format(now)>=(early?"14:30":"17:30") ? key : preceding(key);
  }
  const rules = {
    mood:["Extreme Angst","Angst","Neutrale Stimmung","Gier","Extreme Gier"],
    flat:0.005, strong:0.10
  };
  function direction(change, rule=rules) {
    if (!Number.isFinite(change)) return null;
    if (Math.abs(change)<rule.flat) return "weitgehend unverändert";
    return (Math.abs(change)>=rule.strong?"deutlich ":"")+(change>0?"gestiegen":"gesunken");
  }
  function interpret(fear, stress, rule=rules) {
    if (!fear || !stress) return "Für die gemeinsame Einordnung fehlen Indexdaten.";
    if ([fear,stress].some(x=>x.status!=="current")) return "Keine gemeinsame Einordnung bei veralteten Daten oder Abruffehlern.";
    const asOf = ny.format(fear.time);
    if ((session(asOf)?asOf:preceding(asOf))!==stress.key)
      return "Die Daten gehören zu verschiedenen US-Handelstagen. Eine gemeinsame Einordnung entfällt.";
    const trend=direction(stress.change,rule);
    if (!trend) return "Für die gemeinsame Einordnung fehlt der vorherige Schlussstand.";
    const pressure = Math.abs(stress.change)<rule.flat ? "nahezu gleichbleibender" :
      stress.change>0 ? "zunehmender" : "nachlassender";
    const text=rule.mood[fear.band]+" bei "+pressure+" Marktanspannung. ";
    return text+"Die erwartete Volatilität ist "+trend+".";
  }

  function closeStats(history, key, value) {
    // At most a year of dates is needed. A missing session never shifts the comparison day.
    const byDate=new Map();
    for(const [stamp,close] of history.slice(-380)) {
      const k=iso(stamp*1000);
      if(k<=key && close>0) byDate.set(k,close);
    }
    const result={range:value*Math.sqrt(30/365),previous:null,average:null,rank:null,high:null,low:null};
    if(byDate.get(key)!==value || !session(key)) return result;
    const values=[];
    const cutoff=iso(Date.parse(key)-364*day);
    let at=key;
    while (at>cutoff || values.length<252) {
      values.push(byDate.get(at));
      at=preceding(at);
    }
    const prior=preceding(key);
    if(byDate.has(prior)) result.previous={key:prior,value:byDate.get(prior)};
    const month=values.slice(0,30),year=values.slice(0,252);
    if(month.every(Number.isFinite)) result.average=month.reduce((sum,n)=>sum+n,0)/30;
    if(year.every(Number.isFinite)) result.rank=100*year.filter(n=>n<=value).length/252;
    const weeks=[];
    for(let k=key;k>cutoff;k=preceding(k)) weeks.push(byDate.get(k));
    if(weeks.every(Number.isFinite)) {
      result.high=Math.max(...weeks);
      result.low=Math.min(...weeks);
    }
    return result;
  }

  // Keep the source instant for inspection, even in a multi-day view.
  function snapshotStats(history,key,value,time) {
    const days=new Map();
    const readings=new Map(history.filter(([t])=>t*1000<=time));
    readings.set(time/1000,value);
    for(const [stamp,score] of readings) {
      const k=ny.format(stamp*1000);
      if(!session(k)) continue;
      if(!days.has(k)) days.set(k,[]);
      days.get(k).push([stamp,score]);
    }
    const prior=preceding(key);
    const previous=days.get(prior)?.at(-1);
    return {days,previous:previous?{key:prior,value:previous[1]}:null};
  }

  const palette=["#d35252","#e48c50","#dfba56","#73c68c","#36a66a"];
  const configs = [
    {id:"fearGreed",name:"Fear & Greed Index",source:"Fear & Greed Graph",url:"https://fearandgreedgraph.com/",
      endpoint:"api/market_sentiment.php", min:0,max:100, boundaries:[25,45,56,76],
      labels:["Extreme Fear","Fear","Neutral","Greed","Extreme Greed"],colors:palette,
      ticks:[[0,"0 · Extreme Fear"],[50,"50 · Neutral"],[100,"Extreme Greed · 100"]],
      unit:"",digits:1,rolling:true,verifyLabel:true,chartId:"sentiment-chart",caption:"Indexverlauf",
      periods:["day","five","week","all"],stats:snapshotStats,tint:true,hideWithInstrument:true,
      comparison:"Vortag",stamp:"Quellenstand",sessionChart:{snapshots:true},
      note:"Vergleich mit dem letzten gespeicherten Stand des vorherigen US-Handelstags. Der Index reicht von 0 bis 100."},
    {id:"vix",name:"Cboe VIX",source:"Cboe",url:"https://www.cboe.com/tradable_products/vix/vix_historical_data",
      endpoint:"api/market_vix.php",min:0,max:40,openEnd:true,boundaries:[15,20,25,30],
      labels:["Ruhig","Normal","Erhöht","Nervös","Sehr hohe Anspannung"],colors:palette,reverse:true,
      ticks:[[0,"0"],[15,"15"],[20,"20"],[25,"25"],[30,"30"],[40,"40+"]],
      unit:"Pkt.",digits:2,labelFirst:true,tint:true,comparison:"Vortag",stamp:"US-Schluss",
      stats:closeStats,expected:expectedClose,extra:volatilityDetails,hideWithInstrument:true,
      note:"Statistische Orientierung für 30 Tage (VIX × √(30/365)), keine Richtungsprognose. Hoch und Tief beziehen sich auf Schlussstände. Das Perzentil gibt den Anteil der Schlussstände bis zum aktuellen Wert an.",
      caption:"Tagesschlussstände · Cboe",chartId:"vix-chart",periods:["day","five","week","all"],autoRange:true,
      sessionChart:{source:"Tallac",url:"https://www.cboe.com/data/quotes/VIX/charts"}}
  ];
  function scale(config) {
    const bounds=[config.min,...config.boundaries,config.max];
    if(bounds.some((n,i)=>!Number.isFinite(n)||(i && n<=bounds[i-1])) ||
       config.labels.length!==bounds.length-1 || config.colors.length!==config.labels.length)
      throw Error("Invalid indicator scale");
    const colors=config.reverse?[...config.colors].reverse():config.colors;
    return config.labels.map((label,i)=>({label,from:bounds[i],to:bounds[i+1],color:colors[i]}));
  }
  function position(c,n) {
    return Math.max(0,Math.min(100,(n-c.min)*100/(c.max-c.min)));
  }
  function markers(c,value,previous,width) {
    const x=position(c,value),prior=Number.isFinite(previous)?position(c,previous):null;
    return {x,prior,overlap:prior!==null && Math.abs(x-prior)*width/100<10};
  }
  function valid(c,n) {return Number.isFinite(n) && n>=c.min && (c.openEnd || n<=c.max);}
  function model(c,data,now=Date.now()) {
    if(data?.status==="unavailable")return null;
    const time=Date.parse(data?.source_as_of), value=data?.value;
    if (!["current","stale","fetch_failed"].includes(data?.status) || !valid(c,value) ||
        !Number.isFinite(time) || time>now+300000) throw Error("Invalid indicator data");
    const snapshots=c.sessionChart?.snapshots;
    const key=snapshots?ny.format(time):iso(time),band=c.boundaries.filter(n=>value>=n).length;
    if(c.verifyLabel && c.labels[band]!==data.rating)throw Error("Inconsistent indicator rating");
    // Do not treat fetch times from an older endpoint as publication times.
    const history=Array.isArray(data.history) && (!snapshots || data.history_basis==="source_as_of")?data.history.filter(p=>Array.isArray(p) &&
      Number.isFinite(p[0]) && p[0]>0 && p[0]*1000<=now+300000 && valid(c,p[1])).sort((a,b)=>a[0]-b[0]):null;
    const stats=c.stats?.(history??[],key,value,time)??{};
    const previous=stats.previous ?? (valid(c,data.previous?.value)?data.previous:null);
    const change=previous?.value>0?(value-previous.value)/previous.value:null;
    const status=data.status==="current" && c.expected && (key<c.expected(now)||!session(key))?"stale":data.status;
    return {value,time,key,band,previous,change,status,history,stats};
  }
  function volatilityDetails(m) {
    const {stats:s,change}=m;
    const points=n=>n===null?"Historie unvollständig":decimal(n)+" Pkt.";
    return [
      ["Marktanspannung",direction(change)??"Kein Vergleich"],
      ["S&P 500 · 30 Tage","ca. ±"+decimal(s.range)+" %"],
      ["52 Wochen · Hoch / Tief",s.high===null?"Historie unvollständig":decimal(s.high)+" / "+points(s.low)],
      ["Ø 30 Handelstage",points(s.average)],
      ["Perzentil · 252 Handelstage",s.rank===null?"Historie unvollständig":decimal(s.rank,1)+" %"]
    ];
  }
  const combined = {name:"Gemeinsame Einordnung",inputs:["fearGreed","vix"],evaluate:interpret};
  const api={configs,combined,model,scale,markers,position,date,decimal,localStamp,closeStats,
    expectedClose,earlyClose,session,preceding,interpret,direction};
  if(typeof module!=="undefined" && module.exports)module.exports=api;
  else window.MosaIndicators=api;
})();
