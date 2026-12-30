"use strict";
const { paintImpulse } = require("./impulse");

const { paintPressure } = require("./volume");
const { paintPhase }=require("./marketClock");
const { listClock }=require("./quoteDisplay");
const { dailyReturn,marketNow } = require("./store");
const { quoteTerms, focusPercent } = require("./format");
const { paintTrend, paintPrice, paintHistory, paintAge, paintNumericText } = require("./cells");
const { paintInstrument, paintInstrumentType, logoUrls } = require("./instruments");

const { createCountdown } = require("./quoteCountdown");

function createRows({ root, scope, store, marketView, dbRegistry, closeDetail, paintTracking, paintVolumeCell }) {
  const { registeredAssets, storedQuotes } = store;
  const header=marketView && root.querySelector("[data-quote-countdown]");
  const updateCountdown=header && createCountdown({store,header,signal:scope.signal,
    notice:root.querySelector("[data-tradegate-notice]")});
  const headings=["Wertpapier","Typ","Kurs",marketView?"Geld / Brief":"Währung / Einheit",marketView?"Kurstrend":"Quelle / Handelsplatz","Marktzeit","Kursverlauf","Datenalter","ISIN","Status"];
  const rankAnimations = new Map();
  function cancelRankAnimations() {
    for (const animation of rankAnimations.values()) animation.cancel();
    rankAnimations.clear();
  }

  function animateRanks(tbody, before) {
    // Read every final position before starting transforms on the live rows.
    const top = tbody.getBoundingClientRect().top;
    const moves = [];
    for (const [row, previous] of before) {
      if (row.parentElement !== tbody) continue;
      const delta = previous - (row.getBoundingClientRect().top - top);
      if (Math.abs(delta) >= 1) moves.push([row, delta]);
    }
    for (const [owner, delta] of moves) {
      const falling = delta < 0;
      const layer = falling ? "0" : "2";
      const frames = [
        {transform: `translateY(${delta}px) scaleX(1)`, filter: "brightness(1)", zIndex: layer},
        {transform: `translateY(${delta / 2}px) scaleX(${falling ? .988 : 1})`,
          filter: falling ? "brightness(.90)" : "brightness(1)", zIndex: layer},
        {transform: "translateY(0) scaleX(1)", filter: "brightness(1)", zIndex: layer}
      ];
      // The detail panel keeps its own expand/collapse animation inside this row.
      const group = store.openDetail?.owner === owner ? [owner, store.openDetail.row] : [owner];
      for (const row of group) {
        const animation = row.animate(frames, {duration: 1000, easing: "cubic-bezier(.42,0,.24,1)"});
        rankAnimations.set(row, animation);
        const forget = () => {
          if (rankAnimations.get(row) === animation) rankAnimations.delete(row);
        };
        animation.finished.then(forget, forget);
      }
    }
  }

  const lastRender = new WeakMap();
  function reconcileRows(tbody, rows, fullNames) {
    // Keep the existing model indices and saved sort keys stable.
    const withImpulse=tbody.dataset.impulse!==undefined;
    const dailyReturnColumn=tbody.dataset.dailyReturn!==undefined;
    const timers=updateCountdown && dailyReturnColumn ? [] : null;
    const dailyIndex=timers?4:3;
    const extra = Number(dailyReturnColumn)+Number(withImpulse)+Number(!!timers);
    const pressure=tbody.dataset.pressure!==undefined;
    // The model keeps its ISIN key at 8. Display status, volume and pressure instead.
    const column=i=>pressure && i>=8 ? [9,10,8][i-8] : i;
    const actions=tbody.dataset.isinActions!==undefined;
    const showReference=tbody.dataset.isinReference!==undefined;
    const showDetails=tbody.dataset.isinDetails!==undefined;
    const existing=new Map(Array.from(tbody.children).filter(row=>row.dataset.isinDetailRow===undefined).map(row=>[row.dataset.isinRow,row]));
    let next=tbody.firstElementChild;
    const skipDetails=node=>{while(node&&node.dataset.isinDetailRow!==undefined)node=node.nextElementSibling;return node;};
    next=skipDetails(next);
    const clockNow=marketNow(store);
    for(const [key,status,values,removeIsin,dbIsin,,quote,movement,foreign] of rows){
      let row=existing.get(key);
      existing.delete(key);
      if(!row){
        row=document.createElement("tr");
        row.dataset.isinRow=key;
        if(key==="empty")row.className="market-placeholder";
        for(let j=0;j<values.length;j++){
          const i=column(j);
          const cell=document.createElement("td");
          cell.dataset.label=key==="empty"?"ISIN":pressure && i===8?"Handelsdruck":pressure && i===9?"Datenstatus":(headings[i]??"Handelsvolumen");
          const hideMarketTime=tbody.hasAttribute("data-hide-market-time");
          if(hideMarketTime && i===5)cell.hidden=true;
          if(key==="empty")cell.colSpan=extra-Number(!!timers)+headings.length+Number(tbody.dataset.volumeRating!==undefined)+Number(actions)+Number(showReference)-Number(hideMarketTime);
          if(i===2)cell.className="market-price";
          if((actions||showDetails) && i===headings.length-1)cell.className="isin-quote-status";
          row.append(cell);
          if (timers && i===2) {
            const countdown=document.createElement("td");
            countdown.className="quote-countdown";
            countdown.dataset.label=header.textContent;
            countdown.hidden=true;
            row.append(countdown);
          }
          if (dailyReturnColumn && i === 2) {
            const daily = document.createElement("td");
            daily.dataset.label = "Tag %";
            daily.className = "market-price";
            row.append(daily);
            if (withImpulse) {
              const signal=document.createElement("td");
              signal.dataset.label="Impuls 5 Min.";
              signal.className="market-impulse";
              row.append(signal);
            }
          }
        }
        if(showReference && key!=="empty"){
          const cell=document.createElement("td");
          cell.dataset.label="Referenzhandelsplatz";
          row.append(cell);
        }
        if(actions && key!=="empty"){
          const cell=document.createElement("td");
          cell.className="isin-row-action";
          cell.dataset.label="Meine Liste";
          row.append(cell);
        }
      }
      // Include time-sensitive strings, action ownership and all non-text cells.
      // Even if contents match, the row can still have moved after a sort.
      const isin = values[8];
      if(timers && isin)timers.push({isin,price:row.cells[2],cell:row.cells[3]});
      const asset=registeredAssets.get(isin);
      const {plan,state:phase}=marketView && isin && asset?.windows
        ? listClock(asset,storedQuotes.get(isin),clockNow,store.storedStatus==="ok") : {};
      const direction=foreign || (dbRegistry && !quote)?"neutral":storedQuotes.get(isin)?.direction||"neutral";
      const change = extra && isin ? dailyReturn(store, isin) : null;
      if (movement) paintImpulse(row.cells[dailyIndex+1],movement,store.openDetail?.owner===row?store.openDetail.impulse:null);
      const content = values.slice();
      if (marketView && isin) content[7] = null; // Age changes independently of price and date.
      const signature = JSON.stringify([
        status, change, phase, content, removeIsin, dbIsin, store.logoClientId, store.openDetail?.isin === dbIsin,
        registeredAssets.get(isin), fullNames.get(isin), quote?.history, quote?.bid, quote?.ask,
        quote?.currency, quote?.unit, storedQuotes.get(isin)?.direction,
        store.ratings.get(isin)
      ]);
      if (lastRender.get(row) === signature) {
        if (marketView && isin) paintAge(row.cells[7 + extra], values[7]);
        if (row === next) next = skipDetails(next.nextElementSibling);
        else tbody.insertBefore(row, next);
        continue;
      }
      if(status && row.dataset.status!==status)row.dataset.status=status;
      if (dailyReturnColumn && key !== "empty") {
        const daily = row.cells[dailyIndex];
        const label = change === null ? "—" : focusPercent.format(change);
        daily.textContent = label;
        daily.dataset.direction = change === null || label === focusPercent.format(0)
          ? "neutral" : change > 0 ? "up" : "down";
      }
      values.forEach((_,j)=>{
        const i=column(j),value=values[i];
        const cell = row.cells[j > 2 ? j + extra : j];
        if (pressure && i===8) return paintPressure(cell,store.ratings.get(isin));
        if (i === 0 && key !== "empty" && tbody.dataset.isinLogos !== undefined)
          paintInstrument(cell, value, logoUrls(values[8], values[1], store.logoClientId),
            dbRegistry && registeredAssets.get(values[8])?.tracking==="watch");
        else if (i === 1 && tbody.dataset.isinTypeBadges !== undefined)
          paintInstrumentType(cell, value);
        else if (i === 2) {
          paintPrice(cell, value, marketView && direction,status==="reference");
        }
        else if (i === 3 && marketView) {
          const plain = quoteTerms(quote, value);
          const terms = foreign && quote?.currency==="EUR" && plain!=="—" ? "€ · "+plain : plain;
          paintNumericText(cell, terms, [quote?.currency, quote?.unit || quote?.currency].join("/"));
          cell.title = terms === value ? "" : value;
        }
        else if (i === 4 && marketView) paintTrend(cell, quote);
        else if (i === 6 && marketView) paintHistory(cell, quote?.history);
        else if (i === 7 && marketView) paintAge(cell, value);
        else if (i===10 && tbody.dataset.volumeRating!==undefined)paintVolumeCell(cell,values[8]);
        else if (cell.textContent !== value) cell.textContent = value;
      });
      if(key!=="empty"){
        if (marketView) {
          const priceCell = row.cells[2];
          const currency=(foreign||quote)?.currency||"";
          if (priceCell.dataset.direction !== direction || priceCell.dataset.displayCurrency!==currency) {
            priceCell.dataset.displayCurrency=currency;
            priceCell.dataset.direction = direction;
            priceCell.title = direction === "up" ? "Kurs gestiegen" : direction === "down" ? "Kurs gefallen" : "";
          }
          if(phase||priceCell.dataset.quotePhase)paintPhase(priceCell,phase||{mode:"unknown"},plan);
          if(foreign)priceCell.title=["Hongkong · "+values[5]+" (Berlin)",priceCell.dataset.phaseHint].filter(Boolean).join(" · ");
        }
        const original=fullNames.get(values[8])||"";
        const tooltip=original && original!==values[0]?original:"";
        if(row.cells[0].title!==tooltip)row.cells[0].title=tooltip;
      }
      if(actions && key!=="empty"){
        const cell=row.cells[values.length + extra];
        let local=[...cell.children].find(child=>child.dataset.isinRemove!==undefined);
        if(!removeIsin)local?.remove();
        else if(!local){
          local=document.createElement("button");
          local.type="button";
          local.className="isin-delete";
          local.dataset.isinRemove=removeIsin;
          local.textContent="Entfernen";
          local.setAttribute("aria-label",removeIsin+" nur aus diesem Browser entfernen");
          cell.append(local);
        }
        let remote=[...cell.children].find(child=>child.dataset.isinDbDelete!==undefined);
        if(!dbIsin)remote?.remove();
        else if(!remote){
          remote=document.createElement("button");
          remote.type="button";
          remote.className="isin-delete";
          remote.dataset.isinDbDelete=dbIsin;
          remote.textContent="Aus DB löschen";
          remote.setAttribute("aria-label",dbIsin+" und alle zugehörigen Daten aus der Testdatenbank löschen");
          cell.append(remote);
        }
      }
      if(showReference && key!=="empty"){
        const cell=row.cells[values.length + extra];
        const venue=registeredAssets.get(values[8])?.reference_venue;
        if(venue){
          if(cell.dataset.source!==venue.source){
            const link=document.createElement("a");
            link.href=venue.source;
            link.target="_blank";
            link.rel="noopener noreferrer";
            link.textContent=venue.name;
            link.title=venue.mic+" · Beleg zum Listing öffnen";
            cell.replaceChildren(link);
            delete cell.dataset.hints;
            cell.dataset.source=venue.source;
          }
        }else{
          delete cell.dataset.source;
          const hints=registeredAssets.get(values[8])?.listingHints || [];
          if(values[1]==="Aktie" && hints.length){
            const key=JSON.stringify(hints);
            if(cell.dataset.hints!==key){
              const details=document.createElement("details");
              const summary=document.createElement("summary");
              summary.textContent="Offen · "+hints.length+" Listinghinweis"+(hints.length===1?"":"e");
              details.append(summary);
              for(const hint of hints){
                const line=document.createElement("div"), link=document.createElement("a");
                link.href="https://www.openfigi.com/id/"+encodeURIComponent(hint.figi);
                link.target="_blank";
                link.rel="noopener noreferrer";
                link.textContent=hint.name;
                link.title="OpenFIGI · "+hint.figi;
                line.append(link);
                details.append(line);
              }
              cell.replaceChildren(details);
              cell.dataset.hints=key;
            }
          }else{
            delete cell.dataset.hints;
            cell.textContent=values[1]==="Aktie"?"Offen":"—";
          }
        }
      }
      if(showDetails && key!=="empty" && dbIsin){
        row.dataset.detailIsin=dbIsin;
        const cell=row.cells[0];
        let button=cell.querySelector("[data-isin-details-toggle]");
        if(!button){
          button=document.createElement("button");
          button.type="button";
          button.className="market-detail-toggle";
          button.dataset.isinDetailsToggle="";
          button.append(...cell.childNodes);
          cell.append(button);
        }
        button.setAttribute("aria-label","Details zu "+values[0]+(registeredAssets.get(dbIsin)?.tracking==="watch"?" · Unter Beobachtung":""));
        button.setAttribute("aria-expanded",String(store.openDetail?.isin===dbIsin));
        if(store.openDetail?.isin===dbIsin)button.setAttribute("aria-controls",store.openDetail.panel.id);
        else button.removeAttribute("aria-controls");
      }else if(showDetails && row.dataset.detailIsin){
        delete row.dataset.detailIsin;
        const button=row.cells[0].querySelector("[data-isin-details-toggle]");
        if(button)button.replaceWith(...button.childNodes);
      }
      lastRender.set(row, signature);
      if(row===next)next=skipDetails(next.nextElementSibling);
      else tbody.insertBefore(row,next);
    }
    for(const row of existing.values())row.remove();
    if(timers)updateCountdown(timers);
    if(showDetails && store.openDetail){
      if(store.openDetail.owner.parentElement!==tbody||!store.openDetail.owner.dataset.detailIsin)closeDetail();
      else {
        if(store.openDetail.owner.nextElementSibling!==store.openDetail.row)store.openDetail.owner.after(store.openDetail.row);
        paintTracking(store.openDetail);
        store.openDetail.refreshProfiles?.();
        store.openDetail.refreshSource?.();
      }
    }
  }

  return { reconcileRows, cancelRankAnimations, animateRanks };
}

module.exports = { createRows };
