<?php
declare(strict_types=1);
namespace Mosa2\MarketSources;

use DateTimeImmutable;
use DateTimeZone;

/** One M2 source catalog shared by preview and scheduled market collection.
 * The parsers, timestamps and quote ranking remain the vendored MOSA core.
 * This module has no MOSA runtime dependency and no database capability.
 */
function catalog():array {
    return [
        'lang_schwarz'=>[
            'name'=>'Lang & Schwarz','venue'=>'lang_schwarz_tradecenter','url'=>'https://www.ls-tc.de/de/',
            'requests'=>['lang_schwarz_search','lang_schwarz_page'],'scheduled'=>true,
        ],
        'tradegate_bsx'=>[
            'name'=>'Tradegate BSX','venue'=>'tradegate_bsx','url'=>'https://www.tradegatebsx.com/',
            'requests'=>['tradegate_quote','tradegate_trade'],'scheduled'=>true,
            'preview_alias'=>'tradegate','preview_request'=>'tradegate_quote',
            'preview_label'=>'Tradegate BSX · Mid',
        ],
        'boerse_frankfurt_api'=>[
            'name'=>'Börse Frankfurt','venue'=>'boerse_frankfurt','url'=>'https://api.live.deutsche-boerse.com/v1/',
            'requests'=>['boerse_frankfurt_trade'],'scheduled'=>true,
            'preview_alias'=>'frankfurt','preview_request'=>'boerse_frankfurt_trade',
            'preview_label'=>'Börse Frankfurt · XFRA · Last',
        ],
        'twelve_data'=>[
            'name'=>'Twelve Data','venue'=>'international_isin','url'=>'https://api.twelvedata.com/',
            'requests'=>['twelve_data_quote'],'scheduled'=>false,
            // User decision 12.11.2026: EXCLUDED, not activatable even with credentials.
            'status'=>'excluded','exclusion_reason'=>'insufficient_free_coverage_and_clarity',
            'private_entitlement_required'=>true,
        ],
        'eodhd'=>[
            'name'=>'EODHD · verzögert','venue'=>'eodhd_physical_exchange','url'=>'https://eodhd.com/api/',
            'requests'=>['eodhd_search','eodhd_exchange','eodhd_delayed'],'scheduled'=>false,
            // User decision 12.11.2026: EXCLUDED, not activatable even with credentials.
            'status'=>'excluded','exclusion_reason'=>'free_quota_insufficient_for_m2',
            'private_entitlement_required'=>true,
        ],
        // Research backlog only: not provider adapters, not permitted network requests.
        // Each source needs an individual evidence/rights/ISIN/MIC/unit assessment.
        'euronext_delayed'=>[
            'name'=>'Euronext (inkl. Oslo)','venue'=>'euronext_markets',
            'url'=>'https://www.euronext.com/en/data/pricing-specs-agreements/mifid-ii-compliant-data',
            'requests'=>[],'scheduled'=>true,'status'=>'active',
            'data_role'=>'delayed_market_data',
        ],
        'nasdaq_nordic_delayed'=>[
            'name'=>'Nasdaq Nordic/Baltic','venue'=>'nasdaq_nordic_baltic',
            'url'=>'https://tradereports.nasdaq.com/',
            'requests'=>[],'scheduled'=>true,'status'=>'active',
            'data_role'=>'delayed_market_data',
        ],
        'london_stock_exchange_delayed'=>[
            'name'=>'London Stock Exchange (LSEG)','venue'=>'london_stock_exchange',
            'url'=>'https://dmd.lseg.com/',
            'requests'=>[],'scheduled'=>true,'status'=>'active',
            'data_role'=>'delayed_market_data',
        ],
        'deutsche_boerse_delayed'=>[
            'name'=>'Deutsche Börse (MiFIR-Dateidienst)','venue'=>'deutsche_boerse_publication',
            'url'=>'https://www.mds.deutsche-boerse.com/mds-en/real-time-data/Delayed-data',
            'requests'=>[],'scheduled'=>true,'status'=>'active',
            'feeds'=>['DGAT','DFRA','DETR'],
            'data_role'=>'delayed_market_data',
        ],
        'gettex_delayed'=>[
            'name'=>'gettex (Börse München)','venue'=>'gettex',
            'url'=>'https://www.gettex.de/handel/delayed-data/',
            'requests'=>[],'scheduled'=>false,'status'=>'on_demand',
            'data_role'=>'delayed_market_data',
        ],
        'openfigi'=>[
            'name'=>'OpenFIGI','venue'=>'global_identifiers',
            'url'=>'https://www.openfigi.com/api/documentation',
            'requests'=>[],'scheduled'=>true,'status'=>'active',
            'data_role'=>'instrument_identifiers',
        ],
        'nasdaq_us_monthly'=>[
            'name'=>'Nasdaq US · Monatsvolumen','venue'=>'XNAS',
            'url'=>'https://www.nasdaqtrader.com/trader.aspx?ID=marketsharedaily',
            'requests'=>[],'scheduled'=>true,'status'=>'active','data_role'=>'monthly_matched_volume',
        ],
        'datacedar'=>[
            'name'=>'DataCedar','venue'=>'XHKG','url'=>'https://api.datacedar.com',
            'requests'=>[],'scheduled'=>true,'status'=>'active','data_role'=>'daily_session_volume',
        ],
    ];
}
/** Single-provider aliases derive from the same scheduled-source catalog. */
function singlePreview():array {
    $out=[];
    foreach(catalog() as $key=>$provider){
        if(($provider['status']??'active')!=='active'
            ||!isset($provider['preview_alias'],$provider['preview_request'],$provider['preview_label']))continue;
        $out[$provider['preview_alias']]=[
            'request_key'=>$provider['preview_request'],'label'=>$provider['preview_label'],'source'=>$key,
        ];
    }
    return $out;
}
function scheduled(bool $internationalAuthorized=false,bool $eodhdAuthorized=false):array {
    // The former authorization flags are kept for compatibility with pinned callers,
    // but cannot override an explicit, source-wide user exclusion.
    return array_filter(catalog(),static fn(array $p):bool=>
        $p['scheduled']===true && ($p['status']??'active')==='active');
}
function providerOf(string $key):?string {
    // Only explicitly active providers can resolve to a transport request.
    // Neither excluded sources nor research candidates may send HTTP requests.
    foreach(catalog() as $name=>$provider)
        if(($provider['status']??'active')==='active'
            &&in_array($key,$provider['requests'],true))return $name;
    return null;
}
/** Private delayed API hosts are fixed; the provider token is only transport
 * authorization. ISIN identity is confirmed against the search response. */
function allowedEodhd(array $p,string $key,string $isin):bool {
    if(($p['host']??null)!=='eodhd.com')return false;
    $query=[];parse_str((string)($p['query']??''),$query);
    if(!is_array($query)||($query['fmt']??null)!=='json'
        ||!is_string($query['api_token']??null)
        ||preg_match('/^[A-Za-z0-9_-]{4,128}$/D',$query['api_token'])!==1)return false;
    $path=$p['path']??'';
    return match($key) {
        'eodhd_search'=>count($query)===3&&($query['limit']??null)==='100'&&$path==='/api/search/'.$isin,
        'eodhd_exchange'=>count($query)===2&&$path==='/api/exchanges-list/',
        'eodhd_delayed'=>count($query)===2
            &&preg_match('~^/api/real-time/[A-Za-z0-9][A-Za-z0-9._-]{1,40}\\.[A-Za-z0-9]{1,10}$~D',$path)===1,
        default=>false,
    };
}
/** Exact HTTPS host, path, and ISIN binding: used in both M2 acquisition entrypoints. */
function allowed(array $request,string $isin):bool {
    $key=$request['request_key']??null;$url=$request['url']??null;
    if(!is_string($key)||!is_string($url)||strlen($url)>500||providerOf($key)===null)return false;
    $p=parse_url($url);
    if(!is_array($p)||($p['scheme']??null)!=='https'||isset($p['user'])||isset($p['pass'])
        ||isset($p['fragment'])||($p['port']??443)!==443)return false;
    $host=$p['host']??'';$path=$p['path']??'';
    return match($key) {
        'lang_schwarz_search'=>$url==='https://www.ls-tc.de/_rpc/json/.lstc/instrument/search/main?q='.$isin.'&localeId=2',
        'lang_schwarz_page'=>$host==='www.ls-tc.de'
            &&preg_match('~^/de/(aktie|etf)/[1-9][0-9]{0,18}$~D',$path)===1&&!isset($p['query']),
        'tradegate_quote'=>$url==='https://www.tradegatebsx.com/orderbuch.php?isin='.$isin,
        'tradegate_trade'=>$url==='https://www.tradegatebsx.com/orderbuch_umsaetze.php?isin='.$isin,
        'boerse_frankfurt_trade'=>$url==='https://api.live.deutsche-boerse.com/v1/data/price_information/single?isin='.$isin.'&mic=XFRA',
        'twelve_data_quote'=>$url==='https://api.twelvedata.com/quote?isin='.$isin,
        'eodhd_search','eodhd_exchange','eodhd_delayed'=>allowedEodhd($p,$key,$isin),
        default=>false,
    };
}
/** Apply MOSA's verified source classification when an M2 registration is still unknown.
 * No ISIN allowlist or asset-specific collector; unverified/conflicting types remain unknown.
 */
function resolvedType(string $assetClass,array $lab):string {
    $type=match($assetClass){'equity'=>'stock','etf'=>'etf','fund'=>'fund','other'=>'other',default=>'unknown'};
    if($type!=='unknown')return $type;
    if(($lab['instrument_type_source']??null)!=='lang_schwarz')return 'unknown';
    $found=$lab['instrument_type']??null;
    return in_array($found,['stock','etf','fund','other'],true)?$found:'unknown';
}

/**
 * Exact-ISIN evidence for filling *unresolved* M2 asset metadata.
 * Both source bodies are already in the normal market collection response:
 * no new provider request, sidecar, extra collector or per-ISIN exception.
 */
function identityName(mixed $input,string $isin):?string {
    if(!is_string($input))return null;
    $name=trim(preg_replace('/\s+/u',' ',$input)??'');
    if(strlen($name)<5||strlen($name)>160||$name===$isin
        ||preg_match('/[\p{C}<>]/u',$name)===1
        ||preg_match('/^(tradegate(?: bsx)?|aktien|information|kurssuche|wertpapier|not found)$/iu',$name)===1)
        return null;
    return $name;
}
function identityEvidence(array $lab,string $isin,array $registry):array {
    $class=($lab['instrument_type_source']??null)==='lang_schwarz'
        ? match($lab['instrument_type']??'unknown') {
            'stock'=>'equity','etf'=>'etf','fund'=>'fund','other'=>'other',default=>null
          } : null;
    $ls=null;
    if(isset($registry['lang_schwarz'])&&($lab['instrument']['isin']??null)===$isin)
        $ls=identityName($lab['instrument']['name']??null,$isin);
    $name=$ls;$nameSource=$ls!==null?'lang_schwarz':null;
    $raw=$lab['raw_responses']['tradegate_quote']??[];
    $source=$lab['sources']['tradegate_quote']??[];
    // The input HTML must come from the active exact-ISIN Tradegate request.
    if(isset($registry['tradegate_bsx'])&&($raw['http_status']??null)===200
        &&($source['isin']??null)===$isin&&is_string($raw['body']??null)
        &&strlen($raw['body'])<=2000000){
        try {
            $html=$raw['body'];
            $rows=\Mosa2\IsinQuote\rows($html);
            if(\Mosa2\IsinQuote\column($rows,'ISIN')===$isin){
                $found=\Mosa2\IsinQuote\column($rows,'Name');
                if($found===null&&preg_match_all('~<h[12]\b[^>]*>(.*?)</h[12]>~si',$html,$titles)){
                    foreach($titles[1] as $heading){
                        $candidate=identityName(\Mosa2\IsinQuote\tdText($heading),$isin);
                        if($candidate!==null){$found=$candidate;break;}
                    }
                }
                $full=identityName($found,$isin);
                if($full!==null){$name=$full;$nameSource='tradegate_bsx';}
            }
        }catch(\Throwable) {
            // A broken provider name never affects an otherwise valid quote.
        }
    }
    return ['name'=>$name,'name_source'=>$nameSource,
        'asset_class'=>$class,'class_source'=>$class!==null?'lang_schwarz':null];
}
/** Only fill database placeholders; never overwrite an existing manual identity. */
function identityPatch(string $isin,string $name,string $class,array $evidence):array {
    $verifiedName=identityName($evidence['name']??null,$isin);
    $candidateClass=$evidence['asset_class']??null;
    return [
        'name'=>$name===$isin&&$verifiedName!==null?$verifiedName:$name,
        'asset_class'=>$class==='unknown'&&in_array($candidateClass,['equity','etf','fund','other'],true)
            ?$candidateClass:$class,
    ];
}

/**
 * The normalized quote unit is determined by a versioned, frozen M2 unit.
 * Unseeded currencies are not eligible for the M2 writer, even if the
 * vendored parser recognizes the quote. Never treat GBX as GBP by guessing.
 */
function unitRegistry(array $databaseRows):array {
    require_once __DIR__.'/market_core/selection.php';
    $reference=\Mosa2\QuoteSelection\catalog();
    $result=[];
    foreach($databaseRows as $row){
        $key=$row['unit_key']??null;$version=(string)($row['unit_version']??'');
        $money=$row['monetary_currency_code']??null;
        if(!is_string($key)||($row['status']??null)!=='frozen'||$version!=='1'
            ||!is_string($money)||!preg_match('/^[A-Z]{3}$/D',$money))continue;
        try {
            $unit=\Mosa2\QuoteSelection\unit($reference,$key,$version);
            if($unit['dimension_key']!=='monetary'
                ||$unit['monetary_currency_code']!==$money)continue;
            $result[$key]=['quote_unit_key'=>$key,'quote_unit_version'=>'1','currency'=>$money];
        }catch(\Throwable) {continue;}
    }
    return $result;
}
function persistedUnitRegistry(\PDO $db):array {
    $rows=$db->query("SELECT unit_key,unit_version,monetary_currency_code,status
        FROM m2_units WHERE status='frozen' ORDER BY unit_key,unit_version")->fetchAll(\PDO::FETCH_ASSOC);
    return unitRegistry($rows);
}
/** Existing EUR behavior for offline tests; runtime passes its verified DB units. */
function defaultUnits():array {return ['EUR'=>['quote_unit_key'=>'EUR','quote_unit_version'=>'1','currency'=>'EUR']];}

/** Return the same validated M2 writer fact for every asset and provider. */
function fact(array $source,string $key,string $isin,array $registry,array $captured,
              DateTimeImmutable $now,int $maxAge,?array $units=null):?array {
    $provider=$source['provider_key']??null;
    $units??=defaultUnits();
    $quoteUnit=$source['currency']??null;
    if(!is_string($provider)||!isset($registry[$provider])
        ||($source['available']??false)!==true||($source['source_key']??null)!==$key
        ||!is_string($quoteUnit)||!isset($units[$quoteUnit])
        ||(isset($source['isin'])&&$source['isin']!==$isin))return null;
    // Physical international routing cannot use a synthetic or unknown venue.
    if(in_array($provider,['twelve_data','eodhd'],true)
        &&(!is_string($source['venue_key']??null)
            ||preg_match('/^[A-Z0-9]{4}$/D',$source['venue_key'])!==1))return null;
    $unit=$units[$quoteUnit];
    // L&S returns both observations in one page; Tradegate returns them separately.
    $responseKey=match($key) {
        'lang_schwarz_quote','lang_schwarz_trade'=>'lang_schwarz_page',
        default=>$key,
    };
    $observed=$captured[$responseKey]??null;
    $price=\Mosa2\IsinQuote\asPrice(($source['data_type']??null)==='quote'?$source['mid']??null:$source['price']??null);
    if($observed===null||$price===null||!is_string($source['quoted_at']??null))return null;
    try {
        $market=(new DateTimeImmutable($source['quoted_at']))->setTimezone(new DateTimeZone('UTC'));
        $received=(new DateTimeImmutable($observed,new DateTimeZone('UTC')))->setTimezone(new DateTimeZone('UTC'));
        $age=$now->getTimestamp()-$market->getTimestamp();
    }catch(\Throwable){return null;}
    if($market>$received||$market>$now||$age<0||$age>$maxAge)return null;
    $quote=($source['data_type']??null)==='quote';
    if($quote&&(!is_numeric($source['bid']??null)||!is_numeric($source['ask']??null)
        ||(float)$source['ask']<(float)$source['bid']))return null;
    return [
        'provider'=>$provider,'source_key'=>$key,'data_type'=>$source['data_type']??null,
        'market_at'=>$market->format('Y-m-d H:i:s.u'),
        'observed_at'=>$received->format('Y-m-d H:i:s.u'),
        'currency'=>$unit['currency'],'quote_unit_key'=>$unit['quote_unit_key'],
        'venue_key'=>is_string($source['venue_key']??null)
            &&preg_match('/^[A-Z0-9]{4}$/D',$source['venue_key'])===1
            ?$source['venue_key']:null,
        'price'=>$price,
        'bid'=>$quote?\Mosa2\IsinQuote\asPrice($source['bid']):null,
        'ask'=>$quote?\Mosa2\IsinQuote\asPrice($source['ask']):null,
        'volume'=>null,
    ];
}
/** Choose the newest validated observation without comparing raw prices. */
function latestFacts(array $facts):?array {
    if($facts===[])return null;
    usort($facts,static function(array $left,array $right):int {
        $market=strcmp((string)($right['market_at']??''),(string)($left['market_at']??''));
        if($market!==0)return $market;
        $observed=strcmp((string)($right['observed_at']??''),(string)($left['observed_at']??''));
        if($observed!==0)return $observed;
        $leftQuote=is_numeric($left['bid']??null)&&is_numeric($left['ask']??null);
        $rightQuote=is_numeric($right['bid']??null)&&is_numeric($right['ask']??null);
        if($leftQuote!==$rightQuote)return $rightQuote<=>$leftQuote;
        return strcmp((string)($left['provider']??''),(string)($right['provider']??''));
    });
    return $facts[0];
}
/**
 * One quote-selection policy for every registered ISIN, including stocks and ETFs.
 * Asset class remains identity metadata and never changes price-provider ranking,
 * currency checks, quote freshness or market-hours eligibility.
 * Prefer the newest validated market observation; never invent FX or bid/ask.
 */
function choose(array $lab,string $isin,string $assetType,array $registry,array $captured,
                DateTimeImmutable $now,?array $units=null):?array {
    $units??=defaultUnits();
    $sources=is_array($lab['sources']??null)?$lab['sources']:[];
    // Keep an exact physical MIC, but compare it with other valid facts in
    // the same currency. A venue label alone must never outrank a newer quote.
    // Different currencies remain separate because M2 has no FX conversion.
    $nativeFacts=[];
    foreach(['twelve_data_quote'=>300,'eodhd_delayed'=>1800] as $nativeKey=>$maxNativeAge){
        $native=$sources[$nativeKey]??null;
        if(!is_array($native)||!is_string($native['venue_key']??null)
            ||preg_match('/^[A-Z0-9]{4}$/D',$native['venue_key'])!==1)continue;
        $nativeFact=fact($native,$nativeKey,$isin,$registry,$captured,$now,$maxNativeAge,$units);
        if($nativeFact!==null)$nativeFacts[]=$nativeFact;
    }
    // Route independent complete quotes per native unit, not by comparing
    // raw prices in mutually inconvertible currencies.
    $groups=[];
    $facts=[];
    foreach($sources as $key=>$source){
        if(!is_array($source)||($source['data_type']??null)!=='quote')continue;
        $candidate=fact($source,$key,$isin,$registry,$captured,$now,300,$units);
        if($candidate===null)continue;
        $groups[$source['currency']][$key]=$source;
        $facts[$key]=$candidate;
    }
    $qualifiedQuotes=[];
    foreach($groups as $group){
        $router=\fixlabMosaMarketQuoteRouter($group);
        $key=$router['selected_quote']['source_key']??null;
        if($key!==null)$qualifiedQuotes[]=$facts[$key];
    }
    $alternatives=[];
    foreach(['lang_schwarz_trade','tradegate_trade','boerse_frankfurt_trade','twelve_data_quote'] as $key) {
        if(!isset($sources[$key])||!in_array($sources[$key]['data_type']??null,['last_trade','market_snapshot'],true))continue;
        // Tradegate trades require the same validated ISIN as its quote page.
        if($key==='tradegate_trade'&&($sources['tradegate_quote']['isin']??null)!==$isin)continue;
        $v=fact($sources[$key],$key,$isin,$registry,$captured,$now,300,$units);
        if($v!==null)$alternatives[]=$v;
    }
    // A complete current quote is a live executable indication. Prefer it
    // over a newer last trade, which may remain unchanged while the quote
    // moves. Compare freshness only within the selected fact class.
    if($qualifiedQuotes!==[])return latestFacts($qualifiedQuotes);
    $otherFacts=$alternatives;
    if($nativeFacts!==[]){
        // An international native fact is only comparable to same-currency
        // observations. Preserve the existing native fallback otherwise.
        $currency=$nativeFacts[0]['currency']??null;
        $sameCurrency=array_values(array_filter(
            array_merge($nativeFacts,$otherFacts),
            static fn(array $candidate):bool=>($candidate['currency']??null)===$currency
        ));
        return latestFacts($sameCurrency)??$nativeFacts[0];
    }
    return latestFacts($otherFacts);
}
