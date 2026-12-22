"use strict";

const { displayable } = require("./readState");

const { focusPercent } = require("./format");

const preference="m2.depot.contributions.unit";
const euroFormat=new Intl.NumberFormat("de-DE",{minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:"exceptZero"});
const euroSuffix=" €";

function createContributions({ store, root, scope, listeners }) {
  const { registeredAssets } = store;
  const contributions=root.querySelector("[data-depot-contributions]");
  const plot=contributions?.querySelector(".contributions-plot");
  const totals=contributions?.querySelector(".contributions-totals");
  const loss=totals?.querySelector('[data-total="loss"]');
  const gain=totals?.querySelector('[data-total="gain"]');
  const contributionDetail=contributions?.querySelector(".contributions-detail");
  const contributionHeading=contributions?.querySelector("h2");
  const contributionUnit=contributions?.querySelector(".contributions-heading span");
  const chooser=contributions?.querySelector(".contributions-switch");
  const controls=Array.from(chooser?.querySelectorAll("[data-contribution-unit]")??[]);
  let preferred="eur";
  try{if(window.localStorage.getItem(preference)==="points")preferred="points";}catch{}
  for(const control of controls){
    control.addEventListener("click",()=>{
      const unit=control.dataset.contributionUnit;
      if(unit===preferred)return;
      preferred=unit;
      try{window.localStorage.setItem(preference,unit);}catch{}
      paintContributions(store.displayNames);
    },listeners);
  }
  const weightFormat=new Intl.NumberFormat("de-DE",{style:"percent",maximumFractionDigits:2});
  const pointFormat=new Intl.NumberFormat("de-DE",{minimumFractionDigits:3,maximumFractionDigits:3,signDisplay:"exceptZero"});
  const contributionButtons=new Map();
  let selectedContribution=null;

  function paintTotals(entries,watched,euro){
    if(!totals)return;
    totals.hidden=watched || !entries.length;
    if(totals.hidden)return;
    let negative=0,positive=0,hasValue=false,estimatedLoss=false,estimatedGain=false;
    for(const [,position] of entries){
      const value=euro?position.daily_eur:position.contribution;
      if(!Number.isFinite(value))continue;
      hasValue=true;
      // Euro rows are already rounded to cents. Keep weights unrounded until display.
      const amount=euro?Math.round(value*100):value*100;
      if(amount<0){
        negative+=amount;
        estimatedLoss ||= !!position.estimated;
      }else if(amount>0){
        positive+=amount;
        estimatedGain ||= !!position.estimated;
      }
    }
    const format=(sum,estimated)=>!hasValue?"—":(estimated?"≈ ":"")+
      (euro?euroFormat.format(sum/100)+euroSuffix:pointFormat.format(sum)+" Pp.");
    loss.textContent=format(negative,estimatedLoss);
    gain.textContent=format(positive,estimatedGain);
  }

  function showContribution(isin){
    contributionButtons.get(selectedContribution)?.setAttribute("aria-pressed","false");
    selectedContribution=isin;
    const button=contributionButtons.get(isin);
    if(!button)return;
    button.setAttribute("aria-pressed","true");
  }
  function markOpenContribution(){
    const button=contributionButtons.get(store.openDetail?.isin);
    if(!button || button.hasAttribute("aria-current"))return;
    button.setAttribute("aria-current","true");
    showContribution(store.openDetail.isin);
  }
  plot?.addEventListener("click",event=>{
    const button=event.target.closest("button[data-isin]");
    if(button)showContribution(button.dataset.isin);
  },listeners);

  let displayedContributionMode;
  let switchingContributions=false;
  let switchAnimation;
  scope.signal.addEventListener("abort",()=>switchAnimation?.cancel(),{once:true});

  async function animateContributionPhase(frames,duration){
    switchAnimation=plot.animate(frames,{duration,easing:"ease-in-out",fill:"both"});
    try {
      await switchAnimation.finished;
    }finally{
      switchAnimation.cancel();
      switchAnimation=null;
    }
  }

  async function switchContributions(){
    switchingContributions=true;
    const spread={"--contribution-reveal":"1"};
    const folded={"--contribution-reveal":"0"};
    try {
      plot.dataset.switchPhase="move";
      await animateContributionPhase([spread,folded],1350);
      if(scope.signal.aborted)return;
      const oldHeight=plot.getBoundingClientRect().height;
      plot.dataset.switchPhase="resize";
      // Apply the most recent filter and quotes at the point where both lists are invisible.
      displayedContributionMode=store.watchFilter==="watch";
      renderContributions(store.displayNames,displayedContributionMode);
      const newHeight=plot.getBoundingClientRect().height;
      if(Math.abs(oldHeight-newHeight)>0.5){
        await animateContributionPhase([{height:oldHeight+"px"},{height:newHeight+"px"}],300);
      }
      if(scope.signal.aborted)return;
      plot.dataset.switchPhase="move";
      await animateContributionPhase([folded,spread],1350);
    }catch(error){
      if(error.name!=="AbortError")throw error;
    }finally{
      delete plot.dataset.switchPhase;
      switchingContributions=false;
      if(!scope.signal.aborted)paintContributions(store.displayNames);
    }
  }

  function paintContributions(names){
    if(!plot || switchingContributions)return;
    const watched=store.watchFilter==="watch";
    if(displayedContributionMode!==undefined && watched!==displayedContributionMode
        && plot.childElementCount && typeof plot.animate==="function"
        && !document.hidden && !window.matchMedia("(prefers-reduced-motion: reduce)").matches){
      void switchContributions();
      return;
    }
    displayedContributionMode=watched;
    renderContributions(names,watched);
  }

  let lastContributions,lastUnit;
  function renderContributions(names,watched){
    const day=displayable(store)?store.portfolioDay:null;
    const selectable=!watched && day?.euro_available===true && !!chooser;
    const euro=selectable && preferred==="eur";
    const mode=watched?"watch":euro?"eur":"points";
    const entries=watched
      ?[...registeredAssets.values()].filter(asset=>asset.tracking==="watch")
        .map(({isin})=>[isin,{contribution:day?.watch_returns?.[isin]}])
      :Object.entries(day?.positions??{});
    // A poll can change the age of a quote without changing any contribution.
    const signature = JSON.stringify([mode,selectable,day?.total, day?.covered, entries.map(([isin, position]) =>
      [isin, names.get(isin), registeredAssets.get(isin)?.name, position.contribution, position.daily_return,
        position.weight,position.daily_eur,position.estimated])]);
    if (signature === lastContributions) return;
    const sameUnit=lastUnit===mode;
    lastUnit=mode;
    if(chooser)chooser.hidden=!selectable;
    for(const control of controls)control.setAttribute("aria-pressed",String(control.dataset.contributionUnit===preferred));
    plot.dataset.unit=mode;
    const shown=new Set(entries.map(([isin])=>isin));
    const title=watched?"Beobachtet heute":"Depotbeiträge heute";
    const partial=!watched && Number.isInteger(day?.covered) && day.covered<day.total;
    const coverage=partial?day.covered+"/"+day.total+" bewertet":"";
    const unit=watched?"in Prozent":selectable?coverage:(coverage?coverage+" · ":"")+"in Prozentpunkten";
    if(contributionHeading.textContent!==title)contributionHeading.textContent=title;
    if(contributionUnit.textContent!==unit)contributionUnit.textContent=unit;
    contributionUnit.hidden=!unit;
    contributionUnit.title=partial?"Nur bewertbare Positionen teilen sich 100 % Gewicht.":"";
    plot.setAttribute("aria-label",watched?"Tagesänderung je beobachtetem Wertpapier":
      euro?"Tagesbeitrag je Depotposition in Euro"+(partial?" · "+coverage:""):
      partial?"Tagesbeiträge der "+day.covered+" von "+day.total+" bewertbaren Positionen, zusammen 100 % Gewicht":"Gewichteter Tagesbeitrag je Depotposition");
    for(const [isin,button] of contributionButtons){
      if(shown.has(isin))continue;
      button.remove();
      contributionButtons.delete(isin);
    }
    contributionDetail.hidden=entries.length>0;
    paintTotals(entries,watched,euro);
    if(!entries.length){
      lastContributions = signature;
      contributionDetail.textContent=watched?"Keine beobachteten Wertpapiere.":day?.total===0?"Keine Depotpositionen.":"Depotbeiträge derzeit nicht verfügbar.";
      return;
    }
    const magnitude=Math.max(...entries.map(([,p])=>Math.abs(p.contribution??0)));
    // Both units have the same denominator across holdings. Keep relative arrow lengths on a unit change.
    const scale=2**Math.ceil(Math.log2(Math.max(0.125,magnitude*100)));
    let previous=null;
    for(const [isin,position] of entries){
      let button=contributionButtons.get(isin);
      if(!button){
        button=document.createElement("button");
        button.type="button";
        button.dataset.isin=isin;
        button.innerHTML='<span class="contribution-name"><b></b></span>'
          +'<span class="contribution-track" aria-hidden="true"><i class="contribution-stem"></i>'
          +'<i class="contribution-tip"></i><small></small></span>';
        contributionButtons.set(isin,button);
      }
      const next=previous?previous.nextElementSibling:plot.firstElementChild;
      if(button!==next)plot.insertBefore(button,next);
      previous=button;
      const name=names.get(isin)||isin;
      const fullName=registeredAssets.get(isin)?.name||name;
      const points=Number.isFinite(position.contribution)?position.contribution*100:null;
      const euros=Number.isFinite(position.daily_eur)?position.daily_eur:null;
      const value=euro?euros:points;
      const amount=value===null?"—":watched?focusPercent.format(position.contribution):
        euro?(position.estimated?"≈ ":"")+euroFormat.format(euros)+euroSuffix:pointFormat.format(points);
      const numeric=button.querySelector("small");
      if(numeric.dataset.value!==amount){
        const old=numeric.dataset.value;
        const roll=sameUnit && window.MosaRollingNumber && amount!=="—" && old && old!=="—"
          && !(euro && (position.estimated || old.startsWith("≈")))
          && !document.hidden && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        if (roll && !watched && !switchingContributions) {
          // Scale inside the moving label so the arrow and its signed offset stay intact.
          const lens=document.createElement("span");
          lens.dataset.pointLens="";
          lens.addEventListener("animationend",event=>{
            if(event.target===lens && event.animationName==="market-lens-close") delete lens.dataset.pointLens;
          });
          if(euro){
            // The roller parses signed German numbers. Keep the currency out of the digit animation.
            window.MosaRollingNumber.number(lens,amount.slice(0,-euroSuffix.length),old.slice(0,-euroSuffix.length));
            lens.append(euroSuffix);
          }else window.MosaRollingNumber.number(lens,amount,old);
          numeric.replaceChildren(lens);
        } else if (roll) {
          numeric.replaceChildren();
          window.MosaRollingNumber.number(numeric,amount,old);
        } else numeric.textContent=amount;
        numeric.dataset.value=amount;
      }
      button.querySelector("b").textContent=name;
      button.dataset.direction=value===null?"missing":value>0?"up":value<0?"down":"flat";
      button.style.setProperty("--contribution-share",String(value?(points??0)/scale:0));
      const weight=Number.isFinite(position.weight)?" · Gewicht "+weightFormat.format(position.weight):"";
      const daily=Number.isFinite(position.daily_return)?"Kurs "+focusPercent.format(position.daily_return)+weight:"Tageskursänderung fehlt";
      const impact=value===null?"Depotbeitrag offen":euro?amount:amount+" Pp.";
      const label=watched?(points===null?"Tageskursänderung fehlt":amount)
        :(value===null||euro?impact:amount+" Prozentpunkte")+" · "+daily;
      const other=euro && points!==null?" · "+pointFormat.format(points)+" Pp.":
        !euro && euros!==null?" · "+euroFormat.format(euros)+euroSuffix:"";
      button.title=fullName+" · "+(watched?label:impact+other+" · "+daily+(position.estimated?" · Bestand geschätzt":""));
      button.setAttribute("aria-label",name+" · "+label);
      button.setAttribute("aria-pressed",String(isin===selectedContribution));
    }
    const strongest=entries.reduce((a,b)=>Math.abs(b[1].contribution??0)>Math.abs(a[1].contribution??0)?b:a);
    showContribution(contributionButtons.has(selectedContribution)?selectedContribution:strongest[0]);
    markOpenContribution();
    lastContributions = signature;
  }
  function clearCurrent(isin) {
    contributionButtons.get(isin)?.removeAttribute("aria-current");
  }

  return { paintContributions, markOpenContribution, clearCurrent };
}

module.exports = { createContributions };
