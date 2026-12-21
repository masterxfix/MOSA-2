"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {positionCents,positionLabel}=require("../assets/js/isin/positionResult");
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
  assert.equal(positionLabel(123456n),"Gewinn +1.234,56 € ↑");
  assert.equal(positionLabel(-125n),"Verlust −1,25 € ↓");
  assert.equal(positionLabel(0n),"Unverändert 0,00 € →");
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
  const {paintFocusFacts}=createFacts({store:{registeredAssets},root:{querySelector:()=>panel}});
  const snap=value=>({value,date:"2026-01-02",currency:"EUR"});
  const facts={position_quantity:snap(3),position_average_purchase:snap(10),position_total_invested:snap(32)};
  const paint=(isin,price,fundamentals=facts)=>{
    paintFocusFacts({isin,fundamentals},{price,currency:"EUR"});
    const grid=panel.children[0];
    assert.doesNotMatch(grid.textContent,/PH2/);
    return grid.children.find(c=>c.children[0].textContent==="Positionseinsatz")?.children[1];
  };
  assert.equal(paint("stock",11).textContent,"Gewinn +1,00 € ↑");
  assert.equal(paint("stock",10.50).dataset.direction,"down");
  assert.equal(paint("fund",12).dataset.direction,"up");
  assert.equal(paint("fund",12,{}).textContent,"—");
  assert.equal(paint("watch",10,{}),undefined);
  assert.equal(paint("stock",10).textContent,"Verlust −2,00 € ↓");
});
