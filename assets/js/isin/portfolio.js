"use strict";

const { displayable } = require("./readState");

const { focusPercent, chartDate, weekDays } = require("./format");
const { createBalanceMeter } = require("./balanceMeter");

function createPortfolio({ store, trendBalance, listeners, paintFocus, loadStoredQuotes }) {
  const meter=createBalanceMeter(trendBalance,listeners?.signal);
  function portfolioRequestMode(){
    if(!store.portfolioOpen)return "";
    if(store.portfolioPeriod==="day")return "1";
    return store.portfolioHistory && store.portfolioHistory.key===store.portfolioDay?.history_key?"":"days";
  }
  trendBalance?.addEventListener("click",()=>{
    store.portfolioOpen=!store.portfolioOpen;
    if(store.portfolioOpen)store.portfolioPeriod="day";
    trendBalance.setAttribute("aria-pressed",String(store.portfolioOpen));
    paintFocus();
    if(store.portfolioOpen)loadStoredQuotes();
  },listeners);
  let previousSignature;
  function paintTrendBalance() {
    if(!trendBalance)return;
    const day=displayable(store)?store.portfolioDay:null;
    const available=Number.isFinite(day?.return);
    const balance=available?day.return:0;
    const value=available?focusPercent.format(balance):"—";
    const label=available?day.total+" Positionen":day?day.covered+" von "+day.total+" bewertbar":
      store.storedStatus==="loading"?"Wird geladen":"Daten fehlen";
    const signature=JSON.stringify([available,day?.date,day?.history_key,balance,label,value]);
    if(previousSignature===signature)return;
    previousSignature=signature;
    const change=meter.paint(available?{balance,value,date:day.date,key:day.history_key,asOf:store.marketClock?.asOf}:null);
    const hint="Depot heute · "+value+" · "+label+". Kursänderung gegenüber dem letzten gespeicherten Kurs vor heute, gewichtet mit dem Positionswert zum Vortageskurs. Es gilt der gespeicherte Bestand. Fehlt er, schätzt M2 die Stückzahl aus Gesamteinsatz und Ø Kaufpreis. Dynamische Skala bis ±5 %. Bis ±0,25 % entspricht ein Baustein 0,025 Prozentpunkten. Darüber wächst der Balken langsamer."+change;
    trendBalance.title=hint;
    trendBalance.setAttribute("aria-label",hint);
    trendBalance.dataset.direction=["down","neutral","up"][Math.sign(balance)+1];
    trendBalance.querySelector("strong").textContent=value;
    trendBalance.querySelector("small").textContent=label;
  }
  function paintPortfolioDays(body,note,node,scrollFromEnd){
    if(!displayable(store) || !store.portfolioHistory || store.portfolioHistory.key!==store.portfolioDay?.history_key){
      body.append(node("p","focus-note",store.storedStatus==="error"?"Tageswerte konnten nicht geladen werden.":"Tageswerte werden geladen …"));
      return;
    }
    const today=store.portfolioDay.date;
    const noon=date=>new Date(date+"T12:00:00Z");
    const values={...store.portfolioHistory.days};
    const weekday=noon(today).getUTCDay();
    if(weekday>=1 && weekday<=5 && Number.isFinite(store.portfolioDay.return))values[today]=store.portfolioDay.return;
    let dates=Object.keys(values).sort();
    if(store.portfolioPeriod==="five")dates=dates.slice(-5);
    if(store.portfolioPeriod==="week"){
      const monday=noon(today);
      monday.setUTCDate(monday.getUTCDate()-(weekday+6)%7);
      dates=weekDays.map((_,index)=>new Date(monday.getTime()+index*86400000).toISOString().slice(0,10));
    }
    if(!dates.length){
      body.append(node("p","focus-note","Für einen Tagesvergleich fehlen noch Kurse aller Positionen."));
      return;
    }
    const scale=dates.reduce((max,date)=>Math.max(max,Math.abs(values[date]??0)),0);
    const chart=node("ol","portfolio-days");
    chart.setAttribute("aria-label","Gewichtete Depotperformance je Handelstag");
    let incomplete=false;
    for(const [index,date] of dates.entries()){
      const value=values[date],available=Number.isFinite(value);
      const fullDate=chartDate.format(noon(date));
      const label=store.portfolioPeriod==="week" && (index===0 || index===4)?weekDays[index]:fullDate;
      const covered=date===today?store.portfolioDay.covered:store.portfolioHistory.coverage?.[date];
      const partial=!available && Number.isInteger(covered) && covered<store.portfolioDay.total;
      incomplete ||= partial;
      const text=available?focusPercent.format(value):partial?covered+"/"+store.portfolioDay.total:"—";
      const column=node("li","portfolio-day");
      column.title=fullDate+" · "+(available?text:partial?text+" Positionen bewertbar":"Kein Tageswert");
      const when=node("time","",label);
      when.dateTime=date;
      when.setAttribute("aria-label",fullDate);
      const plot=node("div","portfolio-day-plot");
      plot.setAttribute("aria-hidden","true");
      if(available){
        const bar=node("i","");
        bar.style.height=(scale?Math.abs(value)/scale*48:0)+"%";
        column.dataset.direction=value>0?"up":value<0?"down":"flat";
        plot.append(bar);
      }
      column.append(node("strong","",text),plot,when);
      chart.append(column);
    }
    body.append(chart);
    chart.scrollLeft=chart.scrollWidth-chart.clientWidth-scrollFromEnd;
    note.textContent="Je Position zählt der letzte gespeicherte Eurokurs des Tages über alle geeigneten Handelsplätze. Vergleich mit dem letzten Kurs vor Tagesbeginn, gewichtet mit heutigen Stückzahlen."+
      (incomplete?" Bei Lücken steht die Zahl der bewertbaren Positionen statt einer Rendite.":"");
    note.hidden=false;
  }

  return { portfolioRequestMode, paintTrendBalance, paintPortfolioDays };
}

module.exports = { createPortfolio };
