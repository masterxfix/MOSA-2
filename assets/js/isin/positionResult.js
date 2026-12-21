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
function positionCents(quantity,quote,invested){
  if(quote?.currency!=="EUR"||invested?.currency!=="EUR"||
     (quote.unit!=null&&quote.unit!=="EUR"))return null;
  const q=decimal(quantity?.value),p=decimal(quote.price),cost=decimal(invested.value);
  if(!q||!p||!cost)return null;
  const factor=q.scale*p.scale;
  const total=(q.digits*p.digits*cost.scale-cost.digits*factor)*100n;
  const denom=factor*cost.scale;
  const cents=((total<0n?-total:total)+denom/2n)/denom;
  return total<0n?-cents:cents;
}
const integer=new Intl.NumberFormat("de-DE",{maximumFractionDigits:0});
function positionLabel(cents){
  if(cents==null)return null;
  if(cents===0n)return "Unverändert 0,00 € →";
  const abs=cents<0n?-cents:cents;
  const euros=integer.format(abs/100n)+","+String(abs%100n).padStart(2,"0")+" €";
  return cents>0n?"Gewinn +"+euros+" ↑":"Verlust −"+euros+" ↓";
}
module.exports={positionCents,positionLabel};
