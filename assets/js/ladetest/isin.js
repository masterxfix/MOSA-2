import {volumeFactories} from "./marktdaten-volumen.js?v=2";

// Reads and changes to quick filters must never affect the regular market page.
const localStorage = {getItem:()=>null,setItem(){}};
const sessionStorage = localStorage;
Object.assign(factories,volumeFactories);

// Only decorate the functions in this bundle, before the row modules bind them.
// Avoid double counting when a timed helper calls another timed helper.
let sample=null, measuring=false;
function timed(key,fn) {
  return (...args)=>{
    if (!sample || measuring) return fn(...args);
    const start=performance.now();
    measuring=true;
    try {return fn(...args);}
    finally {sample[key]+=performance.now()-start;measuring=false;}
  };
}
for (const [source,fields] of [
  ["format",{prices:["fmtPrice","quoteTerms","displayUnit"],age:["age","date"]}],
  ["store",{prices:["dailyReturn"]}],
  ["cells",{prices:["paintPrice","paintNumericText"],charts:["paintHistory","paintTrend"],age:["paintAge"]}],
  ["impulse",{charts:["impulse","ringTrend","paintImpulse"]}],
  ["volume",{volume:["currentRating"],pressure:["paintPressure"]}]
]) {
  const exposed=require("./"+source);
  for(const [key,names] of Object.entries(fields))
    for(const name of names) exposed[name]=timed(key,exposed[name]);
}

const {createStore,applySnapshot}=require("./store");
const {createVolume}=require("./volume");
const {createRows}=require("./rows");
const {createFilters}=require("./filters");
const {createTable}=require("./table");
const {todayInBerlin}=require("./format");

export function snapshot(data,volume) {
  if (data?.status!=="ok" || !Array.isArray(data.registered) || !Array.isArray(data.items) ||
      !data.portfolio_day?.positions || !data.portfolio_day.watch_returns) throw Error("Kursdaten fehlen");
  const sessions=volume?.sessions;
  const store=createStore();
  applySnapshot(store,data,true);
  store.storedStatus="ok";
  const assets=store.registeredAssets;
  const compatible=Boolean(sessions && volume.status==="ok" && volume.group?.levels &&
    Object.keys(sessions).length===assets.size &&
    todayInBerlin(store.marketClock.asOf)===todayInBerlin(volume.as_of*1000) &&
    [...assets].every(([id,a])=>typeof sessions[id]==="boolean" &&
      (a.tracking!=="watch")===Object.hasOwn(volume.group.levels,id)));
  if(compatible)for(const [id,a] of assets) {
    a.has_session_volume=sessions[id];
    if(!sessions[id])store.ratings.set(id,{rating:null,noSession:true});
  }
  return {store,compatible};
}

export function paintTable(data,batch,scope) {
  const metrics={prices:0,charts:0,volume:0,pressure:0,age:0};
  sample=metrics;
  try {
    const {store,compatible}=snapshot(data,batch);
    const root=document.querySelector('[data-module="quotes"]');
    const listeners={signal:scope.signal};
    const context={store,root,scope,listeners,dbRegistry:true,marketView:root};
    const volume=createVolume({store});
    const ratings=timed("volume",volume.applyRatings)(compatible?batch:null);
    const complete=compatible && ratings.ok;
    let details,loading=false;
    const none=()=>{};
    function paint(){
      table.paint();
      const empty=root.querySelector('tr[data-isin-row="empty"] td');
      if(term && empty)empty.textContent="Kein Treffer für diese Suche.";
    }
    const closeDetail=()=>details?.closeDetail();
    const keys=[0,1,2,null,11,13,3,4,5,6,7,9,10,12];
    root.querySelectorAll(".observation-table th").forEach((heading,i)=>{
      if(keys[i]==null)return;
      const button=document.createElement("button");
      button.type="button";
      button.dataset.isinSort=String(keys[i]);
      button.append(heading.textContent,document.createElement("span"));
      heading.replaceChildren(button);
    });
    const filters=createFilters({...context,paint});
    const select=filters.filterTableRows;
    const search=root.querySelector("#isin-find");
    let term="";
    filters.filterTableRows=rows=>select(rows).filter(row=>{
      if(!term)return true;
      const asset=store.registeredAssets.get(row[4]);
      return [row[4],row[2][0],asset?.name].some(s=>s?.toLocaleLowerCase("de").includes(term));
    });
    const rowsView=createRows({...context,closeDetail,paintTracking:none,paintVolumeCell:timed("volume",volume.paintVolumeCell)});
    const table=createTable({...context,filters,rowsView,volumeLevels:volume.volumeLevels,
      paintFocus:none,paintContributions:none,paintTrendBalance:none});
    const body=root.querySelector("[data-isin-table]");
    search.addEventListener("input",()=>{
      closeDetail();
      term=search.value.trim().toLocaleLowerCase("de");
      paint();
    },listeners);
    for(const filter of root.querySelectorAll("[data-watch-filter]"))
      filter.addEventListener("click",closeDetail,{...listeners,capture:true});
    body.addEventListener("click",async event=>{
      const row=event.target.closest("tr[data-detail-isin]");
      if(!row || loading || (event.target.closest("button,a,input") && !event.target.closest("[data-isin-details-toggle]")))return;
      loading=true;
      try{
        if(!details){
          const {createReadDetails}=await import("./marktdaten-isin-details.js?v=1");
          if(scope.signal.aborted || !row.isConnected)return;
          details=createReadDetails(require,{store,paint,root});
        }
        void details.toggleDetail(row);
      }catch{
        const note=root.querySelector("#table-note");
        note.textContent="Details derzeit nicht verfügbar.";
        note.hidden=false;
      }finally{loading=false;}
    },listeners);
    scope.signal.addEventListener("abort",()=>{closeDetail();rowsView.cancelRankAnimations();},{once:true});
    root.querySelector(".empty-rows").hidden=true;
    paint();
    if (!complete) {
      const note=root.querySelector("#table-note");
      note.hidden=false;
      note.textContent="Volumen und Handelsdruck unvollständig · Kursdaten verfügbar";
    }
    return {metrics,complete};
  } finally {sample=null;}
}
