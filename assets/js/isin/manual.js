"use strict";

const { sourceKey, confirmedTypes, validQuote, updateQuote } = require("./quotes");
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

module.exports = { requestAll, applyResult, markRequestFailure };
