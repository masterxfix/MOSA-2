// Only loaded on demand, after the timing series has finished.
const localStorage={getItem:()=>null,setItem(){}};
const window={
  matchMedia:query=>globalThis.matchMedia(query),
  scrollTo:({behavior})=>document.querySelector('[data-module="quotes"]').scrollIntoView({behavior,block:"start"})
};
export function createReadDetails(parent,{store,paint}) {
  const modules=new Map();
  function load(name) {
    if(!Object.hasOwn(factories,name))return parent(name);
    if(!modules.has(name)){
      const mod={exports:{}};
      modules.set(name,mod);
      factories[name](mod,load);
    }
    return modules.get(name).exports;
  }
  const none=()=>{};
  return load("./details").createDetails({store,paint,dbRegistry:false,paintFocus:none,paintFocusFacts:none,
    contributions:{clearCurrent:none,markOpenContribution:none}});
}
