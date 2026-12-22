"use strict";

const { focusPercent } = require("./format");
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
    const cap=(n,c)=>fmt(n/1e6)+" Mio. "+(c==="EUR"?"€":c);
    const shortDate=d=>d.slice(0,10).split("-").reverse().join(".");
    function tile(label,value,fact,extra="",change=null,result=null,metric=false){
      let tile=factTiles.get(label);
      if(!tile){
        const box=document.createElement("div"),term=document.createElement("dt"),val=document.createElement("dd");
        term.textContent=label;
        box.append(term,val);
        tile={box,val};
        factTiles.set(label,tile);
      }
      const {box,val}=tile;
      if(label==="Ertragsverwendung")box.className=inDepot?"":"focus-fund-policy";
      const next=factsGrid.children[position++];
      if(box!==next)factsGrid.insertBefore(box,next??null);
      const formatted=Number.isFinite(change)?focusPercent.format(change):"";
      const signature=JSON.stringify([value,formatted,fact?.date,fact?.source,fact?.url,extra,fact?.note]);
      if(tile.signature===signature)return;
      tile.signature=signature;
      val.textContent=value??"—";
      if(metric){
        box.className="focus-position-metric";
        box.title=extra;
      }
      delete val.dataset.direction;
      if(label==="Positionseinsatz"){
        val.className="focus-position-result";
        val.title=extra;
        if(result!=null&&result!==0n)val.dataset.direction=result>0n?"up":"down";
      }
      if(formatted){
        const comparison=document.createElement("span");
        comparison.className="focus-purchase-change";
        comparison.textContent=formatted;
        comparison.title="Letzter Kurs gegenüber dem Ø Kaufpreis";
        val.append(" ",comparison);
        if(formatted!==focusPercent.format(0))val.dataset.direction=change>0?"up":"down";
      }
      tile.source?.remove();
      if(fact?.note){
        const note=document.createElement("small");
        note.textContent=fact.note;
        box.title=extra;
        box.append(note);
        tile.source=note;
      }else if(fact){
        const link=document.createElement(fact.url?.startsWith("https://")?"a":"small");
        link.textContent=shortDate(fact.date);
        link.title=[fact.source,extra].filter(Boolean).join(" · ");
        if(link.tagName==="A"){link.href=fact.url;link.target="_blank";link.rel="noopener noreferrer";}
        box.append(link);
        tile.source=link;
      }else{
        tile.source=null;
      }
    }
    if(facts.fund_accumulating){
      tile("Ertragsverwendung",Number(facts.fund_accumulating.value)===1?"Thesaurierend":"Ausschüttend",facts.fund_accumulating);
    }else if(typeLabel(asset??{})==="ETF"){
      tile("Ertragsverwendung",null);
    }else{
      const price=Number(quote?.price),currency=quote?.currency;
      const quoteDay=quote?.market_at?.slice(0,10);
      const shares=facts.shares_outstanding, equity=facts.parent_equity, fx=facts.fx;
      const ageDays=f=>f&&quoteDay?(Date.parse(quoteDay)-Date.parse(f.date))/86400000:NaN;
      const usable=f=>ageDays(f)>=0&&ageDays(f)<=366;
      const currentCap=price>0&&currency&&usable(shares)?price*Number(shares.value):null;
      const quoteNote=quoteDay?"M2-Kurs "+shortDate(quoteDay)+" · "+(quote?.source??""):"";
      const published=facts.market_cap_reported;
      tile("Marktkapitalisierung",currentCap!==null?cap(currentCap,currency):published?cap(published.value,published.currency):null,
        currentCap!==null?shares:published,currentCap!==null?"Aktienzahl zum Belegdatum · "+quoteNote:"");
      if(!inDepot){
        const fxFits=fx&&fx.currency===equity?.currency&&currency==="EUR"&&
          Date.parse(fx.market_at.replace(" ","T"))<=Date.parse(quote?.market_at?.replace(" ","T"))&&ageDays(fx)<=7;
        const rate=currency===equity?.currency?1:fxFits?Number(fx.value):null;
        const book=currentCap!==null&&usable(equity)&&Number(equity.value)>0&&rate?currentCap*rate/Number(equity.value):null;
        tile("KBV",book!==null?fmt(book):facts.price_to_book?fmt(facts.price_to_book.value):null,
          book!==null?equity:facts.price_to_book,book!==null?[quoteNote,"Aktienzahl "+shortDate(shares.date),rate!==1?"EZB "+shortDate(fx.date)+" · "+fmt(rate,5):""].filter(Boolean).join(" · "):"");
      }
    }
    if(inDepot){
      const limit=lossThreshold(quantity,invested,facts.position_loss_budget);
      tile("Schmerzgrenze",limit?.value,limit,limit?.hint??"Bestand, Einsatz oder Verlustbudget fehlt",null,null,true);
    }
    tile("Bestand",quantity?fmt(quantity.value,6)+" Stück":null,quantity);
    function showTotal() {
      const total = invested?Number(invested.value).toLocaleString("de-DE", {style:"currency", currency:invested.currency}):null;
      tile("Gesamteinsatz",total,invested);
    }
    if(inDepot)showTotal();
    const purchase = facts.position_average_purchase;
    const purchasePrice=Number(purchase?.value);
    const currentPrice=Number(quote?.price);
    const purchaseChange=purchase?.currency && purchase.currency===quote?.currency &&
      Number.isFinite(purchasePrice) && purchasePrice>0 && Number.isFinite(currentPrice) && currentPrice>0
      ? (currentPrice-purchasePrice)/purchasePrice : null;
    tile("Ø Kaufpreis",purchase?money(purchase.value,purchase.currency):null,purchase,"",purchaseChange);
    if(!inDepot && invested)showTotal();
    const metrics=inDepot?positionMetrics(quantity,quote,invested):null;
    if(metrics){
      const {cents}=metrics;
      const hint=cents==null?"Bestand, EUR-Kurs oder Gesamteinsatz fehlt":
        "Offenes Ergebnis · "+fmt(quantity.value,6)+" Stück × "+fmt(quote.price,10)+" € − "+
        fmt(invested.value,2)+" € Gesamteinsatz";
      tile("Positionseinsatz",positionLabel(cents),null,hint,null,cents);
    }
    if(metrics){
      const metric=(label,value,hint)=>tile(label,value,null,hint,null,null,true);
      metric("Gewinnschwelle",metrics.threshold,"Gesamteinsatz je Stück · ohne künftige Verkaufskosten und Steuern");
      metric(metrics.buffer?"Puffer bis zur Schwelle":"Bis zur Gewinnschwelle",metrics.distance,
        metrics.buffer?"Um so viel kann der aktuelle Kurs bis zur Gewinnschwelle fallen.":
          "Erforderlicher Anstieg ab dem aktuellen Kurs bis zur Gewinnschwelle.");
      metric("Kurs ±1 %",metrics.onePercent,"Änderung des Positionswerts bei 1 % Kursbewegung · Bestand × EUR-Kurs × 0,01");
      metric("Kurs ±1 Cent",metrics.oneCent,"Änderung des Positionswerts bei 1 Cent Kursbewegung · Bestand × 0,01 €");
    }
    while(factsGrid.children.length>position)factsGrid.lastElementChild.remove();
  }

  return { paintFocusFacts };
}

module.exports = { createFacts };
