"use strict";
const { volumeSwitch } = require("./volumeDirection");
const { todayInBerlin } = require("./format");
const { marketNow } = require("./store");
const { impulse, paintImpulse } = require("./impulse");

const { euroQuote,newerReference } = require("./quoteDisplay");
const { quoteOrigin,paintSource } = require("./quoteSource");
const { paintComparison, paintPressure } = require("./volume");
const { detailFact, paintVenueVolume } = require("./venueVolume");

function createDetails({ store, paintTracking, dbRegistry, trendBalance, contributions, paint, paintFocus, paintFocusFacts }) {
  const { storedQuotes } = store;
  function animateDetail(detail,expand,onClosed) {
    const finish=()=>{detail.row.remove();onClosed?.();};
    const openFraction=detail.animation?.effect.getComputedTiming().progress??1;
    detail.animation?.cancel();
    if(window.matchMedia("(prefers-reduced-motion: reduce)").matches){
      if(!expand)finish();
      return;
    }
    const fraction=expand?1:openFraction;
    const frames=[{gridTemplateRows:"0fr",opacity:0},{gridTemplateRows:fraction+"fr",opacity:fraction}];
    detail.animation=detail.panel.animate(expand?frames:frames.reverse(),{duration:expand?1000:180*fraction,easing:"ease-in-out",fill:expand?"none":"forwards"});
    if(!expand)detail.animation.finished.then(finish,finish);
  }
  function closeDetail(onClosed) {
    if(!store.openDetail)return;
    const detail=store.openDetail;
    store.openDetail=null;
    contributions.clearCurrent(detail.isin);
    paintFocus();
    detail.request.abort();
    const button=detail.owner.querySelector("[data-isin-details-toggle]");
    button?.setAttribute("aria-expanded","false");
    button?.removeAttribute("aria-controls");
    detail.panel.removeAttribute("id");
    if(onClosed)animateDetail(detail,false,onClosed);
    else {detail.animation?.cancel();detail.row.remove();}
  }
  async function toggleDetail(owner) {
    const isin=owner.dataset.detailIsin;
    const keyboard=owner.querySelector("[data-isin-details-toggle]")===document.activeElement;
    function reorder() {
      paint();
      if(keyboard && document.activeElement===document.body)
        owner.querySelector("[data-isin-details-toggle]")?.focus({preventScroll:true});
    }
    if(store.openDetail?.isin===isin){
      closeDetail(()=>{if(!store.openDetail)reorder();});
      return;
    }
    closeDetail();
    const row=document.createElement("tr"),cell=document.createElement("td");
    const panel=document.createElement("div"), inner=document.createElement("div"), facts=document.createElement("dl");
    row.className="market-detail-row";
    row.dataset.isinDetailRow="";
    cell.colSpan=Array.from(owner.cells).filter(cell=>!cell.hidden).length;
    panel.className="market-detail-panel";
    panel.id="market-detail-"+isin;
    inner.className="market-detail-inner";
    facts.className="market-detail-facts";
    panel.append(inner);
    inner.append(facts);
    cell.append(panel);
    row.append(cell);
    const volume=detailFact(facts,"Tagesvolumen","Wird geladen …");
    volume.setAttribute("role","status");
    const quote=euroQuote(storedQuotes.get(isin));
    const request=new AbortController();
    let shown=null,pressureKey,loading=false,volumeView=null;
    const captured=detailFact(facts,"Kurs erfasst","");
    const detail={isin,owner,row,panel,request,captured,sourceHost:volume};
    detail.refreshSource=()=>{
      const asset=store.registeredAssets.get(isin),local=storedQuotes.get(isin);
      const shown=newerReference(asset,local,marketNow(store))||local;
      paintSource(detail,quoteOrigin(shown,asset?.archive),volumeView);
    };
    detail.refreshSource();
    if(owner.parentElement?.dataset.impulse!==undefined){
      detail.impulse=detailFact(facts,"Kursimpuls","");
      detail.impulse.className="impulse-windows";
      paintImpulse(owner.querySelector(".market-impulse"),impulse(quote,marketNow(store)),detail.impulse);
    }
    if(owner.parentElement?.dataset.pressure!==undefined){
      detail.pressure=detailFact(facts,"Handelsdruck","");
      paintPressure(detail.pressure,store.ratings.get(isin),true);
    }
    if(dbRegistry){
      detail.actions=document.createElement("div");
      detail.actions.className="market-tracking-actions";
      detail.actions.setAttribute("role","group");
      detail.actions.setAttribute("aria-label","Beobachtung verwalten");
      inner.append(detail.actions);
      paintTracking(detail);
    }
    store.portfolioOpen=false;
    trendBalance?.setAttribute("aria-pressed","false");
    store.openDetail=detail;
    contributions.markOpenContribution();
    paintFocus();
    const button=owner.querySelector("[data-isin-details-toggle]");
    button?.setAttribute("aria-expanded","true");
    button?.setAttribute("aria-controls",panel.id);
    owner.after(row);
    animateDetail(detail,true);
    let baseVolume,profileKey,shownDay;
    const flow=volumeSwitch(volume.parentNode.firstElementChild,request.signal,()=>{
      if(baseVolume)drawVolume(baseVolume,false);
    });
    const tickVolumeTime=()=>{
      if(document.hidden || store.openDetail!==detail)return;
      const now=marketNow(store);
      if(baseVolume && shownDay!==todayInBerlin(now)){
        drawVolume(baseVolume,false);
        return;
      }
      volumeView?.updateTime(now);
    };
    const volumeTimer=setInterval(tickVolumeTime,15000);
    request.signal.addEventListener("abort",()=>{
      clearInterval(volumeTimer);
      volumeView?.dispose();
    },{once:true});
    document.addEventListener("visibilitychange",tickVolumeTime,{signal:request.signal});
    function drawVolume(data,initial){
      baseVolume=data;
      const hk=store.registeredAssets.get(isin)?.hkProfiles;
      profileKey=JSON.stringify(hk);
      shownDay=todayInBerlin(marketNow(store));
      const current=data.daily_volume?.session_date===shownDay?data.daily_volume:null;
      volumeView=paintVenueVolume({...data,daily_volume:current,nasdaq_monthly:initial?data.nasdaq_monthly:null,
        hk:hk?.today===shownDay?hk:null},facts,volume,volumeView,flow());
      detail.refreshSource();
      tickVolumeTime();
    }
    detail.refreshProfiles=()=>{
      if(baseVolume&&profileKey!==JSON.stringify(store.registeredAssets.get(isin)?.hkProfiles))
        drawVolume(baseVolume,false);
    };
    const flowVersion=item=>JSON.stringify([item?.pressureView?.until,item?.rating?.until,item?.recentFlows,item?.rating?.pressureVenues]);
    async function readVolume(initial=false) {
      if(loading || store.openDetail!==detail)return;
      loading=true;
      const version=flowVersion(store.ratings.get(isin));
      try {
        const response=await fetch("api/market.php?view=detail&isin="+encodeURIComponent(isin),{
          credentials:"same-origin",cache:"no-store",signal:AbortSignal.any([request.signal,AbortSignal.timeout(6000)]),
          headers:{Accept:"application/json"}
        });
        if(!response.ok)throw Error("MARKET_DETAIL");
        const data=await response.json();
        if(data.status!=="ok"||data.isin!==isin)throw Error("MARKET_DETAIL");
        if(store.openDetail!==detail)return;
        if(initial){
          detail.fundamentals=data.fundamentals??null;
          paintFocusFacts(detail,euroQuote(storedQuotes.get(isin)));
        }
        drawVolume(data,initial);
        pressureKey=version;
        shown=data.daily_volume?.pieces??null;
        const item=store.ratings.get(isin);
        if (!detail.comparison && data.daily_volume && item?.markets) {
          detail.comparison=detailFact(facts,"Volumenvergleich","");
          paintComparison(detail.comparison,item);
        }
      }catch{
        if(initial && store.openDetail===detail){
          volume.textContent="Abruf fehlgeschlagen";
          detail.sourceKey=null;
          detail.refreshSource();
          if(detail.fundamentals===undefined){detail.fundamentals=null;paintFocusFacts(detail,euroQuote(storedQuotes.get(isin)));}
        }
      } finally {
        loading=false;
      }
    }
    detail.refreshVolume=item=>{
      if(!item || item.error || document.hidden)return;
      const pieces=item.noSession?null:item.pieces;
      if((item.noSession || Number.isFinite(pieces)) &&
        (pieces!==shown || (flow() && pressureKey!==flowVersion(item)) ||
         (baseVolume?.daily_volume && baseVolume.daily_volume.session_date!==todayInBerlin(marketNow(store)))))void readVolume();
    };
    reorder();
    // Reveal the three summary panels only on explicit opening, never on a refresh.
    window.scrollTo({top:0,behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
    await readVolume(true);
  }

  return { toggleDetail, closeDetail };
}

module.exports = { createDetails };
