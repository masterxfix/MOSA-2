(function () {
  "use strict";
  const KEY = "mosa2-isin-lookup-v1";
  // No client-side provider catalog: the MOSA core defines response scopes.
  const sourceKey = value => typeof value==="string" && /^[a-z][a-z0-9_]{2,63}$/.test(value);
  const typeLabels = Object.freeze({stock:"Aktie",etf:"ETF",fund:"Fonds",other:"Sonstiges",unknown:"Unbekannt"});
  const typeIcons = new Map([
    ["Aktie", ["stock", [
      ["path", {d:"M14 21H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v8M8 7h6M8 11h6M8 15h3"}],
      ["circle", {cx:"17", cy:"17", r:"3"}],
      ["path", {d:"m15 19-1 4 3-1 3 1-1-4"}],
    ]]],
    ["ETF", ["etf", [
      ["path", {d:"m12 3 10 5-10 5L2 8l10-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"}],
    ]]],
  ]);
  function paintInstrumentType(cell, label) {
    if (cell.textContent === label) return;
    const definition = typeIcons.get(label);
    if (!definition) {
      cell.textContent = label;
      return;
    }
    const [kind, shapes] = definition;
    const ns = "http://www.w3.org/2000/svg";
    const icon = document.createElementNS(ns, "svg");
    const iconAttributes = {
      viewBox:"0 0 24 24", fill:"none", stroke:"currentColor", "stroke-width":"1.7",
      "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true", focusable:"false",
    };
    for (const [name, value] of Object.entries(iconAttributes)) icon.setAttribute(name, value);
    for (const [tag, attributes] of shapes) {
      const shape = document.createElementNS(ns, tag);
      for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value);
      icon.append(shape);
    }
    const badge = document.createElement("span");
    badge.className = "market-type-badge market-type-badge--" + kind;
    const text = document.createElement("span");
    text.textContent = label;
    badge.append(icon, text);
    cell.replaceChildren(badge);
  }
  const confirmedTypes = new Set(["stock","etf","fund","other"]);
  const valid = value => typeof value === "string" && /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(value);
  // Reviewed MOSA variants, keyed by M2's canonical identifier rather than MOSA object IDs.
  const logoVariants = new Map([
    ["NO0010081235", ["Aktie", "logo", "light"]],
    ["DE0005936124", ["Aktie", "logo", "light"]],
    ["DE000A0JBPG2", ["Aktie", "logo", "light"]],
    ["IE00BMYDM794", ["ETF", "symbol", ""]],
  ]);
  function validLogoIsin(isin) {
    if (!valid(isin)) return false;
    const digits = isin.replace(/[A-Z]/g, letter => String(letter.charCodeAt(0) - 55));
    const sum = [...digits].reverse().reduce((total, digit, index) => {
      const value = Number(digit) * (index % 2 + 1);
      return total + Math.floor(value / 10) + value % 10;
    }, 0);
    return sum % 10 === 0;
  }
  function logoUrls(isin, type, clientId) {
    if (!clientId || !validLogoIsin(isin) || !["Aktie", "ETF"].includes(type)) return [];
    const [expectedType, preferred, theme] = logoVariants.get(isin) || [type, "icon", ""];
    if (expectedType !== type) return [];
    const path = `https://cdn.brandfetch.io/isin/${isin}/w/80/h/80${theme ? "/theme/" + theme : ""}`;
    return [...new Set([preferred, "icon", "symbol", "logo"])].map(variant =>
      `${path}/fallback/404/type/${variant}?c=${encodeURIComponent(clientId)}`);
  }
  const countryNames = new Intl.DisplayNames(["de"], {type:"region"});
  function instrumentCountryFlag(country) {
    if (country && /^[A-Z]{2}$/.test(country)) {
      const flag = document.createElement("img");
      const description = "Herkunftsland laut ISIN: " + countryNames.of(country);
      flag.width = 13;
      flag.height = 9;
      flag.className = "market-focus-country";
      flag.loading = "lazy";
      flag.decoding = "async";
      flag.alt = description;
      flag.title = description;
      flag.referrerPolicy = "no-referrer";
      flag.addEventListener("error", () => {
        const fallback = document.createElement("abbr");
        fallback.title = description;
        fallback.className = flag.className;
        fallback.textContent = country;
        flag.replaceWith(fallback);
      }, {once:true});
      flag.src = "https://flagcdn.com/w40/" + country.toLowerCase() + ".png";
      return flag;
    }
    return null;
  }
  function paintInstrument(cell, name, urls, watching=false) {
    const key = JSON.stringify([name, urls, watching]);
    if (cell.dataset.instrumentLogo === key) return;
    cell.dataset.instrumentLogo = key;
    const label = document.createElement("span");
    label.className = "market-instrument";
    const tile = document.createElement("span");
    tile.className = "market-instrument-logo";
    tile.setAttribute("aria-hidden", "true");
    const initial = document.createElement("span");
    initial.textContent = [...name][0]?.toLocaleUpperCase("de-DE") || "–";
    const title = document.createElement("span");
    title.textContent = name;
    tile.append(initial);
    label.append(tile, title);
    if(watching){
      const eye=document.createElement("span");
      eye.className="market-watch-eye";
      eye.title="Unter Beobachtung";
      eye.setAttribute("role","img");
      eye.setAttribute("aria-label",eye.title);
      label.append(eye);
    }
    cell.replaceChildren(label);
    if (!urls.length) return;
    const image = document.createElement("img");
    image.alt = "";
    image.width = image.height = 28;
    image.loading = "lazy";
    image.decoding = "async";
    image.referrerPolicy = "strict-origin";
    let attempt = 0;
    function fallback(index) {
      if (index !== attempt) return;
      attempt++;
      if (attempt < urls.length) image.src = urls[attempt];
      else image.remove();
    }
    image.addEventListener("error", () => fallback(attempt));
    image.addEventListener("load", async () => {
      const index = attempt;
      try {
        await image.decode();
        if (index === attempt && image.naturalWidth > 0) tile.classList.add("market-instrument-logo-ready");
      } catch {
        fallback(index);
      }
    });
    tile.append(image);
    image.src = urls[0];
  }
  const validQuote = (quote, isin) => Boolean(quote && quote.isin===isin && (quote.provider==="stored" || sourceKey(quote.provider))
    && typeof quote.price === "string" && /^\d+(?:\.\d{1,12})?$/.test(quote.price)
    && Number(quote.price)>0 && /^[A-Z]{3}$/.test(quote.currency)
    && typeof quote.market_at === "string" && Number.isFinite(Date.parse(quote.market_at))
    && typeof quote.captured_at === "string" && Date.parse(quote.market_at)<=Date.parse(quote.captured_at));
  let manualOwner = null, currentView = null;
  function mount(root) {
  const forms = [...root.querySelectorAll("[data-isin-form]")];
  if (!forms.length) return {dispose() {}};
  const scope = new AbortController();
  const listeners = {signal:scope.signal};
  let logoClientId = null;
  if ([...root.querySelectorAll("[data-isin-table]")].some(table => table.dataset.isinLogos !== undefined)) {
    fetch("api/instrument_logo_config.php", {signal:scope.signal})
      .then(response => response.ok ? response.json() : null)
      .then(config => {
        const clientId = config?.client_id;
        if (typeof clientId !== "string" || !/^[A-Za-z0-9_-]{6,200}$/.test(clientId)) return;
        logoClientId = clientId;
        paint();
      })
      .catch(() => { /* Keep initials when logo configuration is unavailable. */ });
  }
  const storedQuotes = new Map();
  const registeredAssets = new Map();
  let displayNames = new Map();
  const volumeFormat = new Intl.NumberFormat("de-DE", {maximumFractionDigits:8});
  const storedRoot=root===document ? document.querySelector("[data-isin-stored-quotes]") : root;
  const marketView=root.querySelector("[data-isin-market-view]");
  const dbRegistry=marketView?.dataset.marketRegistry!==undefined;
  const confirmDialog=root.querySelector("[data-isin-db-confirm]");
  const countdownLabel=root.querySelector("[data-isin-next-check]");
  const observationCount=root.querySelector("[data-observation-count]");
  let pendingDelete=null;
  const READ_INTERVAL=30000;
  const STORED_URL=marketView?"api/market.php?view=registered":"api/market.php?view=best";
  let portfolioDay=null, portfolioOpen=false, portfolioPeriod="day", portfolioHistory=null;
  let storedStatus="loading", storedRead=null, nextStoredAt=null, storedTimer=null, storedStopped=false, readCount=0;
  let countdownTimer=null;
  let cancelRead = null;
  let openDetail=null;
  function restore() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || "[]");
      if (!Array.isArray(saved)) return [];
      const seen = new Set();
      return saved.filter(entry => {
        if (!entry || !valid(entry.isin) || seen.has(entry.isin)) return false;
        seen.add(entry.isin);return true;
      }).slice(0,30).map(entry => ({isin:entry.isin,
        name:typeof entry.name === "string" && entry.name.length <= 160 ? entry.name : null,
        instrument_type:confirmedTypes.has(entry.instrument_type)?entry.instrument_type:"unknown",
        instrument_type_source:typeof entry.instrument_type_source === "string" && entry.instrument_type_source.length <= 80 ? entry.instrument_type_source : null,
        instrument_type_verified_at:typeof entry.instrument_type_verified_at === "string" && entry.instrument_type_verified_at.length <= 80 ? entry.instrument_type_verified_at : null,
        quotes:Array.isArray(entry.quotes)?entry.quotes.filter(q => validQuote(q,entry.isin)).slice(0,6):[],
        errors:Array.isArray(entry.errors)?entry.errors.filter(e=>e && (e.provider==="all" || sourceKey(e.provider)) && typeof e.code==="string")
          .slice(0,12).map(e=>({...e,source:typeof e.source==="string"&&e.source.length<=160?e.source:null})):[]}));
    } catch {return [];}
  }
  let entries = restore(), busy = Boolean(manualOwner);
  const save = () => {try {
    if (entries.length) localStorage.setItem(KEY, JSON.stringify(entries));
    else localStorage.removeItem(KEY);
  } catch { /* Browser storage is optional. */ }};
  const priceFormat=new Intl.NumberFormat("de-DE",{minimumFractionDigits:2,maximumFractionDigits:10});
  const dateFormat=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",dateStyle:"short",timeStyle:"medium"});
  const clockFormat=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",timeStyle:"medium"});
  const berlinDay=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Berlin",year:"numeric",month:"2-digit",day:"2-digit"});
  const fmtPrice = p => {
    const num=Number(p);
    return typeof p==="string" && /^\d+(?:\.\d{1,12})?$/.test(p) && Number.isFinite(num)
      ? priceFormat.format(num) : "—";
  };
  function date(value) {
    const stamp=Date.parse(value);
    if(!Number.isFinite(stamp))return "—";
    // The same calendar day in Berlin needs only the clock time.
    // Previous-day data still gets its date even at age 0 min around midnight.
    const sameBerlinDay=berlinDay.format(stamp)===berlinDay.format(Date.now());
    return (sameBerlinDay?clockFormat:dateFormat).format(stamp)+" Uhr";
  }
  function old(quote) {
    const stamp=Date.parse(quote.market_at);
    return Boolean(quote.refresh_failed_at) || (quote.provider==="stored" && storedStatus==="error")
      || !Number.isFinite(stamp) || Date.now()-stamp>1800000;
  }
  function availableQuotes(entry) {
    return [...entry.quotes, storedQuotes.get(entry.isin)].filter(quote=>validQuote(quote,entry.isin));
  }
  function best(entry) {
    return availableQuotes(entry).sort((a,b)=>compareTimestamp(b.market_at,a.market_at)
      || compareTimestamp(b.captured_at,a.captured_at))[0] || null;
  }
  function compareTimestamp(a,b) {
    const fraction=value=>Number((value.match(/\.(\d{4,6})Z$/)?.[1]||"").padEnd(6,"0").slice(3));
    return Date.parse(a)-Date.parse(b) || fraction(a)-fraction(b);
  }
  function updateQuote(previous, record) {
    if (!previous || compareTimestamp(record.market_at,previous.market_at)>0) return record;
    const {refresh_failed_at, ...retained}=previous;
    return {...retained, unchanged:true};
  }
  const tabVisible=()=>!document.hidden;
  // One lightweight display clock. It reads the scheduler's exact monotonic
  // deadline; it never starts an additional network request.
  function showCountdown() {
    if(!countdownLabel || scope.signal.aborted)return;
    let label;
    if(storedStopped)label="Automatische Aktualisierung angehalten";
    else if(storedRead)label="Daten werden aktualisiert …";
    else if(!tabVisible())label="Automatische Aktualisierung pausiert (Tab inaktiv)";
    else if(busy)label="Automatische Aktualisierung pausiert";
    else if(nextStoredAt===null)label="Automatische Aktualisierung startet …";
    else {
      const remaining=Math.max(0,Math.ceil((nextStoredAt-performance.now())/1000));
      label=remaining>0?"Nächste automatische Aktualisierung in "+remaining+" s"
        :"Automatische Aktualisierung startet …";
    }
    if(countdownLabel.textContent!==label)countdownLabel.textContent=label;
  }
  function tickCountdown() {
    if(countdownTimer!==null){clearTimeout(countdownTimer);countdownTimer=null;}
    if(scope.signal.aborted || !marketView || !countdownLabel)return;
    showCountdown();
    if(!storedStopped && tabVisible() && !busy){
      countdownTimer=setTimeout(()=>{countdownTimer=null;tickCountdown();},1000);
    }
  }
  function scheduleStoredRead() {
    if(storedTimer!==null){clearTimeout(storedTimer);storedTimer=null;}
    if(scope.signal.aborted || !marketView || !storedRoot)return;
    const active=tabVisible();
    if(storedRoot.dataset.isinTabActive!==String(active))storedRoot.dataset.isinTabActive=String(active);
    tickCountdown();
    if(storedStopped || !active || busy || storedRead)return;
    storedTimer=setTimeout(()=>{
      storedTimer=null;
      loadStoredQuotes();
    },nextStoredAt===null?0:Math.max(0,nextStoredAt-performance.now()));
  }
  const volumeLevels={low:"Niedrig",normal:"Normal",high:"Erhöht"};
  const ratings=new Map();
  let assessingVolume=false;
  function paintVolumeCell(cell,isin){
    const item=ratings.get(isin),rating=item?.rating;
    const value=volumeLevels[rating?.level]??(item?.error?"Fehler":item?"\u2014":"L\u00e4dt ...");
    const hint=rating ? rating.percent+" % des Durchschnitts · "+rating.days+" Vergleichstag(e) bis "+rating.until+
      " Uhr · "+rating.venues.join(", ")+" · Normal: 80–120 %" :
      item?.error?"Volumenvergleich derzeit nicht verfügbar":item?"Keine vergleichbaren Volumendaten":"Volumenvergleich wird geladen";
    const arrows={buy_strong:["↑","starker Kaufdruck"],buy:["↗","Kaufdruck"],balanced:["→","ausgeglichen"],
      sell:["↘","Verkaufsdruck"],sell_strong:["↓","starker Verkaufsdruck"]};
    const pressure=rating?.pressure,arrow=arrows[pressure?.level];
    const display=arrow?value+" "+arrow[0]:value;
    if(cell.textContent!==display)cell.textContent=display;
    cell.dataset.volumeLevel=rating?.level??"unknown";
    cell.title=hint+(arrow?" · Geschätzt: "+arrow[1]+" · "+pressure.count+" Abschlüsse, "+pressure.covered+" % des Volumens":
      rating?" · Handelsrichtung: zu wenige zuordenbare Abschlüsse":"");
    cell.setAttribute("aria-label",arrow?value+" · Geschätzte Handelsrichtung: "+arrow[1]:value);
  }
  async function refreshVolumeRatings(){
    if(assessingVolume || !root.querySelector("[data-volume-rating]") || !tabVisible())return;
    assessingVolume=true;
    try{
      for(const [isin,asset] of registeredAssets){
        if(scope.signal.aborted || !tabVisible())break;
        const period=Math.floor(Date.now()/900000);
        if(asset.has_session_volume===false)continue;
        const previous=ratings.get(isin);
        if(previous?.period===period && !previous.noSession && !previous.error)continue;
        try{
          const response=await fetch("api/market.php?view=volume_rating&isin="+encodeURIComponent(isin),{
            credentials:"same-origin",cache:"no-store",signal:AbortSignal.any([scope.signal,AbortSignal.timeout(8000)])});
          if(!response.ok)throw Error("volume_rating");
          const data=await response.json();
          if(data.status!=="ok" || data.isin!==isin)throw Error("volume_rating");
          ratings.set(isin,{period,rating:data.rating});
        }catch{
          if(scope.signal.aborted)break;
          ratings.set(isin,{period,error:true});
        }
        if(sortColumn===10)paint();
        else {
          for(const row of root.querySelectorAll(`[data-volume-rating] [data-isin-row="${isin}:main"]`)){
            paintVolumeCell(row.cells[10],isin);
          }
          paintFocus();
        }
      }
    }finally{assessingVolume=false;if(!scope.signal.aborted)paint();}
  }
  function portfolioRequestMode(){
    if(!portfolioOpen)return "";
    if(portfolioPeriod==="day")return "1";
    return portfolioHistory && portfolioHistory.key===portfolioDay?.history_key?"":"days";
  }
  function loadStoredQuotes() {
    if(scope.signal.aborted || !storedRoot || storedRead || storedStopped || busy
      || (marketView && !tabVisible()))return;
    const firstRead=nextStoredAt===null;
    nextStoredAt=performance.now()+READ_INTERVAL;
    // MOSA's chart pattern: one same-origin read at a time, separate from provider lookups.
    const started=performance.now();
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
    cancelRead=()=>{clearTimeout(timer);controller.abort();};
    storedRead=Promise.resolve().then(async()=>{
      let httpStatus=0;
      const mode=portfolioRequestMode();
      try {
        const url=mode?STORED_URL+"&portfolio_chart="+mode:STORED_URL;
        const response=await fetch(url,{credentials:"same-origin",cache:"no-store",
          signal:controller.signal,headers:{Accept:"application/json"}});
        httpStatus=response.status;
        if(httpStatus===401 || httpStatus===403)storedStopped=true;
        if(!response.ok)throw Error("MARKET_READ");
        const result=await response.json();
        if(result.status!=="ok" || !Array.isArray(result.items) || (marketView && !Array.isArray(result.registered)))throw Error("MARKET_READ");
        const fresh=new Map();
        for(const item of result.items) {
          if(!item || !["stored","stale"].includes(item.status) || !valid(item.isin))continue;
          const utc=value=>typeof value==="string"?value.replace(" ","T"):"";
          const source=item.venue?.toLowerCase().startsWith(item.source?.toLowerCase())?item.venue:item.source+" · "+item.venue;
          const quote={...item,source,provider:"stored",captured_at:utc(item.observed_at),market_at:utc(item.market_at)};
          if (!validQuote(quote,item.isin)) continue;
          const previous = storedQuotes.get(item.isin);
          quote.direction = "neutral";
          if (previous && previous.currency === quote.currency
              && (previous.unit || previous.currency) === (quote.unit || quote.currency)) {
            if (fmtPrice(previous.price) !== fmtPrice(quote.price)) {
              quote.direction = Number(quote.price) > Number(previous.price) ? "up" : "down";
            } else if (previous.market_at === quote.market_at && previous.captured_at === quote.captured_at
                && previous.source === quote.source && previous.quote_type === quote.quote_type) {
              quote.direction = previous.direction;
            }
          }
          fresh.set(item.isin,quote);
        }
        registeredAssets.clear();
        const period=Math.floor(Date.now()/900000);
        for(const asset of result.registered || []) {
          if(!asset || !valid(asset.isin) || typeof asset.name!=="string" || !asset.name.trim())continue;
          // Known before rendering. Avoid building the whole table again on days without volume.
          if(asset.has_session_volume===false)ratings.set(asset.isin,{period,rating:null,noSession:true});
          else if(ratings.get(asset.isin)?.noSession)ratings.delete(asset.isin);
          const instrument_type=({equity:"stock",etf:"etf",fund:"fund",other:"other"})[asset.asset_class] || "unknown";
          registeredAssets.set(asset.isin,{isin:asset.isin,name:asset.name,instrument_type,quotes:[],tracking:asset.tracking,has_session_volume:asset.has_session_volume,isin_country:asset.isin_country,reference_venue:asset.reference_venue,listingHints:result.listing_hints?.[asset.isin]});
        }
        storedQuotes.clear();
        for(const [isin,quote] of fresh)storedQuotes.set(isin,quote);
        portfolioDay=result.portfolio_day;
        if(portfolioDay?.days)portfolioHistory={key:portfolioDay.history_key,days:portfolioDay.days};
        storedStatus="ok";
      } catch { storedStatus="error"; }
      finally {
        clearTimeout(timer);
        cancelRead=null;
        storedRead=null;
        if(scope.signal.aborted)return;
        if(marketView){
          // Local timings distinguish background requests from initial page readiness.
          storedRoot.dataset.isinReadCount=String(++readCount);
          storedRoot.dataset.isinReadStartedMs=String(Math.round(started));
          storedRoot.dataset.isinReadDurationMs=String(Math.round(performance.now()-started));
          storedRoot.dataset.isinReadHttp=String(httpStatus);
        }
        paint({refreshContributions:true});
        if(firstRead && marketView)storedRoot.dataset.isinFirstRenderMs=String(Math.round(performance.now()));
        scheduleStoredRead();
        const wanted=portfolioRequestMode();
        if(storedStatus==="ok" && wanted && wanted!==mode)loadStoredQuotes();
        if(storedStatus==="ok" && [...registeredAssets.values()].some(asset=>asset.has_session_volume!==false)){
          await refreshVolumeRatings();
        }
        if(firstRead)requestAnimationFrame(()=>requestAnimationFrame(()=>{
          if(scope.signal.aborted)return;
          storedRoot.dataset.dataReadyMs=String(Math.round(performance.now()));
          storedRoot.dataset.dataSuccess=String(storedStatus==="ok");
        }));
      }
    });
    tickCountdown();
    return storedRead;
  }
  function age(quote) {
    const stamp=Date.parse(quote.market_at);
    return Number.isFinite(stamp) ? String(Math.max(0,Math.round((Date.now()-stamp)/60000)))+" Min." : "—";
  }
  function typeLabel(entry) {return typeLabels[entry.instrument_type] || typeLabels.unknown;}
  // Display-only abbreviation. ISIN and the full provider name remain untouched.
  function shortName(entry) {
    const full=typeof entry.name==="string" && entry.name.trim()?entry.name.trim():entry.isin;
    if(entry.instrument_type==="stock"){
      const company=full.replace(/\s+(?:(?:bearer|registered|reg\.)\s+shares?|(?:Inhaber|Namens)[-\s]?Aktien)\b.*$/iu,"")
        .replace(/\s+(?:Cl\.\s*|Class\s+)[A-Z]\d*\.?$/iu,"")
        .replace(/(?:[,\s]+(?:SE\s*&\s*Co\.?\s+KGaA|Co\.?,?\s+(?:Ltd\.?|Limited)|Corporation|Corp\.?|Incorporated|Inc\.?|Limited|Ltd\.?|PLC|PBC|AG|SE|ASA))+$/iu,"")
        .trim();
      return company || full;
    }
    if(entry.instrument_type!=="etf" && entry.instrument_type!=="fund")return full;
    const acc=/\b(?:acc|accumulating|accumulation|thesaurierend)\b/iu.test(full);
    const dist=/\b(?:dist|distributing|distribution|ausschüttend)\b/iu.test(full);
    const variant=acc?" (Acc)":dist?" (Dist)":"";
    const core=full.replace(/\s+(?:UCITS\s+)?ETF\b.*$/iu,"")
      .replace(/\s+UCITS\b.*$/iu,"")
      .replace(/\s*[\s(,-]*(?:Acc|Dist)\)?\s*$/iu,"")
      .replace(/[\s,\-–—]+$/u,"").trim();
    if(core.length<5 || core===entry.isin)return full;
    return core+variant;
  }
  function listNames(entries){
    const names=new Map(), seen=new Set(), duplicates=new Set();
    for(const entry of entries){
      const name=shortName(entry);
      names.set(entry.isin,name);
      const key=name.toLocaleLowerCase("de-DE");
      if(seen.has(key))duplicates.add(key);
      seen.add(key);
    }
    for(const [isin,name] of names){
      if(duplicates.has(name.toLocaleLowerCase("de-DE")))names.set(isin,name+" · "+isin);
    }
    return names;
  }
  const headings=["Wertpapier","Typ","Kurs",marketView?"Geld / Brief":"Währung / Einheit",marketView?"Kurstrend":"Quelle / Handelsplatz","Marktzeit","Kursverlauf","Datenalter","ISIN","Status"];
  const sortButtons = [...root.querySelectorAll("[data-isin-sort]")];
  const sortCollator = new Intl.Collator("de-DE", {numeric:true, sensitivity:"base"});
  let sortColumn = null;
  let sortDirection = 1;
  function courseTrend(quote) {
    const points = quote?.history;
    if (!Array.isArray(points) || points.length < 2) return null;
    const first = Number(points[0][1]), last = Number(points[points.length - 1][1]);
    return first > 0 && last > 0 ? Math.sign(last - first) : null;
  }
  function paintTrend(cell, quote) {
    const trend = courseTrend(quote);
    const label = trend === null ? "Zu wenige Kursdaten" : ["Bärisch","Neutral","Bullisch"][trend + 1];
    if (cell.dataset.trend === label) return;
    cell.dataset.trend = label;
    cell.title = "Angezeigter Kursverlauf · " + label;
    cell.setAttribute("aria-label", cell.title);
    cell.textContent = trend === null ? "—" : label;
    if (trend === null) return;
    const arrow = document.createElement("span");
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = ["↘", "→", "↗"][trend + 1];
    cell.append(arrow);
  }
  function sortValue(values, quote) {
    switch (sortColumn) {
      case 10: return ({Niedrig:0,Normal:1,Erhöht:2})[values[10]]??null;
      case 2: return quote ? Number(quote.price) : null;
      case 4: return marketView ? courseTrend(quote) : values[4];
      case 5: return quote?.market_at ?? null;
      case 6: {
        const points = quote?.history;
        return points?.length >= 2 && Number(points[0][1]) > 0
          ? Number(points[points.length - 1][1]) / Number(points[0][1]) - 1 : null;
      }
      case 7: return quote?.market_at ?? null;
      default: return values[sortColumn] === "—" ? null : values[sortColumn];
    }
  }
  function compareSortValues(a, b) {
    if (a === null) return b === null ? 0 : 1;
    if (b === null) return -1;
    if ((marketView && sortColumn === 4) || sortColumn === 2 || sortColumn === 6 || sortColumn === 10) return sortDirection * (a - b);
    if (sortColumn >= 5 && sortColumn <= 7)
      return sortDirection * (sortColumn === 7 ? compareTimestamp(b, a) : compareTimestamp(a, b));
    return sortDirection * sortCollator.compare(a, b);
  }
  function updateSortHeaders() {
    for (const headerButton of sortButtons) {
      const heading = headerButton.parentNode;
      if (Number(headerButton.dataset.isinSort) === sortColumn)
        heading.setAttribute("aria-sort", sortDirection === 1 ? "ascending" : "descending");
      else heading.removeAttribute("aria-sort");
    }
  }
  const filterButtons = [...root.querySelectorAll("[data-watch-filter]")];
  const filterKey = "m2-market-watch-filter";
  let watchFilter = "all";
  try {
    const saved = sessionStorage.getItem(filterKey);
    if (filterButtons.some(button => button.dataset.watchFilter === saved)) watchFilter = saved;
  } catch { /* The filter also works without session storage. */ }
  for (const button of filterButtons) button.addEventListener("click", () => {
    if (watchFilter === button.dataset.watchFilter) return;
    watchFilter = button.dataset.watchFilter;
    try { sessionStorage.setItem(filterKey, watchFilter); } catch { /* Keep the in-memory choice. */ }
    paint({refreshContributions:true});
  }, listeners);

  function filterTableRows(rows) {
    if (!filterButtons.length) return rows;
    const groups = {all: rows, watch: [], other: []};
    for (const row of rows) {
      const group = registeredAssets.get(row[4])?.tracking === "watch" ? "watch" : "other";
      groups[group].push(row);
    }
    for (const button of filterButtons) {
      const key = button.dataset.watchFilter;
      const active = String(key === watchFilter);
      if (button.getAttribute("aria-pressed") !== active) button.setAttribute("aria-pressed", active);
      const count = button.querySelector("small");
      const label = rows.length || storedStatus === "ok" ? String(groups[key].length)
        : storedStatus === "loading" ? "…" : "—";
      if (count.textContent !== label) count.textContent = label;
    }
    return groups[watchFilter];
  }
  const sortKey = "m2-market-table-sort";
  try {
    const saved = JSON.parse(sessionStorage.getItem(sortKey));
    if (saved && sortButtons.some(button => Number(button.dataset.isinSort) === saved.column)
        && [1, -1].includes(saved.direction)) {
      sortColumn = saved.column;
      sortDirection = saved.direction;
      updateSortHeaders();
    }
  } catch { /* Session storage may be unavailable. */ }
  for (const button of sortButtons) button.addEventListener("click", () => {
    const column = Number(button.dataset.isinSort);
    sortDirection = sortColumn === column ? -sortDirection : 1;
    sortColumn = column;
    updateSortHeaders();
    try { sessionStorage.setItem(sortKey, JSON.stringify({column, direction: sortDirection})); }
    catch { /* Sorting remains available without storage. */ }
    paint();
  }, listeners);
  const displayUnit = unit => unit === "EUR" ? "€" : unit;
  const spreadPercentFormat = new Intl.NumberFormat("de-DE",{maximumFractionDigits:2});
  function quoteTerms(quote, fallback) {
    if (!quote) return fallback;
    const bid = fmtPrice(quote.bid), ask = fmtPrice(quote.ask);
    const hasBid = bid !== "—" && Number(quote.bid) > 0;
    const hasAsk = ask !== "—" && Number(quote.ask) > 0;
    if (!hasBid && !hasAsk) return fallback;
    const unit = displayUnit(quote.unit || quote.currency);
    const sides = [];
    if (hasBid) sides.push("Geld " + bid);
    if (hasAsk) sides.push("Brief " + ask);
    const firstLine = (unit === "€" ? "" : fallback.split(" · ")[0] + " · ") + sides.join(" / ");
    if (!hasBid || !hasAsk || Number(quote.ask) < Number(quote.bid)) return firstLine;
    const spread = Number(quote.ask) - Number(quote.bid);
    const mid = (Number(quote.ask) + Number(quote.bid)) / 2;
    const percent = spread / mid * 100;
    const relative = percent > 0 && percent < 0.005 ? "< 0,01" : spreadPercentFormat.format(percent);
    return firstLine + "\nSpread " + priceFormat.format(spread) + (unit === "€" ? "" : " " + unit) + " · " + relative + " %";
  }
  function paintNumericText(cell, label, unit) {
    const previous = cell.textContent;
    const sameUnit = cell.dataset.numericUnit === unit;
    cell.dataset.numericUnit = unit;
    if (previous === label) return;
    // Keep numbers associated with their labels when a bid, ask or spread disappears.
    const token = /([+-]?[0-9][0-9.]*(?:,[0-9]+)?)/g;
    const parts = label.split(token), old = previous.split(token);
    if (!window.MosaRollingNumber || !sameUnit || parts.length !== old.length || parts.some((part, i) => i % 2 === 0 && part !== old[i])) {
      cell.textContent = label;
      return;
    }
    cell.replaceChildren();
    parts.forEach((part, i) => {
      if (i % 2) window.MosaRollingNumber.number(cell, part, old[i]);
      else if (part) cell.append(document.createTextNode(part));
    });
  }
  function paintPrice(cell, value, direction) {
    if (cell.dataset.priceLabel === value) return;
    const previous = cell.dataset.priceLabel || "";
    const [oldAmount, oldUnit] = previous.split(" ");
    const [oldWhole, oldFraction = ""] = oldAmount.split(",");
    cell.dataset.priceLabel = value;
    if (value === "—") {
      cell.textContent = value;
      cell.setAttribute("aria-label", value);
      return;
    }
    const split = value.indexOf(" ");
    const [whole, fraction] = value.slice(0, split).split(",");
    const amount = document.createElement("span");
    amount.className = "market-amount";
    amount.setAttribute("aria-hidden", "true");
    const integer = document.createElement("span");
    const roll = oldUnit === value.slice(split + 1) && (direction === "up" || direction === "down") ? direction : "";
    const decimals = document.createElement("sup");
    if (roll && window.MosaRollingNumber && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      amount.dataset.priceLens = "";
      amount.addEventListener("animationend", event => {
        if (event.target === amount && event.animationName === "market-lens-close") {
          delete amount.dataset.priceLens;
        }
      });
      window.MosaRollingNumber.digits(integer, whole, oldWhole, roll, true);
      window.MosaRollingNumber.digits(decimals, fraction, oldFraction, roll, false);
    } else {
      integer.textContent = whole;
      decimals.textContent = fraction;
    }
    const unit = document.createElement("small");
    unit.textContent = value.slice(split + 1);
    amount.append(integer, decimals, unit);
    cell.setAttribute("aria-label", value);
    cell.replaceChildren(amount);
  }
  function paintHistory(cell, points) {
    const signature = JSON.stringify(points || []);
    if (cell.dataset.history === signature) return;
    cell.dataset.history = signature;
    if (!points || points.length < 2) {
      cell.textContent = "—";
      cell.title = "Zu wenige gespeicherte Kurse";
      return;
    }
    const prices = points.map(point => Number(point[1]));
    const low = Math.min(...prices), high = Math.max(...prices);
    const first = points[0][0], last = points[points.length - 1][0];
    const coords = points.map(([time], i) => [
      last === first ? 2 + 60 * i / (points.length - 1) : 2 + 60 * (time - first) / (last - first),
      high === low ? 12 : 22 - 20 * (prices[i] - low) / (high - low)
    ]);
    const element = name => document.createElementNS("http://www.w3.org/2000/svg", name);
    const svg = element("svg");
    svg.setAttribute("width", "64");
    svg.setAttribute("height", "24");
    svg.setAttribute("viewBox", "0 0 64 24");
    const line = element("polyline");
    line.setAttribute("points", coords.map(pair => pair.map(value => value.toFixed(2)).join(",")).join(" "));
    line.setAttribute("fill", "none");
    line.setAttribute("stroke", "currentColor");
    line.setAttribute("stroke-width", "1.25");
    const dot = element("circle");
    dot.setAttribute("cx", "62");
    dot.setAttribute("cy", coords[coords.length - 1][1]);
    dot.setAttribute("r", "1.8");
    dot.setAttribute("fill", prices.at(-1) > prices[0] ? "#52d397" : prices.at(-1) < prices[0] ? "#ff858d" : "currentColor");
    cell.title = points.length + " gespeicherte Kurse · " + date(new Date(first * 1000).toISOString())
      + " – " + date(new Date(last * 1000).toISOString()) + " · " + fmtPrice(points[0][1]) + " → " + fmtPrice(points.at(-1)[1]);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", cell.title);
    svg.append(line, dot);
    cell.replaceChildren(svg);
  }
  const focus=root.querySelector("[data-market-focus]");
  const factsPanel=root.querySelector("[data-focus-facts]");
  const trendBalance=root.querySelector("[data-trend-balance]");
  const contributions=root.querySelector("[data-depot-contributions]");
  const plot=contributions?.querySelector(".contributions-plot");
  const contributionDetail=contributions?.querySelector(".contributions-detail");
  const contributionHeading=contributions?.querySelector("h2");
  const contributionUnit=contributions?.querySelector(".contributions-heading span");
  const pointFormat=new Intl.NumberFormat("de-DE",{minimumFractionDigits:3,maximumFractionDigits:3,signDisplay:"exceptZero"});
  const contributionButtons=new Map();
  let selectedContribution=null;

  function showContribution(isin){
    contributionButtons.get(selectedContribution)?.setAttribute("aria-pressed","false");
    selectedContribution=isin;
    const button=contributionButtons.get(isin);
    if(!button)return;
    button.setAttribute("aria-pressed","true");
  }
  function markOpenContribution(){
    const button=contributionButtons.get(openDetail?.isin);
    if(!button || button.hasAttribute("aria-current"))return;
    button.setAttribute("aria-current","true");
    showContribution(openDetail.isin);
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
      displayedContributionMode=watchFilter==="watch";
      renderContributions(displayNames,displayedContributionMode);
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
      if(!scope.signal.aborted)paintContributions(displayNames);
    }
  }

  function paintContributions(names){
    if(!plot || switchingContributions)return;
    const watched=watchFilter==="watch";
    if(displayedContributionMode!==undefined && watched!==displayedContributionMode
        && plot.childElementCount && typeof plot.animate==="function"
        && !document.hidden && !window.matchMedia("(prefers-reduced-motion: reduce)").matches){
      void switchContributions();
      return;
    }
    displayedContributionMode=watched;
    renderContributions(names,watched);
  }

  function renderContributions(names,watched){
    const day=storedStatus==="ok"?portfolioDay:null;
    const entries=watched
      ?[...registeredAssets.values()].filter(asset=>asset.tracking==="watch")
        .map(({isin})=>[isin,{contribution:day?.watch_returns?.[isin]}])
      :Object.entries(day?.positions??{});
    const shown=new Set(entries.map(([isin])=>isin));
    const title=watched?"Beobachtet heute":"Depotbeiträge heute",unit=watched?"in Prozent":"in Prozentpunkten";
    if(contributionHeading.textContent!==title)contributionHeading.textContent=title;
    contributionHeading.classList.toggle("eyebrow",watched);
    if(contributionUnit.textContent!==unit)contributionUnit.textContent=unit;
    plot.setAttribute("aria-label",watched?"Tagesänderung je beobachtetem Wertpapier":"Gewichteter Tagesbeitrag je Depotposition");
    for(const [isin,button] of contributionButtons){
      if(shown.has(isin))continue;
      button.remove();
      contributionButtons.delete(isin);
    }
    contributionDetail.hidden=entries.length>0;
    if(!entries.length){
      contributionDetail.textContent=watched?"Keine beobachteten Wertpapiere.":day?.total===0?"Keine Depotpositionen.":"Depotbeiträge derzeit nicht verfügbar.";
      return;
    }
    const magnitude=Math.max(...entries.map(([,p])=>Math.abs(p.contribution??0)));
    // A shared symmetric scale in percentage points, stable between power-of-two bounds.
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
      const amount=points===null?"—":watched?focusPercent.format(position.contribution):pointFormat.format(points);
      const numeric=button.querySelector("small");
      if(numeric.dataset.value!==amount){
        const old=numeric.dataset.value;
        numeric.replaceChildren();
        if(window.MosaRollingNumber && amount!=="—" && old && old!=="—")window.MosaRollingNumber.number(numeric,amount,old);
        else numeric.textContent=amount;
        numeric.dataset.value=amount;
      }
      button.querySelector("b").textContent=name;
      button.dataset.direction=points===null?"missing":points>0?"up":points<0?"down":"flat";
      button.style.setProperty("--contribution-share",String((points??0)/scale));
      const daily=Number.isFinite(position.daily_return)?"Kurs "+focusPercent.format(position.daily_return):"Tageskursänderung fehlt";
      const impact=points===null?"Depotbeitrag offen":amount+" Pp.";
      const label=watched?(points===null?"Tageskursänderung fehlt":amount)
        :(points===null?impact:amount+" Prozentpunkte")+" · "+daily;
      button.title=fullName+" · "+(watched?label:impact+" · "+daily);
      button.setAttribute("aria-label",name+" · "+label);
      button.setAttribute("aria-pressed",String(isin===selectedContribution));
    }
    const strongest=entries.reduce((a,b)=>Math.abs(b[1].contribution??0)>Math.abs(a[1].contribution??0)?b:a);
    showContribution(contributionButtons.has(selectedContribution)?selectedContribution:strongest[0]);
    markOpenContribution();
  }
  trendBalance?.addEventListener("click",()=>{
    portfolioOpen=!portfolioOpen;
    if(portfolioOpen)portfolioPeriod="day";
    trendBalance.setAttribute("aria-pressed",String(portfolioOpen));
    paintFocus();
    if(portfolioOpen)loadStoredQuotes();
  },listeners);
  function paintTrendBalance() {
    if(!trendBalance)return;
    const day=storedStatus==="ok"?portfolioDay:null;
    const available=Number.isFinite(day?.return);
    const balance=available?day.return:0;
    const value=available?focusPercent.format(balance):"—";
    const label=available?day.total+" Positionen":day?day.covered+" von "+day.total+" bewertbar":
      storedStatus==="loading"?"Wird geladen":"Daten fehlen";
    const hint="Depot heute · "+value+" · "+label+". Kursänderung gegenüber dem letzten gespeicherten Kurs vor heute, gewichtet mit dem Positionswert zum Vortageskurs. Stückzahl aus Gesamteinsatz und Ø Kaufpreis. Balkenskala ±5 %.";
    trendBalance.title=hint;
    trendBalance.setAttribute("aria-label",hint);
    trendBalance.dataset.direction=["down","neutral","up"][Math.sign(balance)+1];
    trendBalance.style.setProperty("--trend-width",Math.min(1,Math.abs(balance)/0.05)*50+"%");
    trendBalance.querySelector("strong").textContent=value;
    trendBalance.querySelector("small").textContent=label;
  }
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
    const status=detail.fundamentals===null?"Kennzahlen zurzeit nicht verfügbar.":detail.fundamentals===undefined?"Kennzahlen werden geladen …":"";
    factsStatus.hidden=!status;
    if(factsStatus.textContent!==status)factsStatus.textContent=status;
    let position=0;
    const fmt=(n,d=2)=>Number(n).toLocaleString("de-DE",{maximumFractionDigits:d});
    const money=(n,c)=>fmt(n,4)+" "+(c==="EUR"?"€":c);
    const cap=(n,c)=>fmt(n/1e6)+" Mio. "+(c==="EUR"?"€":c);
    const shortDate=d=>d.slice(0,10).split("-").reverse().join(".");
    function tile(label,value,fact,extra="",change=null){
      let tile=factTiles.get(label);
      if(!tile){
        const box=document.createElement("div"),term=document.createElement("dt"),val=document.createElement("dd");
        term.textContent=label;
        box.append(term,val);
        tile={box,val};
        factTiles.set(label,tile);
      }
      const {box,val}=tile;
      const next=factsGrid.children[position++];
      if(box!==next)factsGrid.insertBefore(box,next??null);
      const formatted=Number.isFinite(change)?focusPercent.format(change):"";
      const signature=JSON.stringify([value,formatted,fact?.date,fact?.source,fact?.url,extra]);
      if(tile.signature===signature)return;
      tile.signature=signature;
      val.textContent=value??"—";
      delete val.dataset.direction;
      if(formatted){
        const comparison=document.createElement("span");
        comparison.className="focus-purchase-change";
        comparison.textContent=formatted;
        comparison.title="Letzter Kurs gegenüber dem Ø Kaufpreis";
        val.append(" ",comparison);
        if(formatted!==focusPercent.format(0))val.dataset.direction=change>0?"up":"down";
      }
      tile.source?.remove();
      if(fact){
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
    }else if(typeLabel(registeredAssets.get(detail.isin)??{})==="ETF"){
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
      const fxFits=fx&&fx.currency===equity?.currency&&currency==="EUR"&&
        Date.parse(fx.market_at.replace(" ","T"))<=Date.parse(quote?.market_at?.replace(" ","T"))&&ageDays(fx)<=7;
      const rate=currency===equity?.currency?1:fxFits?Number(fx.value):null;
      const book=currentCap!==null&&usable(equity)&&Number(equity.value)>0&&rate?currentCap*rate/Number(equity.value):null;
      tile("KBV",book!==null?fmt(book):facts.price_to_book?fmt(facts.price_to_book.value):null,
        book!==null?equity:facts.price_to_book,book!==null?[quoteNote,"Aktienzahl "+shortDate(shares.date),rate!==1?"EZB "+shortDate(fx.date)+" · "+fmt(rate,5):""].filter(Boolean).join(" · "):"");
    }
    const quantity=facts.position_quantity;
    tile("Bestand",quantity?fmt(quantity.value,6)+" Stück":null,quantity);
    if(!facts.fund_accumulating && typeLabel(registeredAssets.get(detail.isin)??{})!=="ETF")tile("PH2",null);
    const purchase = facts.position_average_purchase;
    const purchasePrice=Number(purchase?.value);
    const currentPrice=Number(quote?.price);
    const purchaseChange=purchase?.currency && purchase.currency===quote?.currency &&
      Number.isFinite(purchasePrice) && purchasePrice>0 && Number.isFinite(currentPrice) && currentPrice>0
      ? (currentPrice-purchasePrice)/purchasePrice : null;
    tile("Ø Kaufpreis",purchase?money(purchase.value,purchase.currency):null,purchase,"",purchaseChange);
    const invested = facts.position_total_invested;
    if (invested) {
      const total = Number(invested.value).toLocaleString("de-DE", {style:"currency", currency:invested.currency});
      tile("Gesamteinsatz",total,invested);
    }
    while(factsGrid.children.length>position)factsGrid.lastElementChild.remove();
  }
  let focusSignature="";
  let chartPeriod="day", chartRequest=null;
  const chartDate=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",day:"2-digit",month:"2-digit",year:"2-digit"});
  function loadChart(isin,quote){
    const key=[isin,quote.market_at,quote.source,quote.unit].join("|");
    if(chartRequest?.key===key)return;
    const request={key,ranges:null,error:false};
    chartRequest=request;
    fetch("api/market.php?view=chart&isin="+encodeURIComponent(isin),{
      cache:"no-store",signal:AbortSignal.any([scope.signal,AbortSignal.timeout(8000)])
    }).then(async response=>{
      if(!response.ok)throw Error();
      const data=await response.json();
      if(data.isin!==isin || !data.ranges)throw Error();
      request.ranges=data.ranges;
    }).catch(()=>{request.error=true;}).finally(()=>{
      if(chartRequest===request && !scope.signal.aborted)paintFocus();
    });
  }
  const focusPercent=new Intl.NumberFormat("de-DE",{style:"percent",maximumFractionDigits:2,signDisplay:"exceptZero"});
  const axisClock=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",hour:"2-digit",minute:"2-digit"});
  const weekDays=["Montag","Dienstag","Mittwoch","Donnerstag","Freitag"];
  const berlinWeekday=new Intl.DateTimeFormat("de-DE",{timeZone:"Europe/Berlin",weekday:"long"});
  function mondayStart(seconds){
    const stamp=seconds*1000;
    const dayIndex=weekDays.indexOf(berlinWeekday.format(stamp));
    const [hour,minute]=axisClock.format(stamp).split(":").map(Number);
    return Math.floor(seconds/60)*60-(dayIndex*1440+hour*60+minute)*60;
  }
  function paintPortfolioDays(body,note,node,scrollFromEnd){
    if(storedStatus!=="ok" || !portfolioHistory || portfolioHistory.key!==portfolioDay?.history_key){
      body.append(node("p","focus-note",storedStatus==="error"?"Tageswerte konnten nicht geladen werden.":"Tageswerte werden geladen …"));
      return;
    }
    const today=portfolioDay.date;
    const noon=date=>new Date(date+"T12:00:00Z");
    const values={...portfolioHistory.days};
    const weekday=noon(today).getUTCDay();
    if(weekday>=1 && weekday<=5 && Number.isFinite(portfolioDay.return))values[today]=portfolioDay.return;
    let dates=Object.keys(values).sort();
    if(portfolioPeriod==="five")dates=dates.slice(-5);
    if(portfolioPeriod==="week"){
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
    for(const [index,date] of dates.entries()){
      const value=values[date],available=Number.isFinite(value);
      const fullDate=chartDate.format(noon(date));
      const label=portfolioPeriod==="week" && (index===0 || index===4)?weekDays[index]:fullDate;
      const text=available?focusPercent.format(value):"—";
      const column=node("li","portfolio-day");
      column.title=fullDate+" · "+(available?text:"Kein Tageswert");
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
    note.textContent="Je Handelstag gegenüber dem letzten gespeicherten Vortageskurs, mit heutigen Stückzahlen gewichtet.";
    note.hidden=false;
  }
  function paintFocus(){
    if(!focus)return;
    const isin=openDetail?.isin;
    for (const panel of root.querySelectorAll("[data-hide-with-instrument]")) panel.hidden=Boolean(isin);
    const country=registeredAssets.get(isin)?.isin_country;
    const quote=storedQuotes.get(isin);
    const rating=ratings.get(isin)?.rating;
    const counts={high:0,normal:0,low:0,unknown:0,pending:0,error:0};
    if(!isin)for(const code of registeredAssets.keys()){
      const item=ratings.get(code);
      counts[item?.rating?.level??(item?.error?"error":item?"unknown":"pending")]++;
    }
    const asset=registeredAssets.get(isin);
    const fullName=asset?.name||quote?.name||isin;
    const name=displayNames.get(isin)??fullName;
    const logos=asset?logoUrls(isin,typeLabel(asset),logoClientId):[];
    if(isin && quote)loadChart(isin,quote);
    else chartRequest=null;
    const range=chartRequest?.ranges?.[chartPeriod];
    const period=portfolioOpen?portfolioPeriod:chartPeriod;
    const multipleDays=portfolioOpen && period!=="day";
    const signature=JSON.stringify([portfolioOpen,portfolioOpen && [portfolioDay,storedStatus],period,range?.count,chartRequest?.error,isin,name,fullName,logos,country,quote?.price,quote?.history,quote?.unit,quote?.currency,quote?.source,quote?.market_at,rating,counts,openDetail?.fundamentals]);
    if(signature===focusSignature)return;
    focusSignature=signature;
    paintFocusFacts(openDetail,quote);
    const node=(tag,cls,text)=>{
      const item=document.createElement(tag);
      item.className=cls;
      if(text!=null)item.textContent=text;
      return item;
    };
    const body=focus.querySelector("[data-focus-body]");
    const oldDays=body.querySelector(".portfolio-days");
    const scrollFromEnd=oldDays?oldDays.scrollWidth-oldDays.clientWidth-oldDays.scrollLeft:0;
    const note=focus.querySelector("[data-focus-note]");
    note.hidden=Boolean(isin) || portfolioOpen;
    const heading=focus.querySelector("h1");
    heading.title=isin && name!==fullName?fullName:"";
    if(isin){
      paintInstrument(heading,name,logos);
    }else{
      delete heading.dataset.instrumentLogo;
      heading.textContent=multipleDays?"Depot im Tagesvergleich":portfolioOpen?"Depot heute":"Volumen im Vergleich";
    }
    const caption=focus.querySelector("[data-focus-caption]");
    const captionText=isin?"Kursverlauf · "+isin:multipleDays?"Tagesperformance · "+({"five":"5 Tage","week":"1 Woche","all":"Gesamt"})[period]:portfolioOpen?"Tagesperformance · 5 Minuten":"Handelsvolumen · Übersicht";
    const captionKey=JSON.stringify([captionText,country]);
    if(caption.dataset.captionKey!==captionKey){
      caption.dataset.captionKey=captionKey;
      caption.textContent=captionText;
      const flag=instrumentCountryFlag(country);
      if(flag)caption.append(flag);
    }
    const focusMode=isin ? "instrument:"+isin : portfolioOpen && !multipleDays ? "portfolio-day" : "";
    if(!focusMode || body.dataset.focusMode!==focusMode) body.replaceChildren();
    body.dataset.focusMode=focusMode;
    let controls=focus.querySelector("[data-chart-periods]");
    if((isin || portfolioOpen) && !controls){
      controls=node("div","watch-filter");
      controls.style.marginBlockStart=".65rem";
      controls.dataset.chartPeriods="";
      controls.setAttribute("role","group");
      controls.setAttribute("aria-label","Chartzeitraum");
      for(const [key,label,title] of [["day","1 Tag","Letzter Tag mit Kursen"],["five","5 Tage","Letzte fünf Tage mit Kursen"],["week","1 Woche","Montag bis Freitag der letzten Kurswoche"],["all","Ges.","Gesamter gespeicherter Zeitraum"]]){
        const button=node("button","",label);
        button.type="button";
        button.title=title;
        button.dataset.period=key;
        button.addEventListener("click",()=>{
          if(portfolioOpen){
            portfolioPeriod=key;
            if(portfolioRequestMode())loadStoredQuotes();
          }else{
            chartPeriod=key;
            if(chartRequest?.error)chartRequest=null;
          }
          paintFocus();
        },listeners);
        controls.append(button);
      }
      note.after(controls);
    }
    if(!isin && !portfolioOpen)controls?.remove();
    else for(const button of controls.children)button.setAttribute("aria-pressed",String(button.dataset.period===period));
    if(multipleDays){
      paintPortfolioDays(body,note,node,scrollFromEnd);
      return;
    }
    if(!isin && !portfolioOpen){
      const bar=node("div","focus-bar"),legend=node("div","focus-legend");
      for(const [key,label] of [["high","Erhöht"],["normal","Normal"],["low","Niedrig"],["unknown","Ohne Vergleich"],["pending","L\u00e4dt"],["error","Fehler"]]){
        const count=counts[key];
        if(!count && (key==="pending" || key==="error"))continue;
        if(count){
          const segment=node("i","focus-"+key);
          segment.style.flexGrow=String(count);
          bar.append(segment);
        }
        const item=node("span","");
        item.append(node("i","focus-"+key),node("strong","",String(count))," "+label);
        legend.append(item);
      }
      body.append(bar,legend);
      note.textContent="Öffne eine Wertpapierzeile für den Kursverlauf.";
      return;
    }
    const unit=portfolioOpen?"%":quote?displayUnit(quote.unit||quote.currency):"";
    let stats=body.querySelector(".focus-stats");
    if(!stats){
      stats=node("div","focus-stats");
      body.append(stats);
    }
    let metricIndex=0;
    const metric=(label,value)=>{
      let pair=stats.children[metricIndex++];
      if(!pair){
        pair=node("div","focus-metric");
        stats.append(pair);
      }
      if(pair.firstElementChild?.textContent!==label){
        pair.replaceChildren(node("small","",label),node("strong",""));
        pair.removeAttribute("title");
        delete pair.dataset.direction;
      }
      paintNumericText(pair.lastElementChild,value,unit);
      return pair;
    };
    if(portfolioOpen)metric("Tagesperformance",Number.isFinite(portfolioDay?.return)?focusPercent.format(portfolioDay.return):"—");
    else metric("Letzter Kurs",quote?fmtPrice(quote.price)+" "+unit:"—");
    const points=portfolioOpen?(storedStatus==="ok" && portfolioDay?.points || []):range?.points || (chartPeriod==="day" ? quote?.history || [] : []);
    if(points.length>=2){
      const prices=points.map(point=>Number(point[1]));
      const low=Math.min(...prices),high=Math.max(...prices);
      const start=points[0][0],end=points.at(-1)[0];
      if(!portfolioOpen){
        const change=(prices.at(-1)-prices[0])/prices[0];
        const formattedChange=focusPercent.format(change);
        const performanceMetric=metric("Performance",formattedChange);
        if(formattedChange!==focusPercent.format(0))performanceMetric.dataset.direction=change>0?"up":"down";
        else delete performanceMetric.dataset.direction;
      }
      metric("Tief / Hoch",portfolioOpen?focusPercent.format(low/100)+" / "+focusPercent.format(high/100):priceFormat.format(low)+" / "+priceFormat.format(high)+" "+unit);
      const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
      svg.setAttribute("viewBox","0 0 640 100");
      svg.setAttribute("preserveAspectRatio","none");
      svg.setAttribute("role","img");
      svg.setAttribute("aria-label",portfolioOpen?"Gewichtete Depot-Tagesperformance in Prozent, Berliner Zeit":"Verlauf aus "+points.length+" gespeicherten Kursen · "+unit+" · Zeit in Berlin");
      const previousChart=body.querySelector(".focus-chart");
      const chart=previousChart || node("div","focus-chart");
      const priceAxis=chart.querySelector(".focus-price-axis") || node("div","focus-price-axis");
      // Tick labels sit at the centres of five equal rows, or in the middle for a flat price.
      const levels=high===low?[0.5]:[0,0.25,0.5,0.75,1];
      const plotY=fraction=>10+80*fraction;
      const precision=high===low?null:Math.max(2,Math.min(12,1-Math.floor(Math.log10((high-low)/4))));
      const tickPrice=precision===null?priceFormat:new Intl.NumberFormat("de-DE",{
        minimumFractionDigits:precision,maximumFractionDigits:precision
      });
      if(priceAxis.children.length!==levels.length){
        priceAxis.replaceChildren(...levels.map(()=>node("span","")));
      }
      for(const [index,fraction] of levels.entries()){
        const price=high-(high-low)*fraction;
        paintNumericText(priceAxis.children[index],tickPrice.format(price),unit);
        const guide=document.createElementNS(svg.namespaceURI,"line");
        guide.setAttribute("x1","0");guide.setAttribute("x2","640");
        guide.setAttribute("y1",plotY(fraction));guide.setAttribute("y2",plotY(fraction));
        guide.setAttribute("vector-effect","non-scaling-stroke");
        svg.append(guide);
      }
      const reference=portfolioOpen?portfolioDay?.ny_reference:null;
      if(reference && reference>=start && reference<=end && end>start){
        const marker=document.createElementNS(svg.namespaceURI,"line");
        const x=String(640*(reference-start)/(end-start));
        marker.setAttribute("x1",x);marker.setAttribute("x2",x);
        marker.setAttribute("y1","0");marker.setAttribute("y2","100");
        marker.setAttribute("stroke-dasharray","3 3");
        marker.style.stroke="var(--accent)";
        svg.append(marker);
      }
      const weekly=!portfolioOpen && chartPeriod==="week";
      const monday=weekly?mondayStart(start):0;
      const coords=points.map(([t],i)=>{
        const x=end>start?(t-start)/(end-start):i/(points.length-1);
        const y=high>low?(high-prices[i])/(high-low):0.5;
        return (640*x).toFixed(2)+" "+plotY(y).toFixed(2);
      });
      const line=document.createElementNS(svg.namespaceURI,"path");
      line.setAttribute("d","M"+coords.join(" L"));
      line.setAttribute("vector-effect","non-scaling-stroke");
      const area=line.cloneNode();
      area.setAttribute("d",line.getAttribute("d")+" L"+coords.at(-1).split(" ")[0]+" 100 H"+coords[0].split(" ")[0]+" Z");
      area.setAttribute("class","focus-area");
      svg.append(area,line);
      const axis=node("div","focus-axis");
      const intervals=Math.min(4,Math.max(1,Math.floor((end-start)/60)));
      const sameMinute=Math.floor(start/60)===Math.floor(end/60);
      if(weekly){
        for(const [index,day] of weekDays.entries()){
          const label=index===0 || index===weekDays.length-1
            ?day:chartDate.format((monday+(index+0.5)*86400)*1000);
          const tick=node("span","",label);
          tick.style.left=(10+20*index)+"%";
          tick.style.transform="translateX(-50%)";
          axis.append(tick);
        }
      }else for(let i=0;i<=(sameMinute?0:intervals);i++){
        const fraction=i/intervals;
        const tick=node("span","",(chartDate.format(start*1000)===chartDate.format(end*1000)?axisClock:chartDate).format((start+(end-start)*fraction)*1000));
        tick.style.left=(fraction*100)+"%";
        axis.append(tick);
      }
      if(previousChart){
        chart.firstElementChild.replaceWith(svg);
        chart.lastElementChild.replaceWith(axis);
      }else{
        body.querySelector(".focus-note")?.remove();
        chart.append(svg,priceAxis,axis);
        body.append(chart);
      }
    }else{
      body.querySelector(".focus-chart")?.remove();
      const missing=portfolioOpen && storedStatus==="ok" && !portfolioDay?.points?"Depotverlauf wird geladen …":"Für den Verlauf fehlen weitere Kurse.";
      if(!body.querySelector(".focus-note"))body.append(node("p","focus-note",missing));
    }
    if(rating){
      const relative=metric("Volumen bis "+rating.until,rating.percent+" % des Ø");
      relative.title="Vergleich mit "+rating.days+(rating.days===1?" Handelstag":" Handelstagen")+" bis zur gleichen Uhrzeit";

    }
    while(stats.children.length>metricIndex)stats.lastElementChild.remove();
  }
  function animateDetail(detail,expand) {
    const openFraction=detail.animation?.effect.getComputedTiming().progress??1;
    detail.animation?.cancel();
    if(window.matchMedia("(prefers-reduced-motion: reduce)").matches){
      if(!expand)detail.row.remove();
      return;
    }
    const fraction=expand?1:openFraction;
    const frames=[{gridTemplateRows:"0fr",opacity:0},{gridTemplateRows:fraction+"fr",opacity:fraction}];
    detail.animation=detail.panel.animate(expand?frames:frames.reverse(),{duration:expand?1000:180*fraction,easing:"ease-in-out",fill:expand?"none":"forwards"});
    if(!expand)detail.animation.finished.then(()=>detail.row.remove(),()=>detail.row.remove());
  }
  function closeDetail() {
    if(!openDetail)return;
    const detail=openDetail;
    openDetail=null;
    contributionButtons.get(detail.isin)?.removeAttribute("aria-current");
    paintFocus();
    detail.request.abort();
    const button=detail.owner.querySelector("[data-isin-details-toggle]");
    button?.setAttribute("aria-expanded","false");
    button?.removeAttribute("aria-controls");
    detail.panel.removeAttribute("id");
    animateDetail(detail,false);
  }
  function detailFact(container,label,value) {
    const item=document.createElement("div");
    const term=document.createElement("dt"), data=document.createElement("dd");
    term.textContent=label;
    data.textContent=value;
    item.append(term,data);
    container.append(item);
    return data;
  }
  // These official favicons have a flat backing colour. HKEX already supplies an alpha channel.
  const venueBackings={
    "euronext.ico":[255,255,255], "xetra.ico":[255,255,255],
    "frankfurt.ico":[1,0,154], "tradegate.png":[0,158,227]
  };
  function showVenueMark(image,backing){
    const canvas=document.createElement("canvas");
    canvas.width=image.naturalWidth;
    canvas.height=image.naturalHeight;
    canvas.setAttribute("aria-hidden","true");
    const ctx=canvas.getContext("2d");
    if(!ctx)return;
    ctx.drawImage(image,0,0);
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    const data=pixels.data;
    for(let i=0;i<data.length;i+=4){
      if(!data[i+3])continue;
      const distance=Math.max(...backing.map((bg,c)=>Math.abs(data[i+c]-bg)));
      // Suppress compression noise, then unmix the backing colour at antialiased edges.
      const alpha=Math.min(1,Math.max(0,(distance-26)/128));
      if(alpha>0)for(let c=0;c<3;c++)data[i+c]=backing[c]+(data[i+c]-backing[c])/alpha;
      data[i+3]=Math.round(data[i+3]*alpha);
    }
    ctx.putImageData(pixels,0,0);
    image.replaceWith(canvas);
  }
  function paintTracking(detail) {
    if(!detail.actions)return;
    const state=registeredAssets.get(detail.isin)?.tracking || "unset";
    if(detail.actions.dataset.tracking===state)return;
    detail.actions.dataset.tracking=state;
    detail.actions.replaceChildren();
    const button=(action,label)=>{
      const control=document.createElement("button");
      control.type="button";
      control.dataset.trackingAction=action;
      control.textContent=label;
      control.disabled=busy;
      detail.actions.append(control);
      return control;
    };
    if(state==="unset")button("watch","Beobachten");
    const depot=button(state==="portfolio"?"watch":"portfolio","Im Depot");
    depot.setAttribute("aria-pressed",String(state==="portfolio"));
    depot.title=state==="portfolio"?"Wieder als beobachtet markieren":"Als Depotposition markieren";
    button("archive","Beobachtung beenden").title="Erfassung stoppen und bisherige Daten aufbewahren";
  }
  async function toggleDetail(owner) {
    const isin=owner.dataset.detailIsin;
    if(openDetail?.isin===isin){closeDetail();return;}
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
    const quote=storedQuotes.get(isin);
    const bid=fmtPrice(quote?.bid),ask=fmtPrice(quote?.ask);
    if(bid!=="—"&&ask!=="—")detailFact(facts,"Geld / Brief",bid+" / "+ask+" "+displayUnit(quote.unit||quote.currency));
    if(quote?.captured_at)detailFact(facts,"Kurs erfasst",date(quote.captured_at));
    const request=new AbortController();
    const detail={isin,owner,row,panel,request};
    if(dbRegistry){
      detail.actions=document.createElement("div");
      detail.actions.className="market-tracking-actions";
      detail.actions.setAttribute("role","group");
      detail.actions.setAttribute("aria-label","Beobachtung verwalten");
      inner.append(detail.actions);
      paintTracking(detail);
    }
    portfolioOpen=false;
    trendBalance?.setAttribute("aria-pressed","false");
    openDetail=detail;
    markOpenContribution();
    paintFocus();
    const button=owner.querySelector("[data-isin-details-toggle]");
    button?.setAttribute("aria-expanded","true");
    button?.setAttribute("aria-controls",panel.id);
    owner.after(row);
    animateDetail(detail,true);
    try {
      const response=await fetch("api/market.php?view=detail&isin="+encodeURIComponent(isin),{
        credentials:"same-origin",cache:"no-store",signal:AbortSignal.any([request.signal,AbortSignal.timeout(6000)]),
        headers:{Accept:"application/json"}
      });
      if(!response.ok)throw Error("MARKET_DETAIL");
      const data=await response.json();
      if(data.status!=="ok"||data.isin!==isin)throw Error("MARKET_DETAIL");
      if(openDetail!==detail)return;
      detail.fundamentals=data.fundamentals??null;
      paintFocusFacts(detail,storedQuotes.get(isin));
      const monthly=data.nasdaq_monthly;
      if (monthly?.mic==="XNAS" && monthly.basis==="matched" && Number.isFinite(monthly.pieces) &&
          /^20\d{2}(0[1-9]|1[0-2])$/.test(monthly.month)) {
        const period=monthly.month.slice(4)+"/"+monthly.month.slice(0,4);
        const item=detailFact(facts,"Nasdaq · "+period,volumeFormat.format(monthly.pieces)+" Stk.");
        const link=document.createElement("a");
        link.className="quiet-label";
        link.textContent="Monatsvolumen ↗";
        link.href=monthly.source;
        link.target="_blank";
        link.rel="noopener noreferrer";
        link.title="Auf Nasdaq ausgeführte Stücke · Copyright © 2021, The Nasdaq, Inc. All rights reserved. Persönliche, nichtkommerzielle Nutzung.";
        item.append(document.createElement("br"),link);
      }
      const venues={
        XFRA:["Frankfurt","frankfurt.ico"], XOSL:["Oslo","euronext.ico"], XPAR:["Paris","euronext.ico"],
        XAMS:["Amsterdam","euronext.ico"], XBRU:["Brüssel","euronext.ico"], XMIL:["Mailand","euronext.ico"],
        XGAT:["Tradegate","tradegate.png"], XGRM:["Tradegate","tradegate.png"], TGAT:["Tradegate","tradegate.png"],
        XETR:["Xetra","xetra.ico"], XETA:["Xetra","xetra.ico"], XHKG:["Hongkong","hkex.png"]
      };
      volume.textContent="";
      const sessions=data.sessions??[];
      if(!sessions.length){volume.textContent="⚪ —";volume.title="Keine Volumendaten";}
      if(sessions.length){
        const today=data.daily_volume;
        const days=[today,sessions.find(day=>day.session_date!==today?.session_date)];
        const el=(tag,cls,text)=>{
          const item=document.createElement(tag);
          item.className=cls;
          if(text!=null)item.textContent=text;
          return item;
        };
        function appendChange(amount, current, previous) {
          if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) return;
          const percent = 100 * (current - previous) / previous;
          const formatted = percent.toLocaleString("de-DE", {maximumFractionDigits: 2, signDisplay: "exceptZero"});
          const change = el("span", "volume-change", formatted + " %");
          change.dataset.direction = current > previous ? "up" : current < previous ? "down" : "flat";
          change.title = "Gegenüber dem angezeigten Tagesvolumen am " + days[1].session_date.split("-").reverse().join(".");
          amount.append(change);
        }
        const frame=el("div","volume-comparison"),legend=el("div","volume-days");
        for(const [side,day] of days.entries()){
          const label=el("div",side?"volume-before":"volume-now");
          if(day){
            const dot=el("span","volume-dot"+(day.closed?" is-closed":""));
            dot.title=day.closed?"Handelstag beendet":"Laufender Handelstag";
            label.append(dot," ");
          }
          const amount=el("strong","",day?volumeFormat.format(day.pieces)+" Stk.":"—");
          if (!side && today && days[1]) {
            const venuesToday = Object.keys(today.venues);
            const sameVenues = venuesToday.length === Object.keys(days[1].venues).length &&
              venuesToday.every(mic => Object.hasOwn(days[1].venues, mic));
            if (sameVenues) appendChange(amount, today.pieces, days[1].pieces);
          }
          label.append(el("small","",(side?"↓ ":"↑ ")+(day?.session_date.split("-").reverse().join(".")??"—")),amount);
          legend.append(label);
        }
        frame.append(legend);
        for(const mic of new Set(days.flatMap(day=>Object.keys(day?.venues??{})))){
          const venue=el("div","volume-market");
          const [name,icon]=venues[mic]??[mic];
          const label=el("span","volume-market-name",name);
          if(icon){
            const image=document.createElement("img");
            image.alt="";
            image.width=16;
            image.height=16;
            image.addEventListener("error",()=>image.remove(),{once:true});
            if(venueBackings[icon])image.addEventListener("load",()=>showVenueMark(image,venueBackings[icon]),{once:true});
            image.src="assets/venues/"+icon;
            label.append(image);
          }
          venue.append(label);
          const svg=tag=>document.createElementNS("http://www.w3.org/2000/svg",tag);
          const chart=svg("svg");
          chart.setAttribute("preserveAspectRatio","none");
          chart.setAttribute("role","img");
          chart.setAttribute("aria-label","Gemeldetes Volumen je Viertelstunde, Berliner Zeit. Heute oben, Vortag unten.");
          const series=days.map(day=>day?.intervals?.[mic]);
          const slots=series.flatMap(bins=>Object.entries(bins??{})
            .filter(([,quantity])=>quantity>0).map(([slot])=>Number(slot)));
          const startHour=Math.floor(Math.min(...slots)/4);
          const endHour=Math.floor(Math.max(...slots)/4)+1;
          if(slots.length)chart.setAttribute("viewBox", [startHour*12,0,(endHour-startHour)*12,66].join(" "));
          const peak=Math.max(1,...series.flatMap(bins=>Object.values(bins??{})));
          for(const [side,bins] of series.entries()){
            const value=days[side]?.venues?.[mic];
            const amount=el("small",side?"volume-before":"volume-now",value==null?"—":volumeFormat.format(value));
            if (!side) appendChange(amount, value, days[1]?.venues?.[mic]);
            if(value>0 && !Object.keys(bins??{}).length)amount.append(" · nur Tagesstand");
            if(side && slots.length)venue.append(chart);
            venue.append(amount);
            for(const [slot,qty] of Object.entries(bins??{})){
              if(!qty)continue;
              const bar=svg("rect"),title=svg("title"),minutes=Number(slot)*15;
              title.textContent=days[side].session_date+" · "+String(Math.floor(minutes/60)).padStart(2,"0")+":"+String(minutes%60).padStart(2,"0")+" · "+volumeFormat.format(qty)+" Stk.";
              const height=Math.max(1,31*qty/peak);
              bar.setAttribute("x",slot*3);bar.setAttribute("width","2.6");
              bar.setAttribute("y",side?33:33-height);bar.setAttribute("height",height);
              bar.setAttribute("class",side?"volume-before":"volume-now");
              bar.append(title);chart.append(bar);
            }
          }
          const hours=el("div","volume-hours");
          if(slots.length){
            const ticks=endHour-startHour>=2?[startHour,(startHour+endHour)/2,endHour]:[startHour,endHour];
            for(const h of ticks){
              const label=String(Math.floor(h)).padStart(2,"0")+(Number.isInteger(h)?":00":":30");
              hours.append(el("span","",label));
            }
            venue.append(hours);
          }
          frame.append(venue);
        }
        volume.append(frame);
      }
    }catch{
      if(openDetail===detail){
        volume.textContent="Abruf fehlgeschlagen";
        if(detail.fundamentals===undefined){detail.fundamentals=null;paintFocusFacts(detail,storedQuotes.get(isin));}
      }
    }
  }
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
      const group = openDetail?.owner === owner ? [owner, openDetail.row] : [owner];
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

  function reconcileRows(tbody, rows, fullNames) {
    const actions=tbody.dataset.isinActions!==undefined;
    const showReference=tbody.dataset.isinReference!==undefined;
    const showDetails=tbody.dataset.isinDetails!==undefined;
    const existing=new Map(Array.from(tbody.children).filter(row=>row.dataset.isinDetailRow===undefined).map(row=>[row.dataset.isinRow,row]));
    let next=tbody.firstElementChild;
    const skipDetails=node=>{while(node&&node.dataset.isinDetailRow!==undefined)node=node.nextElementSibling;return node;};
    next=skipDetails(next);
    for(const [key,status,values,removeIsin,dbIsin,,quote] of rows){
      let row=existing.get(key);
      existing.delete(key);
      if(!row){
        row=document.createElement("tr");
        row.dataset.isinRow=key;
        if(key==="empty")row.className="market-placeholder";
        for(let i=0;i<values.length;i++){
          const cell=document.createElement("td");
          cell.dataset.label=key==="empty"?"ISIN":(headings[i]??"Handelsvolumen");
          const hideMarketTime=tbody.hasAttribute("data-hide-market-time");
          if(hideMarketTime && i===5)cell.hidden=true;
          if(key==="empty")cell.colSpan=headings.length+Number(tbody.dataset.volumeRating!==undefined)+Number(actions)+Number(showReference)-Number(hideMarketTime);
          if(i===2)cell.className="market-price";
          if((actions||showDetails) && i===headings.length-1)cell.className="isin-quote-status";
          row.append(cell);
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
      if(status && row.dataset.status!==status)row.dataset.status=status;
      values.forEach((value,i)=>{
        const cell = row.cells[i];
        if (i === 0 && key !== "empty" && tbody.dataset.isinLogos !== undefined)
          paintInstrument(cell, value, logoUrls(values[8], values[1], logoClientId),
            dbRegistry && registeredAssets.get(values[8])?.tracking==="watch");
        else if (i === 1 && tbody.dataset.isinTypeBadges !== undefined)
          paintInstrumentType(cell, value);
        else if (i === 2) paintPrice(cell, value, marketView && storedQuotes.get(values[8])?.direction);
        else if (i === 3 && marketView) {
          const terms = quoteTerms(quote, value);
          paintNumericText(cell, terms, [quote?.currency, quote?.unit || quote?.currency].join("/"));
          cell.title = terms === value ? "" : value;
        }
        else if (i === 4 && marketView) paintTrend(cell, quote);
        else if (i === 6 && marketView) paintHistory(cell, storedQuotes.get(values[8])?.history);
        else if (i === 7 && marketView) paintNumericText(cell, value, "Min.");
        else if (i===10 && tbody.dataset.volumeRating!==undefined)paintVolumeCell(cell,values[8]);
        else if (cell.textContent !== value) cell.textContent = value;
      });
      if(key!=="empty"){
        if (marketView) {
          const direction = storedQuotes.get(values[8])?.direction || "neutral";
          const priceCell = row.cells[2];
          if (priceCell.dataset.direction !== direction) {
            priceCell.dataset.direction = direction;
            priceCell.title = direction === "up" ? "Kurs gestiegen" : direction === "down" ? "Kurs gefallen" : "";
          }
        }
        const original=fullNames.get(values[8])||"";
        const tooltip=original && original!==values[0]?original:"";
        if(row.cells[0].title!==tooltip)row.cells[0].title=tooltip;
      }
      if(actions && key!=="empty"){
        const cell=row.cells[values.length];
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
        const cell=row.cells[values.length];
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
        button.setAttribute("aria-expanded",String(openDetail?.isin===dbIsin));
        if(openDetail?.isin===dbIsin)button.setAttribute("aria-controls",openDetail.panel.id);
        else button.removeAttribute("aria-controls");
      }else if(showDetails && row.dataset.detailIsin){
        delete row.dataset.detailIsin;
        const button=row.cells[0].querySelector("[data-isin-details-toggle]");
        if(button)button.replaceWith(...button.childNodes);
      }
      if(row===next)next=skipDetails(next.nextElementSibling);
      else tbody.insertBefore(row,next);
    }
    for(const row of existing.values())row.remove();
    if(showDetails && openDetail){
      if(openDetail.owner.parentElement!==tbody||!openDetail.owner.dataset.detailIsin)closeDetail();
      else {
        if(openDetail.owner.nextElementSibling!==openDetail.row)openDetail.owner.after(openDetail.row);
        paintTracking(openDetail);
      }
    }
  }
  function syncDeleteButtons() {
    for (const selector of ["[data-isin-remove]", "[data-isin-db-delete]", "[data-tracking-action]"]) {
      for (const button of root.querySelectorAll(selector)) button.disabled = busy;
    }
    for (const button of root.querySelectorAll("[data-isin-db-clear]")) button.disabled = busy || storedStatus!=="ok";
  }
  function paint({refreshContributions=false}={}) {
    if(scope.signal.aborted)return;
    const ownIsins=new Set(entries.map(entry=>entry.isin));
    const visibleIsins=new Set([...ownIsins,...registeredAssets.keys(),...storedQuotes.keys()]);
    const count=dbRegistry?registeredAssets.size:marketView?visibleIsins.size:entries.length;
    if(observationCount){
      const label=count || storedStatus==="ok" ? String(count) : storedStatus==="loading" ? "…" : "—";
      if(observationCount.textContent!==label)observationCount.textContent=label;
    }
    const displayed=dbRegistry?[...registeredAssets.values()]:[...entries.map(entry=>{
      const registered=registeredAssets.get(entry.isin);
      return registered?{...entry,name:registered.name,instrument_type:registered.instrument_type}:entry;
    }),...[...registeredAssets.values()].filter(asset=>!ownIsins.has(asset.isin)),...[...storedQuotes.values()]
      .filter(quote=>!ownIsins.has(quote.isin) && !registeredAssets.has(quote.isin))
      .map(quote=>({isin:quote.isin,name:quote.name,quotes:[]}))];
    displayNames=listNames(displayed);
    if(refreshContributions)paintContributions(displayNames);
    const fullNames=new Map(displayed.map(entry=>[entry.isin,entry.name||entry.isin]));
    for (const tbody of root.querySelectorAll("[data-isin-table]")) {
      const allRows=[];
      for(const entry of displayed){
        const main=entry.isin+":main";
        const latest=(marketView?storedQuotes.get(entry.isin):null) || best(entry);
        const name=displayNames.get(entry.isin);
        const row=latest?quoteRow(main,entry,latest,name):missingRow(main,entry,name);
        if(tbody.dataset.volumeRating!==undefined)row[2].push(volumeLevels[ratings.get(entry.isin)?.rating?.level]??"—");
        if(ownIsins.has(entry.isin))row[3]=entry.isin;
        if(dbRegistry && registeredAssets.has(entry.isin))row[4]=entry.isin;
        if(sortColumn!==null)row[5]=sortValue(row[2],latest);
        row[6]=latest;
        allRows.push(row);
      }
      paintTrendBalance();
      const rows=filterTableRows(allRows);
      let before;
      if (sortColumn !== null) {
        const previous = Array.from(tbody.children).filter(row => row.dataset.isinRow && row.dataset.isinRow !== "empty");
        const ranks = new Map(previous.map((row, index) => [row.dataset.isinRow, index]));
        rows.sort((a, b) => compareSortValues(a[5], b[5]) ||
          (ranks.get(a[0]) ?? previous.length) - (ranks.get(b[0]) ?? previous.length));
        if (marketView && previous.length && typeof tbody.animate === "function" &&
            !document.hidden && !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
            rows.some((row, index) => ranks.has(row[0]) && ranks.get(row[0]) !== index)) {
          const top = tbody.getBoundingClientRect().top;
          before = new Map(previous.map(row => [row, row.getBoundingClientRect().top - top]));
          cancelRankAnimations();
        }
      }
      if(!rows.length){
        let message="Noch keine ISIN eingegeben.";
        if(watchFilter!=="all"){
          if(storedStatus==="loading")message="Wertpapiere werden geladen …";
          else if(storedStatus==="error")message="Wertpapiere derzeit nicht verfügbar.";
          else if(watchFilter==="watch")message="Keine beobachteten Wertpapiere.";
          else if(allRows.length)message="Alle Wertpapiere werden beobachtet.";
        }
        rows.push(["empty",null,[message]]);
      }
      reconcileRows(tbody,rows,fullNames);
      if (before) animateRanks(tbody, before);
    }
    const summary=count+" ISIN"+(count===1?"":"s")+
      (storedStatus==="loading"?" · Gespeicherte Kurse werden geladen":storedStatus==="error"
        ?" · Gespeicherte Kurse derzeit nicht verfügbar":" · Abgefragte und gespeicherte Kurse");
    for(const label of root.querySelectorAll("[data-isin-summary]")){
      if(label.textContent!==summary)label.textContent=summary;
    }
    paintFocus();
    syncDeleteButtons();
  }
  function quoteRow(key,entry,quote,name) {
    const stale=old(quote);
    const unit=displayUnit(quote.unit||quote.currency);
    const denomination=quote.unit && quote.unit!==quote.currency ? displayUnit(quote.currency)+" / "+unit : unit;
    let status=quote.provider==="stored"?"Gespeichert":quote.unchanged?"Unverändert":"Kurs abgerufen";
    if(marketView && quote.provider!=="stored" && storedStatus!=="loading")
      status+=storedStatus==="ok"?" · Kein neuer gespeicherter Kurs":" · Hintergrundabruf fehlgeschlagen";
    return [key,stale?"stale":"stored",[
      name,typeLabel(entry),fmtPrice(quote.price)+" "+unit,
      marketView && denomination==="€" ? quote.quote_type : denomination+" · "+quote.quote_type,
      quote.source,date(quote.market_at),date(quote.captured_at),age(quote),entry.isin,(stale?"Veraltet · ":"")+status
    ]];
  }
  function missingRow(key,entry,name) {
    const status=registeredAssets.has(entry.isin)?"In DB registriert · Kein gespeicherter Kurs":"Kein erfolgreicher Kurs vorhanden";
    return [key,"missing",[name,typeLabel(entry),"—","—","—","—","—","—",entry.isin,status]];
  }
  function removeEntry(isin) {
    if (busy) return;
    const index=entries.findIndex(entry=>entry.isin===isin);
    if (index<0) return;
    entries.splice(index,1);save();paint();
  }
  // The collector owns the global advisory lock while collecting.
  // A 409 COLLECTOR_BUSY is temporary, not a locked database or invalid ISIN.
  // Keep the current CSRF token, retain the protected writer lock and retry
  // only registration; other conflicts and destructive requests never retry.
  function waitForCollector(ms) {
    return new Promise((resolve,reject)=>{
      if(scope.signal.aborted){reject(Error("Registrierung abgebrochen."));return;}
      const onAbort=()=>{clearTimeout(timer);reject(Error("Registrierung abgebrochen."));};
      const timer=setTimeout(()=>{
        scope.signal.removeEventListener("abort",onAbort);
        resolve();
      },ms);
      scope.signal.addEventListener("abort",onAbort,{once:true});
    });
  }
  async function registryCall(action, code, onBusy=null) {
    const endpoint="api/market_registry.php";
    const tokenReply=await fetch(endpoint,{
      method:"GET",credentials:"same-origin",cache:"no-store",signal:scope.signal,
      headers:{Accept:"application/json"}
    });
    if(!tokenReply.ok)throw Error("DB-Zugriff derzeit nicht verfügbar.");
    const token=await tokenReply.json();
    if(token.status!=="ok" || typeof token.csrf!=="string")throw Error("DB-Sitzung ungültig.");
    const started=performance.now(),maxRetryMs=90000;
    for(;;){
      if(scope.signal.aborted)throw Error("Registrierung abgebrochen.");
      const response=await fetch(endpoint,{
        method:"POST",credentials:"same-origin",cache:"no-store",signal:scope.signal,
        headers:{Accept:"application/json","Content-Type":"application/json","X-Requested-With":"XMLHttpRequest"},
        body:JSON.stringify({action,isin:code,csrf:token.csrf})
      });
      const result=await response.json();
      if(response.status===409 && result.code==="COLLECTOR_BUSY" && ["register","watch","portfolio","archive"].includes(action)){
        const left=maxRetryMs-(performance.now()-started);
        if(left<=0)throw Error(action==="register"
          ?"Der Kurs-Collector ist weiterhin beschäftigt. Die ISIN wurde nicht registriert. Bitte erneut versuchen."
          :"Der Kurs-Collector ist weiterhin beschäftigt. Die Änderung wurde nicht gespeichert.");
        onBusy?.();
        await waitForCollector(Math.min(3000,left));
        continue;
      }
      if(!response.ok){
        if(response.status===422 && action==="register")throw Error("Die ISIN-Prüfziffer stimmt nicht.");
        if(response.status===409){
          if(result.code==="INACTIVE_IDENTITY")throw Error("Die ISIN ist bereits inaktiv registriert. Bitte diesen Eintrag gesondert prüfen.");
          if(result.code==="COLLECTOR_BUSY")throw Error("Der Kurs-Collector arbeitet gerade. Der Vorgang wurde nicht ausgeführt.");
          if(["COLLECTOR_NOT_IDLE","ASSET_HAS_PENDING_WORK"].includes(result.code))
            throw Error("Für dieses Wertpapier läuft noch eine Verarbeitung. Löschen ist derzeit nicht möglich.");
          throw Error("Die ISIN kann aufgrund eines Registrierungskonflikts nicht verarbeitet werden.");
        }
        throw Error("Datenbankvorgang fehlgeschlagen ("+response.status+").");
      }
      return result;
    }
  }
  async function reloadDatabase() {
    nextStoredAt=null;
    await loadStoredQuotes();
  }
  async function changeRegistry(form,action,code) {
    if(busy || !dbRegistry)return;
    showError(form);
    setBusy(true);
    let result;
    try{
      if(storedRead)await storedRead;
      result=await registryCall(action,code,()=>showError(form,"Der Kurs-Collector arbeitet gerade. M2 versucht es automatisch erneut …"));
      const expected=action==="register"?["registered","existing","reactivated"]:
        ["watch","portfolio","archive"].includes(action)?[action]:["deleted","absent"];
      if(!expected.includes(result.status)||(action!=="purge_all"&&result.isin!==code))
        throw Error("Ungültige Datenbankbestätigung.");
      if(action==="archive" || action==="purge")ratings.delete(code);
      if(action==="purge"){
        entries=entries.filter(entry=>entry.isin!==code);
        save();
      }
    }catch(error){
      showError(form,error.message||"Datenbankvorgang fehlgeschlagen.");
      return;
    }finally{
      setBusy(false);
      paint();
    }
    await reloadDatabase();
    showError(form);
    if(result.readback!=="passed" || storedStatus!=="ok"
        || (["purge","archive"].includes(action)&&(registeredAssets.has(code)||storedQuotes.has(code)))
        || (["watch","portfolio"].includes(action)&&registeredAssets.get(code)?.tracking!==action)
        || (action==="register"&&!registeredAssets.has(code))
        || (action==="purge_all"&&storedQuotes.size!==0))
      showError(form,"Änderung ausgeführt, aber die unabhängige Datenbankprüfung ist noch offen.");
    else if(action==="register")form.querySelector("[data-isin-input]").value="";
  }
  function confirmDatabaseDelete(action, code) {
    if(busy || !dbRegistry || !confirmDialog || confirmDialog.open)return;
    const bulk=action==="purge_all";
    pendingDelete={action,code};
    confirmDialog.returnValue="";
    confirmDialog.querySelector("[data-isin-db-confirm-message]").textContent=bulk
      ?"Alle gespeicherten Testkurse und ihre Historie löschen? Die registrierten ISINs bleiben erhalten."
      :code+" und alle zugehörigen Daten aus der Testdatenbank löschen?";
    confirmDialog.querySelector("[data-isin-db-confirm-bulk]").hidden=!bulk;
    confirmDialog.querySelector("[data-isin-db-confirm-input]").value="";
    confirmDialog.showModal();
  }
  confirmDialog?.addEventListener("close",()=>{
    const request=pendingDelete;
    pendingDelete=null;
    if(!request || confirmDialog.returnValue!=="confirm")return;
    if(request.action==="purge_all" &&
        confirmDialog.querySelector("[data-isin-db-confirm-input]").value!=="ALLE TEST-MARKTDATEN"){
      showError(forms[0],"Bestätigung stimmt nicht. Es wurde nichts gelöscht.");
      return;
    }
    changeRegistry(forms[0],request.action,request.code);
  },listeners);
  function deleteFromDatabase(code) {
    if(registeredAssets.has(code))confirmDatabaseDelete("purge",code);
  }
  function clearDatabaseMarketData() {
    confirmDatabaseDelete("purge_all","ALLE TEST-MARKTDATEN");
  }
  function showError(form,message="") {
    const error=root.querySelector("[data-isin-error]") || form.parentElement.querySelector("[data-isin-error]");
    if(!error)return;
    error.hidden=!message;
    error.textContent=message;
  }
  async function requestAll(code) {
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),90000);
    try {
      const response=await fetch("api/isin_quote.php",{
        method:"POST",credentials:"same-origin",cache:"no-store",signal:controller.signal,
        headers:{"Accept":"application/x-ndjson","Content-Type":"application/json","X-Requested-With":"XMLHttpRequest","X-MOSA2-Quote-Intent":"manual"},
        body:JSON.stringify({isin:code,provider:"all"})
      });
      if(!response.ok)throw Error("HTTP_"+response.status);
      if(response.body && typeof response.body.getReader==="function"){
        const reader=response.body.getReader(), decoder=new TextDecoder("utf-8");
        let buffer="",result=null;
        function event(line){
          if(!line.trim())return;
          const message=JSON.parse(line);
          if(message.event==="result")result=message.data;
          else if(message.event==="failure")throw Error(message.code||"SOURCE_COMPARISON_FAILED");
        }
        for(;;){
          const {value,done}=await reader.read();
          if(done)break;
          buffer+=decoder.decode(value,{stream:true});
          if(buffer.length>200000)throw Error("INVALID_RESPONSE");
          let at;
          while((at=buffer.indexOf("\n"))!==-1){event(buffer.slice(0,at));buffer=buffer.slice(at+1);}
        }
        buffer+=decoder.decode();
        if(buffer.trim())event(buffer);
        if(!result)throw Error("NO_RESULT");
        return result;
      }
      const data=await response.json();
      return data.event==="result"?data.data:data;
    }finally{clearTimeout(timer);}
  }
  function sourceLabel(error) {
    return typeof error.source==="string" && error.source.length<=160 && error.source.trim()
      ?error.source : error.provider==="all"?"MOSA-Quellenvergleich":error.provider.replaceAll("_"," ");
  }
  function applyResult(entry,result) {
    if(!result||result.isin!==entry.isin||!Array.isArray(result.records)||result.records.length<1||result.records.length>16)
      throw Error("INVALID_RESULT");
    if(confirmedTypes.has(result.instrument_type) && typeof result.instrument_type_source === "string" && result.instrument_type_source !== ""){
      entry.instrument_type=result.instrument_type;
      entry.instrument_type_source=result.instrument_type_source;
      entry.instrument_type_verified_at=typeof result.instrument_type_verified_at === "string" ? result.instrument_type_verified_at : null;
    }else if(result.instrument_type === "unknown" && result.instrument_type_source === "lang_schwarz_conflict"){
      entry.instrument_type="unknown";entry.instrument_type_source=result.instrument_type_source;entry.instrument_type_verified_at=null;
    }
    let quotes=entry.quotes.slice();
    let errors=entry.errors.filter(error=>error.provider!=="all");
    const seen=new Set();let successful=0,unchanged=0;
    for(const record of result.records){
      if(!record||!sourceKey(record.provider)||seen.has(record.provider))throw Error("INVALID_PROVIDER_RESULT");
      seen.add(record.provider);
      if(record.status==="ok" && validQuote(record,entry.isin)){
        const previous=quotes.find(quote=>quote.provider===record.provider);
        const accepted=updateQuote(previous,record);
        quotes=quotes.filter(quote=>quote.provider!==record.provider);quotes.push(accepted);
        errors=errors.filter(error=>error.provider!==record.provider);
        if (accepted.unchanged) unchanged++; else successful++;
      }else{
        const reason=typeof record.code==="string"?record.code:"QUOTE_UNAVAILABLE";
        const capturedAt=typeof record.captured_at==="string"?record.captured_at:new Date().toISOString();
        quotes=quotes.map(quote=>quote.provider===record.provider?{...quote,refresh_failed_at:capturedAt}:quote);
        errors=errors.filter(error=>error.provider!==record.provider);
        errors.push({provider:record.provider,source:typeof record.source==="string"&&record.source.length<=160?record.source:null,
          status:record.status,code:reason,captured_at:capturedAt});
      }
    }
    entry.quotes=quotes;entry.errors=errors;
    if(typeof result.name==="string"&&result.name)entry.name=result.name;
    return {successful,unchanged};
  }
  function markRequestFailure(entry,reason) {
    const capturedAt=new Date().toISOString();
    entry.quotes=entry.quotes.map(quote=>({...quote,refresh_failed_at:capturedAt}));
    entry.errors=entry.errors.filter(error=>error.provider!=="all");
    entry.errors.push({provider:"all",code:reason,captured_at:capturedAt});
  }
  function setBusy(value) {
    busy=value;
    for(const form of forms){const button=form.querySelector("button[type=submit]");if(button)button.disabled=value;}
    for(const button of root.querySelectorAll("[data-isin-refresh]"))button.disabled=value;
    syncDeleteButtons();
    scheduleStoredRead();
  }
  const view = () => {
    entries=restore();setBusy(false);paint();
    if(!marketView && nextStoredAt===null)loadStoredQuotes();
  };
  function finishManual() {
    manualOwner=null;
    if(currentView && currentView!==view)currentView();
  }
  async function submit(form) {
    if(busy || manualOwner)return;
    const code=form.querySelector("[data-isin-input]").value.trim().toUpperCase();
    showError(form);
    if(!valid(code)){showError(form,"Ungültige ISIN. Bitte zwölf Zeichen einschließlich Prüfziffer eingeben.");return;}
    if(dbRegistry)return changeRegistry(form,"register",code);
    let entry=entries.find(e=>e.isin===code);
    if(!entry){
      if(entries.length>=30){showError(form,"Die Liste enthält bereits 30 ISINs.");return;}
      entry={isin:code,name:null,quotes:[],errors:[]};entries.unshift(entry);
    }
    manualOwner=view;setBusy(true);
    save();paint();
    try{
      if(storedRead)await storedRead;
      const result=await requestAll(code);
      const outcome=applyResult(entry,result);save();paint();
      if(!outcome.successful && !outcome.unchanged)
        showError(form,"Kein Anbieter hat einen bestätigten Kurs geliefert. Es wird kein alter Wert als aktuell ausgegeben.");
    }catch(error){
      const reason=error.name==="AbortError"?"Zeitüberschreitung":error.message||"Abfrage fehlgeschlagen";
      markRequestFailure(entry,reason);showError(form,"Quellenvergleich nicht abgeschlossen: "+reason);
    }finally{
      setBusy(false);
      save();paint();
      finishManual();
    }
  }
  async function refreshAll() {
    if(busy || manualOwner)return false;
    if(dbRegistry)return reloadDatabase();
    entries=restore();paint();
    const form=forms[0];
    showError(form);
    if(!entries.length)return false;
    const snapshot=entries.slice();let failed=false;
    manualOwner=view;setBusy(true);
    try{
      if(storedRead)await storedRead;
      for(const entry of snapshot){
        try{
          const result=await requestAll(entry.isin);
          const outcome=applyResult(entry,result);
          if(!outcome.successful && !outcome.unchanged)failed=true;
        }catch(error){
          failed=true;
          const reason=error.name==="AbortError"?"Zeitüberschreitung":error.message||"Abfrage fehlgeschlagen";
          markRequestFailure(entry,reason);
        }
        save();paint();
      }
      if(failed)showError(form,"Mindestens eine Kursabfrage konnte nicht erfolgreich aktualisiert werden.");
    }finally{
      setBusy(false);save();
      paint();
      finishManual();
    }
    return true;
  }
  for(const form of forms) form.addEventListener("submit",event=>{event.preventDefault();submit(form);},listeners);
  for(const button of root.querySelectorAll("[data-isin-refresh]"))button.addEventListener("click",refreshAll,listeners);
  for(const table of root.querySelectorAll("[data-isin-table]")) table.addEventListener("click",event=>{
    const tracking=event.target.closest("[data-tracking-action]");
    if(tracking && openDetail?.actions?.contains(tracking)){
      changeRegistry(forms[0],tracking.dataset.trackingAction,openDetail.isin);
      return;
    }
    const button=event.target.closest("[data-isin-remove]");
    if(button) removeEntry(button.dataset.isinRemove);
    const remote=event.target.closest("[data-isin-db-delete]");
    if(remote)deleteFromDatabase(remote.dataset.isinDbDelete);
    const owner=event.target.closest("tr[data-detail-isin]");
    if(owner&&(event.target.closest("[data-isin-details-toggle]")||
        !event.target.closest("button,a,summary,input,select,textarea,details")))toggleDetail(owner);
  },listeners);
  for(const button of root.querySelectorAll("[data-isin-db-clear]")) button.addEventListener("click",clearDatabaseMarketData,listeners);
  if(marketView){
    document.addEventListener("visibilitychange",scheduleStoredRead,listeners);
    window.addEventListener("pageshow",scheduleStoredRead,listeners);
    window.addEventListener("storage",event=>{
      if(busy || (event.key!==KEY && event.key!==null))return;
      entries=restore();paint();scheduleStoredRead();
    },listeners);
  }
  currentView=view;
  if(busy)setBusy(true);
  paint();
  const ready=loadStoredQuotes();
  return {ready,dispose(){
    scope.abort();
    cancelRankAnimations();
    openDetail?.request.abort();
    if(storedTimer!==null)clearTimeout(storedTimer);
    if(countdownTimer!==null)clearTimeout(countdownTimer);
    cancelRead?.();
    if(currentView===view)currentView=null;
  }};
  }
  globalThis.MosaIsinLookup=Object.freeze({valid,mount});
  if (!document.querySelector("[data-site-shell]")) mount(document);
}());
