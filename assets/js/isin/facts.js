"use strict";

const weightFormat=new Intl.NumberFormat("de-DE",{style:"percent",minimumFractionDigits:2,maximumFractionDigits:2});
const { typeLabel } = require("./instruments");
const { positionMetrics, positionLabel, lossThreshold } = require("./positionResult");

function createFacts({ store, root, trendBalance }) {
  const { registeredAssets } = store;
  const factsPanel=root.querySelector("[data-focus-facts]");
  const factTiles=new Map();
  let factsGrid, factsStatus;
  function paintFocusFacts(detail,quote){
    if(!factsPanel)return;
    if(trendBalance)trendBalance.hidden=Boolean(detail);
    factsPanel.hidden=!detail;
    if(!detail)return;
    if(!factsGrid){
      factsGrid=document.createElement("dl");
      factsGrid.className="focus-facts-grid";
      factsStatus=document.createElement("small");
      factsStatus.setAttribute("role","status");
      factsPanel.append(factsGrid,factsStatus);
    }
    const facts=detail.fundamentals??{};
    const asset=registeredAssets.get(detail.isin);
    const inDepot=!!asset && asset.tracking!=="watch";
    const quantity=facts.position_quantity,invested=facts.position_total_invested;
    const status=detail.fundamentals===null?"Kennzahlen zurzeit nicht verfügbar.":detail.fundamentals===undefined?"Kennzahlen werden geladen …":"";
    factsStatus.hidden=!status;
    if(factsStatus.textContent!==status)factsStatus.textContent=status;
    let position=0;
    const fmt=(n,d=2)=>Number(n).toLocaleString("de-DE",{maximumFractionDigits:d});
    const money=(n,c)=>fmt(n,4)+" "+(c==="EUR"?"€":c);
    function tile(label,value,fact,extra="",change=null,result=null,metric=false){
      let tile=factTiles.get(label);
      if(!tile){
        const box=document.createElement("div"),term=document.createElement("dt"),val=document.createElement("dd");
        term.textContent=label;
        box.append(term,val);
        tile={box,term,val};
        factTiles.set(label,tile);
      }
      const {box,term,val}=tile;
      if(label==="Ertragsverwendung")box.className="focus-fund-policy";
      const next=factsGrid.children[position++];
      if(box!==next)factsGrid.insertBefore(box,next??null);
      const signature=JSON.stringify([value,change,fact?.source,fact?.url,extra,fact?.note,fact?.share]);
      if(tile.signature===signature)return;
      tile.signature=signature;
      val.textContent=value??"—";
      if(metric)box.className="focus-position-metric";
      box.title=[fact?.source,extra].filter(Boolean).join(" · ");
      delete val.dataset.direction;
      if(label==="Performance"){
        val.className="focus-position-result";
        val.title=extra;
        if(result!=null&&result!==0n)val.dataset.direction=result>0n?"up":"down";
      }
      if(change){
        const comparison=document.createElement("span");
        comparison.className="focus-position-change";
        comparison.textContent=change;
        comparison.title="Offener Gewinn oder Verlust in Prozent des Gesamteinsatzes";
        val.append(" ",comparison);
      }
      if(fact?.share!=null){
        const ring=document.createElement("span");
        ring.className="focus-weight-ring";
        ring.setAttribute("aria-hidden","true");
        ring.setAttribute("style","--portfolio-share:"+fact.share+"turn");
        val.append(ring);
      }
      tile.source?.remove();
      if(fact?.note){
        const note=document.createElement("small");
        note.textContent=fact.note;
        box.append(note);
        tile.source=note;
      }else if(fact?.url?.startsWith("https://")){
        const link=document.createElement("a");
        link.textContent=" ↗";
        link.setAttribute("aria-label","Quelle für "+label+" öffnen");
        link.title=box.title||"Quelle öffnen";
        link.href=fact.url;
        link.target="_blank";
        link.rel="noopener noreferrer";
        term.append(link);
        tile.source=link;
      }else{
        tile.source=null;
      }
    }
    function holdingFields(){
      if(inDepot || quantity)tile("Bestand",quantity?fmt(quantity.value,6)+" Stück":null,quantity);
      if(inDepot || invested)tile("Gesamteinsatz",invested?Number(invested.value).toLocaleString("de-DE",{style:"currency",currency:invested.currency}):null,invested);
    }
    if(inDepot){
      const metrics=positionMetrics(quantity,quote,invested);
      const {cents,marketValue,returnLabel}=metrics;
      const hint=cents==null?"Bestand, EUR-Kurs oder Gesamteinsatz fehlt":
        "Offenes Ergebnis · "+fmt(quantity.value,6)+" Stück × "+fmt(quote.price,10)+" € − "+
        fmt(invested.value,2)+" € Gesamteinsatz";
      tile("Performance",positionLabel(cents),null,hint,returnLabel,cents);
      const limit=lossThreshold(quantity,invested,facts.position_loss_budget);
      tile("Schmerzgrenze",limit?.value,limit,limit?.hint??"Bestand, Einsatz oder Verlustbudget fehlt",null,null,true);
      const metric=(label,value,hint)=>tile(label,value,null,hint,null,null,true);
      metric("Positionswert",marketValue,"Bestand × letzter gespeicherter EUR-Kurs");
      const day=store.portfolioDay;
      const weight=day?.positions?.[detail.isin]?.market_weight;
      const complete=day?.euro_available===true && day.total>0 && day.market_covered===day.total;
      const valid=complete && marketValue!=null && Number.isFinite(weight) && weight>0 && weight<=1;
      const coverage=day?.market_covered!=null && !complete?
        {note:day.market_covered+" von "+day.total+" bewertet"}:null;
      tile("Depotanteil",valid?(weight<0.00005?"< 0,01 %":weightFormat.format(weight)):null,valid?{share:weight}:coverage,
        "Anteil am Marktwert aller Depotpositionen mit den letzten EUR-Kursen. Nur bei vollständigen Beständen und Kursen.",null,null,true);
      holdingFields();
      metric("Gewinnschwelle",metrics.threshold,"Gesamteinsatz je Stück · ohne künftige Verkaufskosten und Steuern");
      metric(metrics.buffer?"Puffer bis zur Schwelle":"Bis zur Gewinnschwelle",metrics.distance,
        metrics.buffer?"Um so viel kann der aktuelle Kurs bis zur Gewinnschwelle fallen.":
          "Erforderlicher Anstieg ab dem aktuellen Kurs bis zur Gewinnschwelle.");
      metric("Kurs ±1 %",metrics.onePercent,"Änderung des Positionswerts bei 1 % Kursbewegung · Bestand × EUR-Kurs × 0,01");
      metric("Kurs ±"+metrics.stepLabel,metrics.stepValue,
        "Änderung des Positionswerts bei "+metrics.stepLabel+" Kursbewegung · Bestand × "+metrics.stepLabel);
    }
    if(facts.fund_accumulating){
      tile("Ertragsverwendung",Number(facts.fund_accumulating.value)===1?"Thesaurierend":"Ausschüttend",facts.fund_accumulating);
    }else if(typeLabel(asset??{})==="ETF"){
      tile("Ertragsverwendung",null);
    }else if(!inDepot){
      const price=Number(quote?.price),currency=quote?.currency;
      const quoteDay=quote?.market_at?.slice(0,10);
      const shares=facts.shares_outstanding, equity=facts.parent_equity, fx=facts.fx;
      const ageDays=f=>f&&quoteDay?(Date.parse(quoteDay)-Date.parse(f.date))/86400000:NaN;
      const usable=f=>ageDays(f)>=0&&ageDays(f)<=366;
      const currentCap=price>0&&currency&&usable(shares)?price*Number(shares.value):null;
      const quoteNote=quoteDay?"M2-Kurs · "+(quote?.source??""):"";
      const fxFits=fx&&fx.currency===equity?.currency&&currency==="EUR"&&
        Date.parse(fx.market_at.replace(" ","T"))<=Date.parse(quote?.market_at?.replace(" ","T"))&&ageDays(fx)<=7;
      const rate=currency===equity?.currency?1:fxFits?Number(fx.value):null;
      const book=currentCap!==null&&usable(equity)&&Number(equity.value)>0&&rate?currentCap*rate/Number(equity.value):null;
      tile("KBV",book!==null?fmt(book):facts.price_to_book?fmt(facts.price_to_book.value):null,
        book!==null?equity:facts.price_to_book,book!==null?fmt(shares.value)+" Aktien · "+quoteNote+
          (rate!==1?" · EZB · "+fmt(rate,5):""):"");
    }
    if(!inDepot)holdingFields();
    while(factsGrid.children.length>position)factsGrid.lastElementChild.remove();
  }

  return { paintFocusFacts };
}

module.exports = { createFacts };
