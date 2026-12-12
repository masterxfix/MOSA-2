"use strict";


function createWatchlist({ store }) {
  const { registeredAssets } = store;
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
      control.disabled=store.busy;
      detail.actions.append(control);
      return control;
    };
    if(state==="unset")button("watch","Beobachten");
    const depot=button(state==="portfolio"?"watch":"portfolio","Im Depot");
    depot.setAttribute("aria-pressed",String(state==="portfolio"));
    depot.title=state==="portfolio"?"Wieder als beobachtet markieren":"Als Depotposition markieren";
    button("archive","Beobachtung beenden").title="Erfassung stoppen und bisherige Daten aufbewahren";
  }

  return { paintTracking };
}

module.exports = { createWatchlist };
