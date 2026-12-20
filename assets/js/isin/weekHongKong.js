"use strict";
const {money,pct,clock,dayLabel}=require("./hongKong");
const time=stamp=>clock.format(stamp*1000);
const piece=(tag,text,style)=>{
  const el=document.createElement(tag);el.textContent=text;
  if(style)el.setAttribute("style",style);
  return el;
};

function morningRows(data,scope,cut){
  return data.items.filter(item=>item.hk?.[cut]&&(scope==="all"||(scope==="watch")===(item.tracking==="watch")))
    .map(item=>({name:item.name,isin:item.isin,ref:item.hk[cut]}));
}

function renderMorning(target,data,scope,cut){
  if(!target)return;
  const rows=morningRows(data,scope,cut);
  const expanded=new Set([...target.querySelectorAll("details[open]")].map(el=>el.dataset.hk));
  target.replaceChildren();
  target.hidden=!rows.length;
  if(!rows.length)return;
  const muted="font-size:.77rem;color:var(--muted);font-weight:400";
  const head=piece("div","","display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;margin-bottom:6px");
  head.append(piece("h2","Hongkong · "+dayLabel(data.dates[cut]),"margin:0;font-size:1rem"),
    piece("span","Zum letzten HK-Schluss · Euro-Richtwerte · Zeiten in Berlin",muted));
  target.append(head);
  for(const {name,isin,ref} of rows){
    const details=piece("details","","padding:5px 0");
    details.dataset.hk=isin;
    details.open=expanded.has(isin);
    const summary=piece("summary","","cursor:pointer;font-size:.86rem");
    const line=piece("span","","display:inline-grid;width:calc(100% - 24px);grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));align-items:baseline;gap:4px 10px;vertical-align:top");
    const age=Math.floor((Date.parse(data.as_of.replace(" ","T"))/1000-ref.market_at)/60);
    const stamp=ref.kind==="daily"?"Schluss":time(ref.market_at)+(age>=0&&age<1440?" · "+age+" Min. alt":"");
    line.append(piece("strong",name),piece("span",pct(ref.change)+" "+(({1:"↗","-1":"↘",0:"→"})[ref.trend]||"") ),
      piece("span",ref.eur?"≈ "+money(ref.eur):"EUR offen"),piece("span",stamp,muted),
      piece("span",ref.first?"Erster Empfang "+time(ref.first.seen):"Nur Tagesstand",muted));
    summary.append(line);details.append(summary);
    const info=piece("div","",muted+";padding:6px 0 2px 20px;line-height:1.75");
    const native=n=>n.toLocaleString("de-DE",{minimumFractionDigits:2,maximumFractionDigits:3})+" HKD";
    info.append(piece("div",native(ref.price)+(ref.base?" · Schluss "+dayLabel(ref.base_day)+" "+native(ref.base):"")+
      (ref.fx?" · EZB "+dayLabel(ref.fixing)+" 1 € = "+nativeRate(ref.fx):" · Wechselkurs fehlt")+" · DataCedar"));
    if(ref.first)info.append(piece("div","Erster Minutenkurs "+time(ref.first.at)+" · "+native(ref.first.price)+
      (ref.first.eur?" ≈ "+money(ref.first.eur):"")+" · empfangen "+time(ref.first.seen)));
    for(const o of ref.open||[]){
      const s=o.sample;
      const note=s?" · HK "+time(s.at)+" ≈ "+money(s.eur)+" · Abstand DE zu HK "+pct(o.gap)+" · "+Math.floor(o.lag/60)+" Min. Zeitversatz":" · Kein zeitnaher HK-Vergleich";
      info.append(piece("div","Erster erfasster Kurs · "+o.venue+" · "+o.time+" · "+money(o.price)+" · "+o.type+note));
    }
    details.append(info);target.append(details);
  }
}
function nativeRate(n){return n.toLocaleString("de-DE",{minimumFractionDigits:4,maximumFractionDigits:6})+" HKD";}
module.exports={morningRows,renderMorning};
