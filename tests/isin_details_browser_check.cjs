const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {E,quoteVersion}=require('./fixtures/isin_dom.cjs');
for(const file of ['marktdaten.html','index.html']){
  const html=fs.readFileSync(__dirname+'/../'+file,'utf8');
  assert.ok(html.includes('assets/js/isin_bundle.js?v='+quoteVersion),file+' uses the current ISIN script cache version');
  assert.ok(!html.includes('data-isin-details-toggle'),file+' no longer has the details control');
}


const form=new E('form'),table=new E('tbody');
const sortButtons=[0,2,5,7,1].map(column=>{
  const heading=new E('th'), button=new E('button');
  heading.removeAttribute=name=>delete heading.attributes[name];
  button.dataset.isinSort=String(column);
  heading.append(button);
  return button;
});
table.dataset.isinActions='';
table.dataset.isinTypeBadges='';
const document={
  querySelectorAll:selector=>selector==='[data-isin-form]'?[form]:selector==='[data-isin-table]'?[table]:selector==='[data-isin-sort]'?sortButtons:[],
  querySelector:()=>null,
  createElement:tag=>new E(tag),
  createElementNS:(_namespace,tag)=>new E(tag),
  createDocumentFragment:()=>new E('fragment')
};

const entries=[
  {isin:'US0000000001',name:'Alpha',instrument_type:'stock',quotes:[
    {isin:'US0000000001',provider:'lang_schwarz_quote',source:'Older market time',price:'10.00',currency:'EUR',quote_type:'Mid',market_at:'2026-11-08T22:00:00Z',captured_at:'2026-11-08T23:50:00Z'},
    {isin:'US0000000001',provider:'tradegate_trade',source:'Newest market time',price:'11.00',currency:'USD',quote_type:'Trade',market_at:'2026-11-08T23:00:00Z',captured_at:'2026-11-08T23:05:00Z'},
    {isin:'US0000000001',provider:'yahoo_home_market',source:'Later capture only',price:'12.00',currency:'GBP',quote_type:'Trade',market_at:'2026-11-08T21:00:00Z',captured_at:'2026-11-08T23:55:00Z'}
  ],errors:[]},
  {isin:'DE0000000002',name:'Beta',instrument_type:'stock',quotes:[
    {isin:'DE0000000002',provider:'tradegate_trade',source:'Old successful course',price:'5.00',currency:'EUR',quote_type:'Trade',market_at:'2026-11-07T00:00:00Z',captured_at:'2026-11-07T00:05:00Z',refresh_failed_at:'2026-11-08T10:00:00Z'}
  ],errors:[{provider:'yahoo_home_market',code:'SOURCE_TIMEOUT',captured_at:'2026-11-08T10:01:00Z'}]},
  {isin:'FR0000000003',name:'Gamma',instrument_type:'etf',quotes:[],errors:[{provider:'tradegate_trade',code:'NO_QUOTE',captured_at:'2026-11-08T10:02:00Z'}]}
];
const storage=new Map([['mosa2-isin-lookup-v1',JSON.stringify(entries)]]);
const localStorage={getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)};
const sandbox={document,localStorage,Intl,Date,JSON,Number,String,Object,Array,Set,Math,Error,AbortController,setTimeout,clearTimeout};sandbox.globalThis=sandbox;

vm.runInNewContext(fs.readFileSync(__dirname+'/../assets/js/isin_bundle.js','utf8'),sandbox);
assert.equal(table.children.length,3,'Standard view renders exactly one row per ISIN');
for (const [index, label, kind] of [[0,'Aktie','stock'],[2,'ETF','etf']]) {
  const cell=table.children[index].cells[1];
  assert.equal(cell.textContent,label);
  assert.equal(cell.children[0].className,'market-type-badge market-type-badge--'+kind);
  assert.equal(cell.children[0].children[0].getAttribute('aria-hidden'),'true');
}
assert.ok(table.children[0].cells[2].getAttribute('aria-label')==='11,00 USD','Latest successful course is selected by market time');
assert.ok(table.children[0].textContent.includes('Newest market time'),'Selected row keeps its source');
assert.ok(!table.children[0].textContent.includes('12,00'),'Later capture time does not override market time');
assert.ok(table.children[1].textContent.includes('Veraltet'),'Old successful course is marked stale');
assert.ok(!table.textContent.includes('SOURCE_TIMEOUT')&&!table.textContent.includes('NO_QUOTE'),'Provider errors are hidden by default');
assert.ok(table.children[2].textContent.includes('Kein erfolgreicher Kurs vorhanden'),'Missing successful course is explicit');
assert.doesNotMatch(fs.readFileSync(__dirname+'/../assets/js/isin_bundle.js','utf8'),/(?:root|document)\.querySelector(?:All)?\(["']\[data-isin-details-toggle\]/,'No page-wide details control is mounted');
assert.equal(table.children.length,3,'One row per ISIN is retained');
const rowNames=()=>table.children.map(row=>row.cells[0].textContent);
const originalRows=[...table.children];
const [sortName,sortPrice,sortMarket,sortAge]=sortButtons;
for(const sort of [sortPrice,sortMarket]){
  sort.events.click();
  assert.equal(sort.parentNode.getAttribute('aria-sort'),'ascending');
  assert.deepEqual(rowNames(),['Beta','Alpha','Gamma']);
  sort.events.click();
  assert.equal(sort.parentNode.getAttribute('aria-sort'),'descending');
  assert.deepEqual(rowNames(),['Alpha','Beta','Gamma']);
}
sortAge.events.click();
assert.deepEqual(rowNames(),['Alpha','Beta','Gamma'],'Age orders newest market timestamp first');
sortName.events.click();
sortName.events.click();
assert.deepEqual(rowNames(),['Gamma','Beta','Alpha']);
assert.equal(sortAge.parentNode.getAttribute('aria-sort'),null);
assert.deepEqual([...table.children].reverse(),originalRows,'Sorting reuses existing rows');
sortButtons[4].events.click();
assert.deepEqual(rowNames(),['Beta','Alpha','Gamma'],'Tied stocks retain their previous visible order');
console.log('PASS compact view: market-time quote selection, stale/missing states, no obsolete details toggle');
