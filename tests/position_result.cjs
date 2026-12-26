"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {positionCents,positionLabel,positionMetrics,lossThreshold}=require("../assets/js/isin/positionResult");
test("Loss threshold is based on the original cost and exact units, never on a new decline from today's price",()=>{
  const calc=(units,cost,loss)=>lossThreshold({value:units},{value:cost,currency:"EUR"},{value:loss,currency:"EUR"});
  const model=calc("3100.123456","1300.30","825.16");
  assert.equal(model.value,"0,15326 €");
  assert.equal(model.note,"−63,46 % vom Einsatz");
  assert.equal(calc(1,"8.33","8.33").value,"0,00 €");
  assert.equal(calc(1,"8.33","8.33").note,"−100 % vom Einsatz");
  assert.equal(calc(1,"8.33","8.34").value,"Kein Grenzkurs");
  assert.equal(calc(1,"8.33","8.34").note,"Max. Verlust 8,33 €");
  assert.equal(calc(1,"100.0000001",100).value,"< 0,00001 €");
  for(const item of [null,"",false,0,Infinity,"1,22",-10]){
    assert.equal(calc(item,100,10),null);
    assert.equal(calc(1,item,10),null);
    assert.equal(calc(1,100,item),null);
  }
  assert.equal(lossThreshold({value:1},{value:100,currency:"USD"},{value:10,currency:"EUR"}),null);
  assert.equal(lossThreshold({value:1},{value:100,currency:"EUR"},{value:10,currency:"USD"}),null);
});
const metrics=(qty,price,cost,currency="EUR")=>positionMetrics(
  {value:qty},{price,currency},{value:cost,currency:"EUR"});
test("Cost per share, distance from the current quote and the two independent sensitivities",()=>{
  assert.deepEqual(metrics("17.5","8","175.01"),{
    cents:-3501n,marketValue:"140,00 €",returnLabel:"−20,00 %",threshold:"10,000571 €",distance:"+25,01 %",buffer:false,onePercent:"±1,40 €",stepLabel:"1 Cent",stepValue:"±0,18 €"
  });
  assert.deepEqual(metrics("5000.50","0.25","1000.10"),{
    cents:25003n,marketValue:"1.250,13 €",returnLabel:"+25,00 %",threshold:"0,20 €",distance:"20,00 %",buffer:true,onePercent:"±12,50 €",stepLabel:"1 Cent",stepValue:"±50,01 €"
  });
  assert.equal(metrics(3,10,30).returnLabel,"0,00 %");
  assert.equal(metrics(3,10,null).marketValue,"30,00 €");
  assert.equal(metrics(3,10,null).returnLabel,null);
  assert.equal(metrics(3,10,30,"HKD").marketValue,null);
  assert.equal(metrics(3,10,30).distance,"Erreicht");
  assert.equal(metrics(3,10,"30.0001").distance,"< 0,01 %");
  assert.equal(metrics("0.12",9,2).stepValue,"< 0,01 €");
  // The actual ratio, not the threshold rounded to six decimals, drives the gap.
  assert.equal(metrics(30000,"0.0001",4).distance,"+33,33 %");
  for(const partial of [metrics(5,null,31),metrics(5,40,31,"USD")]){
    assert.equal(partial.threshold,"6,20 €");
    assert.equal(partial.distance,null);
    assert.equal(partial.onePercent,null);
    assert.equal(partial.stepValue,"±0,05 €");
  }
  assert.equal(metrics(5,10,0).threshold,null);
  assert.equal(metrics(5,10,null).onePercent,"±0,50 €");
  assert.equal(metrics(0,10,31).stepValue,null);
});
test("Absolute move uses unrounded euro thresholds, fractional holdings and one rounding",()=>{
  for(const [price,label,amount] of [
    ["9.9999999999","1 Cent","±0,11 €"],
    ["10.0000000000","10 Cent","±1,11 €"],
    ["99.9999999999","10 Cent","±1,11 €"],
    ["100.0000000000","1 €","±11,09 €"],
    ["824.60","1 €","±11,09 €"]
  ]){
    const m=metrics("11.090535",price,null);
    assert.equal(m.stepLabel,label);
    assert.equal(m.stepValue,amount);
  }
  assert.equal(metrics("11.090535","824.60",null).onePercent,"±91,45 €");
  assert.equal(metrics("0.05","10",null).stepValue,"±0,01 €");
  assert.equal(metrics(2,null,null).stepLabel,"1 Cent");
  assert.equal(metrics(2,197,null,"HKD").stepLabel,"1 Cent");
});
const value=(qty,price,cost,currency="EUR")=>positionCents(
    {value:qty},{price,currency},{value:cost,currency:"EUR"});
test("Open P/L values the real remaining units against total cost including fees",()=>{
  assert.equal(value("50.000001","8.2229","392.75"),1840n);
  assert.equal(value("25","1.009","25.50"),-28n);
  assert.equal(value("10","99.50","995"),0n);
  assert.equal(value("0.001250","1200","1.30"),20n);
  assert.equal(value("100000.123456","0.145352","14000.50"),53472n);
  assert.equal(value("20","95.00","2001"),-10100n);
});
test("A single rounding to cents preserves losses, gains and a neutral zero",()=>{
  assert.equal(value(1,"1.005",1),1n);
  assert.equal(value(1,"0.995",1),-1n);
  assert.equal(value(1,"0.999",1),0n);
  assert.equal(positionLabel(123456n),"+1.234,56 €");
  assert.equal(positionLabel(-125n),"−1,25 €");
  assert.equal(positionLabel(0n),"Unverändert 0,00 €");
  assert.equal(positionLabel(null),null);
});
test("Missing data, non-EUR inputs and invalid units cannot create a position result",()=>{
  for(const x of [undefined,null,Infinity,-5,"",0,"1,1",false,"1e2"]){
    assert.equal(value(x,1,1),null);
    assert.equal(value(1,x,1),null);
    assert.equal(value(1,1,x),null);
  }
  assert.equal(value(1,1,1,"HKD"),null);
  assert.equal(positionCents({value:1},{currency:"EUR",price:10,unit:"GBX"},{currency:"EUR",value:1}),null);
  assert.equal(positionCents({value:1},{currency:"EUR",price:10},{currency:"USD",value:1}),null);
});

test("Result tile follows the current quote, funds, missing facts and the depot filter",t=>{
  const {E}=require("./fixtures/isin_dom.cjs");
  const {createFacts}=require("../assets/js/isin/facts");
  class FactElement extends E {
    get lastElementChild(){return this.children.at(-1);}
    append(...args) {
      super.append(...args.map(x=>typeof x==="string"?Object.assign(new E(),{text:x}):x));
    }
  }
  const original=global.document;
  global.document={createElement:tag=>new FactElement(tag)};
  t.after(()=>{global.document=original;});
  const registeredAssets=new Map([["stock",{instrument_type:"stock"}],["fund",{instrument_type:"etf"}],["watch",{tracking:"watch"}]]);
  const panel=new FactElement();
  const store={registeredAssets,portfolioDay:{market_covered:2,total:2,euro_available:true,
    positions:{stock:{weight:.5,market_weight:.375}}}};
  const {paintFocusFacts}=createFacts({store,root:{querySelector:()=>panel}});
  const snap=value=>({value,date:"2026-01-02",currency:"EUR"});
  const facts={position_quantity:snap(3),position_average_purchase:snap(10),position_total_invested:snap(32),position_loss_budget:snap(8)};
  const paint=(isin,price,fundamentals=facts)=>{
    paintFocusFacts({isin,fundamentals},{price,currency:"EUR"});
    const grid=panel.children[0];
    if(isin!=="watch"){
      const labels=grid.children.map(c=>c.children[0].textContent);
      assert.deepEqual(labels.slice(0,7),["Performance","Schmerzgrenze","Positionswert","Depotanteil","Bestand","Gesamteinsatz","Gewinnschwelle"]);
      assert.equal(labels.length,isin==="fund"?11:10);
      assert.ok(!labels.includes("Ø Kaufpreis") && !labels.includes("Marktkapitalisierung"));
    }
    assert.doesNotMatch(grid.textContent,/PH2|\d{2}\.\d{2}\.\d{4}/);
    for(const box of grid.children){
      if(["Gesamteinsatz","Bestand"].includes(box.children[0].textContent))
        assert.equal(box.children.length,2,"no empty date row");
    }
    return grid.children.find(c=>c.children[0].textContent==="Performance")?.children[1];
  };
  assert.equal(paint("stock",10,{...facts,position_total_invested:snap(30)}).textContent,"Unverändert 0,00 € 0,00 %");
  assert.equal(paint("stock",11).textContent,"+1,00 € +3,13 %");
  const field=label=>panel.children[0].children.find(c=>c.children[0].textContent===label)?.children[1].textContent;
  assert.equal(field("KBV"),undefined);
  for(const [price,label,amount] of [[9.99,"1 Cent","±0,03 €"],[10,"10 Cent","±0,30 €"],
      [100,"1 €","±3,00 €"],[99.99,"10 Cent","±0,30 €"],[9.99,"1 Cent","±0,03 €"]]){
    paint("stock",price);
    assert.equal(field("Kurs ±"+label),amount);
    const movements=panel.children[0].children.filter(c=>c.children[0].textContent.startsWith("Kurs ±"));
    assert.equal(movements.length,2);
    assert.equal(movements[0].children[0].textContent,"Kurs ±1 %");
    assert.ok(movements[1].title.includes("Bestand × "+label));
  }
  paint("stock",11);
  assert.equal(field("Depotanteil"),"37,50 %");
  const rings=()=>panel.children[0].children.flatMap(box=>box.children[1].children)
    .filter(node=>node.className==="focus-weight-ring");
  assert.equal(rings().length,1);
  assert.equal(rings()[0].attributes["aria-hidden"],"true");
  assert.equal(rings()[0].attributes.style,"--portfolio-share:0.375turn");
  for(const part of [.2864,.286401,1,.00001]){
    store.portfolioDay.positions.stock.market_weight=part;
    paint("stock",11);
    assert.equal(rings().length,1);
    assert.equal(rings()[0].attributes.style,"--portfolio-share:"+part+"turn");
  }
  for(const bad of [null,NaN,0,-.1,1.1]){
    store.portfolioDay.positions.stock.market_weight=bad;
    paint("stock",11);
    assert.equal(rings().length,0);
  }
  assert.equal(field("Positionswert"),"33,00 €");
  store.portfolioDay.positions.stock.market_weight=.25;
  paint("stock",11);
  assert.equal(field("Depotanteil"),"25,00 %");
  store.portfolioDay.market_covered=1;
  paint("stock",11);
  assert.equal(field("Depotanteil"),"—");
  assert.equal(rings().length,0);
  assert.match(panel.textContent,/1 von 2 bewertet/);
  store.portfolioDay.market_covered=2;
  paint("stock",11);
  assert.doesNotMatch(panel.textContent,/1 von 2 bewertet/);
  assert.equal(rings().length,1);
  paint("stock",null);
  assert.equal(rings().length,0);
  paint("stock",11);
  assert.equal(field("Schmerzgrenze"),"8,00 €");
  assert.match(panel.textContent,/−25,00.%.?vom Einsatz/);
  assert.equal(field("Puffer bis zur Schwelle"),"3,03 %");
  assert.equal(paint("stock",10.50).dataset.direction,"down");
  assert.equal(field("Schmerzgrenze"),"8,00 €");
  assert.equal(field("Bis zur Gewinnschwelle"),"+1,59 %");
  assert.equal(field("Puffer bis zur Schwelle"),undefined);
  assert.equal(field("Gewinnschwelle"),"10,666667 €");
  assert.equal(paint("fund",12).dataset.direction,"up");
  assert.equal(field("Schmerzgrenze"),"8,00 €");
  assert.equal(panel.children[0].children[1].children[0].textContent,"Schmerzgrenze");
  assert.ok(field("Ertragsverwendung"));
  assert.equal(field("Kurs ±1 %"),"±0,36 €");
  assert.equal(field("Kurs ±10 Cent"),"±0,30 €");
  paint("fund",null,{...facts,position_total_invested:snap(7)});
  assert.equal(field("Schmerzgrenze"),"Kein Grenzkurs");
  assert.match(panel.textContent,/Max. Verlust 7,00/);
  assert.equal(paint("fund",12,{}).textContent,"—");
  assert.equal(field("Schmerzgrenze"),"—");
  assert.doesNotMatch(panel.textContent,/Max. Verlust/);
  assert.equal(field("Gewinnschwelle"),"—");
  assert.equal(paint("watch",10,facts),undefined);
  assert.equal(rings().length,0);
  assert.equal(field("Schmerzgrenze"),undefined);
  assert.equal(field("KBV"),"—");
  assert.equal(field("Gewinnschwelle"),undefined);
  const source={...snap(1),source:"Fonds",url:"https://example.org/fund"};
  paint("fund",12,{...facts,fund_accumulating:source});
  const fund=panel.children[0].children.at(-1);
  const link=fund.children[0].children[0];
  assert.equal(link.href,source.url);
  assert.equal(fund.children[1].textContent,"Thesaurierend");
  paint("fund",12,{...facts,fund_accumulating:snap(0)});
  assert.equal(fund.children[0].children.length,0);
  assert.equal(fund.children[1].textContent,"Ausschüttend");
  assert.equal(paint("stock",10).textContent,"−2,00 € −6,25 %");
});
