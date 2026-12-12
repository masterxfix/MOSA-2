"use strict";

const { restore, save } = require("./storage");
const { requestAll, applyResult, markRequestFailure } = require("./manual");
const { valid } = require("./quotes");

function createRequests({ store, root, forms, marketView, dbRegistry, lifecycle, setBusy, paint, refresh, changeRegistry }) {
  const { loadStoredQuotes, reloadDatabase } = refresh;
  function showError(form,message="") {
    const error=root.querySelector("[data-isin-error]") || form.parentElement.querySelector("[data-isin-error]");
    if(!error)return;
    error.hidden=!message;
    error.textContent=message;
  }
  const view = () => {
    store.entries=restore();setBusy(false);paint();
    if(!marketView && store.nextStoredAt===null)loadStoredQuotes();
  };
  function finishManual() {
    lifecycle.manualOwner=null;
    if(lifecycle.currentView && lifecycle.currentView!==view)lifecycle.currentView();
  }
  async function submit(form) {
    if(store.busy || lifecycle.manualOwner)return;
    const code=form.querySelector("[data-isin-input]").value.trim().toUpperCase();
    showError(form);
    if(!valid(code)){showError(form,"Ungültige ISIN. Bitte zwölf Zeichen einschließlich Prüfziffer eingeben.");return;}
    if(dbRegistry)return changeRegistry(form,"register",code);
    let entry=store.entries.find(e=>e.isin===code);
    if(!entry){
      if(store.entries.length>=30){showError(form,"Die Liste enthält bereits 30 ISINs.");return;}
      entry={isin:code,name:null,quotes:[],errors:[]};store.entries.unshift(entry);
    }
    lifecycle.manualOwner=view;setBusy(true);
    save(store.entries);paint();
    try{
      if(store.storedRead)await store.storedRead;
      const result=await requestAll(code);
      const outcome=applyResult(entry,result);
      if(!outcome.successful && !outcome.unchanged)
        showError(form,"Kein Anbieter hat einen bestätigten Kurs geliefert. Es wird kein alter Wert als aktuell ausgegeben.");
    }catch(error){
      const reason=error.name==="AbortError"?"Zeitüberschreitung":error.message||"Abfrage fehlgeschlagen";
      markRequestFailure(entry,reason);showError(form,"Quellenvergleich nicht abgeschlossen: "+reason);
    }finally{
      setBusy(false);
      save(store.entries);paint();
      finishManual();
    }
  }
  async function refreshAll() {
    if(store.busy || lifecycle.manualOwner)return false;
    if(dbRegistry)return reloadDatabase();
    store.entries=restore();paint();
    const form=forms[0];
    showError(form);
    if(!store.entries.length)return false;
    const snapshot=store.entries.slice();let failed=false;
    lifecycle.manualOwner=view;setBusy(true);
    try{
      if(store.storedRead)await store.storedRead;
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
        save(store.entries);paint();
      }
      if(failed)showError(form,"Mindestens eine Kursabfrage konnte nicht erfolgreich aktualisiert werden.");
    }finally{
      setBusy(false);
      finishManual();
    }
    return true;
  }

  return { submit, refreshAll, view, showError };
}

module.exports = { createRequests };
