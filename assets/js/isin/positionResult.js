"use strict";

// Prices and partial units can have different decimal scales. Subtract the
// invested EUR before rounding the signed result to cents, including half cents.
function decimal(value){
  if(typeof value!=="string"&&typeof value!=="number")return null;
  const m=/^(\d{1,20})(?:\.(\d{1,16}))?$/.exec(String(value));
  if(!m)return null;
  const digits=BigInt(m[1]+(m[2]||""));
  return digits>0n?{digits,scale:10n**BigInt(m[2]?.length||0)}:null;
}
function roundRatio(n,d){
  return n<0n?-roundRatio(-n,d):(n+d/2n)/d;
}
const integer=new Intl.NumberFormat("de-DE",{maximumFractionDigits:0});
function fixed(value,places=2){
  const scale=10n**BigInt(places);
  const digits=String(value%scale).padStart(places,"0");
  return integer.format(value/scale)+","+digits.slice(0,2)+digits.slice(2).replace(/0+$/,"");
}
function sensitivity(cents){
  return cents===0n?"< 0,01 €":"±"+fixed(cents)+" €";
}

// Loss from the cost basis, including any loss already incurred. No last price is needed.
function lossThreshold(quantity,invested,budget){
  if(invested?.currency!=="EUR"||budget?.currency!=="EUR")return null;
  const q=decimal(quantity?.value),cost=decimal(invested.value),limit=decimal(budget.value);
  if(!q||!cost||!limit)return null;
  const basis=cost.digits*limit.scale,loss=limit.digits*cost.scale;
  const amount=fixed(roundRatio(limit.digits*100n,limit.scale))+" €";
  if(loss>basis){
    return {value:"Kein Grenzkurs",note:"Max. Verlust "+fixed(roundRatio(cost.digits*100n,cost.scale))+" €",
      hint:"Das Verlustbudget von "+amount+" übersteigt den Gesamteinsatz. Selbst bei 0 € je Stück wird es nicht erreicht."};
  }
  const price=roundRatio((basis-loss)*q.scale*100000n,cost.scale*limit.scale*q.digits);
  const percent=roundRatio(loss*10000n,basis);
  const share=loss===basis?"−100 %":percent===10000n?"knapp −100 %":percent===0n?"unter 0,01 % Verlust":"−"+fixed(percent)+" %";
  return {
    value:price===0n&&basis>loss?"< 0,00001 €":fixed(price,5)+" €",
    note:share+" vom Einsatz",
    hint:"(Gesamteinsatz − "+amount+" Verlustbudget) ÷ Bestand · einschließlich Buchverlust · ohne Verkaufskosten · keine Order"
  };
}

// Each field requires only its own inputs. A missing quote does not invalidate the cost per unit.
function positionMetrics(quantity,quote,invested){
  const q=decimal(quantity?.value);
  const p=quote?.currency==="EUR" && (quote.unit==null||quote.unit==="EUR")?decimal(quote.price):null;
  const cost=invested?.currency==="EUR"?decimal(invested.value):null;
  // Compare the unrounded EUR quote. Without one, keep the original per-cent scenario.
  const step=p && p.digits>=100n*p.scale?100n:p && p.digits>=10n*p.scale?10n:1n;
  const result={cents:null,marketValue:null,returnLabel:null,threshold:null,distance:null,buffer:false,onePercent:null,stepLabel:step===100n?"1 €":step+" Cent",stepValue:null};
  if(!q)return result;
  result.stepValue=sensitivity(roundRatio(q.digits*step,q.scale));
  if(cost){
    const price=roundRatio(cost.digits*q.scale*1000000n,cost.scale*q.digits);
    result.threshold=price===0n?"< 0,000001 €":fixed(price,6)+" €";
  }
  if(!p)return result;
  const value=q.digits*p.digits,scale=q.scale*p.scale;
  // 1% of the EUR value in cents equals the unscaled EUR value.
  result.marketValue=fixed(roundRatio(value*100n,scale))+" €";
  result.onePercent=sensitivity(roundRatio(value,scale));
  if(!cost)return result;
  const market=value*cost.scale;
  const delta=market-cost.digits*scale;
  result.cents=roundRatio(delta*100n,scale*cost.scale);
  const basisPoints=roundRatio((delta<0n?-delta:delta)*10000n,cost.digits*scale);
  result.returnLabel=delta===0n?"0,00 %":(delta<0n?"−":"+")+
    (basisPoints===0n?"< 0,01":fixed(basisPoints))+" %";
  // Relative move from today's price to break-even, independent of display rounding.
  const gap=roundRatio((delta<0n?-delta:delta)*10000n,market);
  result.buffer=delta>0n;
  result.distance=delta===0n?"Erreicht":gap===0n?"< 0,01 %":(result.buffer?"":"+")+fixed(gap)+" %";
  return result;
}
function positionCents(quantity,quote,invested){
  return positionMetrics(quantity,quote,invested).cents;
}
function positionLabel(cents){
  if(cents==null)return null;
  if(cents===0n)return "Unverändert 0,00 €";
  const abs=cents<0n?-cents:cents;
  const euros=fixed(abs)+" €";
  return (cents>0n?"+":"−")+euros;
}
module.exports={positionCents,positionLabel,positionMetrics,lossThreshold};
