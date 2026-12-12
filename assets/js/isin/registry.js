"use strict";

const { save } = require("./storage");

function createRegistry({ store, root, dbRegistry, forms, scope, listeners, setBusy, paint, reloadDatabase, showError }) {
  const { registeredAssets, storedQuotes, ratings } = store;
  const confirmDialog=root.querySelector("[data-isin-db-confirm]");
  let pendingDelete=null;
  function removeEntry(isin) {
    if (store.busy) return;
    const index=store.entries.findIndex(entry=>entry.isin===isin);
    if (index<0) return;
    store.entries.splice(index,1);save(store.entries);paint();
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
  async function changeRegistry(form,action,code) {
    if(store.busy || !dbRegistry)return;
    showError(form);
    setBusy(true);
    let result;
    try{
      if(store.storedRead)await store.storedRead;
      result=await registryCall(action,code,()=>showError(form,"Der Kurs-Collector arbeitet gerade. M2 versucht es automatisch erneut …"));
      const expected=action==="register"?["registered","existing","reactivated"]:
        ["watch","portfolio","archive"].includes(action)?[action]:["deleted","absent"];
      if(!expected.includes(result.status)||(action!=="purge_all"&&result.isin!==code))
        throw Error("Ungültige Datenbankbestätigung.");
      if(action==="archive" || action==="purge")ratings.delete(code);
      if(action==="purge"){
        store.entries=store.entries.filter(entry=>entry.isin!==code);
        save(store.entries);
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
    if(result.readback!=="passed" || store.storedStatus!=="ok"
        || (["purge","archive"].includes(action)&&(registeredAssets.has(code)||storedQuotes.has(code)))
        || (["watch","portfolio"].includes(action)&&registeredAssets.get(code)?.tracking!==action)
        || (action==="register"&&!registeredAssets.has(code))
        || (action==="purge_all"&&storedQuotes.size!==0))
      showError(form,"Änderung ausgeführt, aber die unabhängige Datenbankprüfung ist noch offen.");
    else if(action==="register")form.querySelector("[data-isin-input]").value="";
  }
  function confirmDatabaseDelete(action, code) {
    if(store.busy || !dbRegistry || !confirmDialog || confirmDialog.open)return;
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

  return { changeRegistry, removeEntry, deleteFromDatabase, clearDatabaseMarketData };
}

module.exports = { createRegistry };
