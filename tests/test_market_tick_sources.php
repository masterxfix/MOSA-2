<?php
declare(strict_types=1);
require_once dirname(__DIR__).'/scripts/market_collector/mosa_tick.php';
use function Mosa2\MarketSources\{catalog,scheduled,providerOf,choose};

function sameValue(mixed $expected,mixed $actual,string $case):void {
    if($expected!==$actual)throw new RuntimeException($case.': '.json_encode([$expected,$actual]));
}
$n=0;
$all=catalog();$active=scheduled();
sameValue(['lang_schwarz','tradegate_bsx','boerse_frankfurt_api','twelve_data','eodhd',
    'euronext_delayed','nasdaq_nordic_delayed','london_stock_exchange_delayed',
    'deutsche_boerse_delayed','gettex_delayed','openfigi','nasdaq_us_monthly','datacedar'],array_keys($all),'one source catalog including inactive research candidates');$n++;
sameValue(['lang_schwarz','tradegate_bsx','boerse_frankfurt_api','euronext_delayed','nasdaq_nordic_delayed','london_stock_exchange_delayed','deutsche_boerse_delayed','openfigi','nasdaq_us_monthly','datacedar'],array_keys($active),'scheduled sources');$n++;
sameValue(array_keys($active),array_keys(\Mosa2\MarketSources\scheduled(true)),'Twelve Data excluded even with former authorization flag');$n++;
sameValue(array_keys($active),array_keys(\Mosa2\MarketSources\scheduled(false,true)),'EODHD excluded even with former authorization flag');$n++;
sameValue(array_keys($active),array_keys(\Mosa2\MarketSources\scheduled(true,true)),'both exclusions persist with both flags');$n++;
sameValue('excluded',$all['twelve_data']['status']??null,'Twelve Data marked excluded');$n++;
sameValue('excluded',$all['eodhd']['status']??null,'EODHD marked excluded');$n++;
sameValue(null,providerOf('twelve_data_quote'),'Twelve Data request key excluded');$n++;
sameValue(null,providerOf('eodhd_delayed'),'EODHD delayed request key excluded');$n++;
sameValue(true,$all['london_stock_exchange_delayed']['scheduled'],'London delayed file reader');$n++;
sameValue(array_keys($active),array_keys(\Mosa2\MarketSources\scheduled(true,true)),
    'candidate sources never join old entitlement bypass');$n++;
sameValue(false,\Mosa2\MarketSources\allowed(['request_key'=>'twelve_data_quote',
    'url'=>'https://api.twelvedata.com/quote?isin=SE0000115446'],'SE0000115446'),'Twelve Data URL rejected');$n++;
sameValue(false,\Mosa2\MarketSources\allowed(['request_key'=>'eodhd_search',
    'url'=>'https://eodhd.com/api/search/SE0000115446?api_token=exampletoken123&fmt=json&limit=100'],'SE0000115446'),'EODHD URL rejected');$n++;
sameValue('on_demand',$all['gettex_delayed']['status'],'gettex manual publications');$n++;
sameValue(null,providerOf('yahoo_home_market'),'Yahoo excluded from M2 provider catalog');$n++;
sameValue(false,\Mosa2\MarketSources\allowed(['request_key'=>'yahoo_home_search',
    'url'=>'https://query1.finance.yahoo.com/v1/finance/search?q=SE0000115446&quotesCount=10&newsCount=0'],'SE0000115446'),'Yahoo search never reauthorized');$n++;
sameValue('boerse_frankfurt_api',providerOf('boerse_frankfurt_trade'),'shared Frankfurt key');$n++;
sameValue(['tradegate_quote','tradegate_trade'],$all['tradegate_bsx']['requests'],'shared Tradegate request keys');$n++;
sameValue('tradegate_quote',\Mosa2\MarketSources\singlePreview()['tradegate']['request_key'],'active Tradegate preview uses shared catalog');$n++;
sameValue('boerse_frankfurt_trade',\Mosa2\MarketSources\singlePreview()['frankfurt']['request_key'],'manual Frankfurt uses shared provider catalog');$n++;
sameValue(false,str_contains(file_get_contents(dirname(__DIR__).'/api/isin_quote.php'),'const SOURCES ='),'no duplicate PHP preview provider array');$n++;
sameValue(false,str_contains(file_get_contents(dirname(__DIR__).'/assets/js/isin_bundle.js'),'const providers ='),'no duplicate browser provider array');$n++;
$isin='SE0000115446';
$tradegate='https://www.tradegatebsx.com/orderbuch.php?isin='.$isin;
sameValue(true,\Mosa2\IsinQuote\sourceAllowed(['request_key'=>'tradegate_quote','url'=>$tradegate],$isin),'active Tradegate transport scope');$n++;
sameValue(false,\Mosa2\IsinQuote\sourceAllowed(['request_key'=>'tradegate_quote','url'=>$tradegate],'NO0010081235'),'wrong ISIN');$n++;
sameValue(false,\Mosa2\IsinQuote\sourceAllowed(['request_key'=>'tradegate_quote','url'=>'https://example.org/orderbuch.php?isin='.$isin],$isin),'foreign host');$n++;
sameValue(true,\Mosa2\IsinQuote\sourceAllowed(['request_key'=>'boerse_frankfurt_trade','url'=>'https://api.live.deutsche-boerse.com/v1/data/price_information/single?isin='.$isin.'&mic=XFRA'],$isin),'Frankfurt scope');$n++;
sameValue(false,\Mosa2\IsinQuote\sourceAllowed(['request_key'=>'boerse_frankfurt_trade','url'=>'https://api.live.deutsche-boerse.com/v1/data/price_information/single?isin='.$isin.'&mic=XETR'],$isin),'Frankfurt MIC scope');$n++;
// Historical router regression fixtures supply their provider explicitly.
$active['tradegate_bsx']=$all['tradegate_bsx'];
$now=new DateTimeImmutable('2026-11-12T12:04:07+00:00');
$ts='2026-11-12T12:04:04+00:00';
$captured=['lang_schwarz_page'=>'2026-11-12 12:04:05.000000','tradegate_quote'=>'2026-11-12 12:04:05.000000',
    'tradegate_trade'=>'2026-11-12 12:04:05.000000','boerse_frankfurt_trade'=>'2026-11-12 12:04:05.000000'];
$quote=static fn(string $key,string $provider,float $bid,float $ask):array=>[
    'source_key'=>$key,'provider_key'=>$provider,'provider_label'=>$provider,'venue_label'=>$provider,'data_type'=>'quote',
    'available'=>true,'isin'=>$isin,'currency'=>'EUR','bid'=>$bid,'ask'=>$ask,'mid'=>($bid+$ask)/2,
    'quoted_at'=>$ts,'freshness'=>'fresh','age_seconds'=>3];
$ls=$quote('lang_schwarz_quote','lang_schwarz',5.40,5.60);
$tg=$quote('tradegate_quote','tradegate_bsx',5.49,5.51);
$lab=['sources'=>['lang_schwarz_quote'=>$ls,'tradegate_quote'=>$tg]];
foreach(['stock','etf','fund','other','unknown'] as $kind) {
    $fact=choose($lab,$isin,$kind,$active,$captured,$now);
    sameValue('tradegate_bsx',$fact['provider']??null,'generic '.$kind.' selection');$n++;
    sameValue('5.5',$fact['price']??null,'generic '.$kind.' midpoint');$n++;
}
// The quote winner must not depend on whether the same instrument is tagged stock or ETF.
sameValue(choose($lab,$isin,'stock',$active,$captured,$now),
    choose($lab,$isin,'etf',$active,$captured,$now),'stock/ETF facts identical');$n++;
$reverse=$lab;
$reverse['sources']['lang_schwarz_quote']=$quote('lang_schwarz_quote','lang_schwarz',5.495,5.505);
sameValue('lang_schwarz',choose($reverse,$isin,'stock',$active,$captured,$now)['provider']??null,
    'best narrower quote beats former ETF Tradegate default');$n++;
sameValue(choose($reverse,$isin,'stock',$active,$captured,$now),
    choose($reverse,$isin,'etf',$active,$captured,$now),'ETF receives same Lang & Schwarz winner');$n++;
// A newer quote wins even when its spread is wider; market time is primary.
$latest=$lab;
$latest['sources']['lang_schwarz_quote']['quoted_at']='2026-11-12T12:04:05+00:00';
$latest['sources']['lang_schwarz_quote']['age_seconds']=2;
$latest['sources']['lang_schwarz_quote']['bid']=5.00;
$latest['sources']['lang_schwarz_quote']['ask']=6.00;
$latestCaptured=$captured;
$latestCaptured['lang_schwarz_page']='2026-11-12 12:04:06.000000';
sameValue('lang_schwarz',choose($latest,$isin,'stock',$active,$latestCaptured,$now)['provider']??null,
    'newer quote beats narrower older quote');$n++;
// A newer last trade must not displace a still-current complete quote.
$tradeNewer=$lab;
$tradeNewer['sources']['boerse_frankfurt_trade']=[
    'source_key'=>'boerse_frankfurt_trade','provider_key'=>'boerse_frankfurt_api',
    'provider_label'=>'Börse Frankfurt','venue_label'=>'Frankfurt · XFRA',
    'data_type'=>'last_trade','available'=>true,'isin'=>$isin,'currency'=>'EUR',
    'price'=>5.60,'quoted_at'=>'2026-11-12T12:04:06+00:00',
];
$tradeNewerCaptured=$captured;
$tradeNewerCaptured['boerse_frankfurt_trade']='2026-11-12 12:04:06.500000';
sameValue('tradegate_bsx',choose($tradeNewer,$isin,'stock',$active,$tradeNewerCaptured,$now)['provider']??null,
    'complete quote beats newer last trade');$n++;
// A tighter quote for the wrong security must never displace a valid quote.
$wrong=$lab;
$wrong['sources']['tradegate_quote']['isin']='NO0010081235';
foreach(['stock','etf'] as $kind){
    sameValue('lang_schwarz',choose($wrong,$isin,$kind,$active,$captured,$now)['provider']??null,
        'eligible quote survives rejected tighter quote');$n++;
    $late=$captured;
    $late['tradegate_trade']='2026-11-12 12:04:06.000000';
    sameValue($captured['tradegate_quote'],choose($lab,$isin,$kind,$active,$late,$now)['observed_at']??null,
        'quote receipt is independent of later trades response');$n++;
}
// Berlin market closure is not a hidden exception for ETF quotes.
$night=new DateTimeImmutable('2026-11-12T22:30:07+01:00');
$nightLab=$lab;
foreach($nightLab['sources'] as &$s) $s['quoted_at']='2026-11-12T22:30:04+01:00';
unset($s);
$nightCaptured=['lang_schwarz_page'=>'2026-11-12 21:30:05.000000',
    'tradegate_quote'=>'2026-11-12 21:30:05.000000'];
sameValue(choose($nightLab,$isin,'stock',$active,$nightCaptured,$night),
    choose($nightLab,$isin,'etf',$active,$nightCaptured,$night),
    'outside Berlin ETF shadow window, same generic quote policy');$n++;
sameValue('tradegate_bsx',choose($nightLab,$isin,'etf',$active,$nightCaptured,$night)['provider']??null,
    'generic ETF quote not suppressed solely by Berlin clock');$n++;
$ls['available']=false;$tg['available']=false;
$frankfurt=['source_key'=>'boerse_frankfurt_trade','provider_key'=>'boerse_frankfurt_api','data_type'=>'last_trade',
    'available'=>true,'currency'=>'EUR','price'=>5.52,'quoted_at'=>$ts,'age_seconds'=>3];
$lab=['sources'=>['lang_schwarz_quote'=>$ls,'tradegate_quote'=>$tg,'boerse_frankfurt_trade'=>$frankfurt]];
$fact=choose($lab,$isin,'stock',$active,$captured,$now);
sameValue('boerse_frankfurt_api',$fact['provider']??null,'Frankfurt fallback');$n++;
sameValue($fact,choose($lab,$isin,'etf',$active,$captured,$now),'same last-trade fallback for ETF');$n++;
sameValue([null,null],[$fact['bid']??null,$fact['ask']??null],'last trade never invented midpoint');$n++;
$frankfurt['currency']='USD';
$lab['sources']['boerse_frankfurt_trade']=$frankfurt;
sameValue(null,choose($lab,$isin,'stock',$active,$captured,$now),'no fictitious FX conversion');$n++;
$frankfurt['currency']='EUR';$frankfurt['quoted_at']='2026-11-12T11:00:00Z';
$lab['sources']['boerse_frankfurt_trade']=$frankfurt;
sameValue(null,choose($lab,$isin,'stock',$active,$captured,$now),'stale trade not current');$n++;
$frankfurt['quoted_at']=$ts;$lab['sources']['boerse_frankfurt_trade']=$frankfurt;
$onlyLS=['lang_schwarz'=>$active['lang_schwarz']];
sameValue(null,choose($lab,$isin,'stock',$onlyLS,$captured,$now),'disabled provider does not leak');$n++;
$lab['sources']['tradegate_quote']['available']=true;
$lab['sources']['tradegate_quote']['isin']='NO0010081235';
sameValue('boerse_frankfurt_api',choose($lab,$isin,'etf',$active,$captured,$now)['provider']??null,
    'wrong-ISIN Tradegate does not block valid last trade for ETF');$n++;
sameValue(choose($lab,$isin,'stock',$active,$captured,$now),
    choose($lab,$isin,'etf',$active,$captured,$now),'same fallback despite wrong-ISIN quote');$n++;
$lab['sources']['boerse_frankfurt_trade']['available']=false;
sameValue(null,choose($lab,$isin,'etf',$active,$captured,$now),'ETF wrong-ISIN quote never accepted');$n++;
$lab['sources']['boerse_frankfurt_trade']['available']=true;
$lab['sources']['boerse_frankfurt_trade']['quoted_at']='2026-11-12T12:04:07+00:00';
sameValue(null,choose($lab,$isin,'stock',$active,$captured,$now),'market timestamp after provider receipt');$n++;
$engine=file_get_contents(dirname(__DIR__).'/api/market_source_engine.php');
$tick=file_get_contents(dirname(__DIR__).'/scripts/market_collector/mosa_tick.php');
sameValue(false,str_contains($engine,"return \$isin==='DE0005936124'"),'remove one-ISIN pilot switch');$n++;
sameValue(false,str_contains($tick,'const SOURCES='),'no second scheduled source list');$n++;
$choice=file_get_contents(dirname(__DIR__).'/api/market_sources.php');
sameValue(false,str_contains($choice,"if(\$assetType==='etf')"),'no special ETF selection branch');$n++;
sameValue(false,str_contains($engine,"if(\$assetType==='etf')return fixlabMosaMarketEtfShadowSelection"),
    'vendored provider preview also uses single shared comparison');$n++;
sameValue(true,str_contains($tick,'a.asset_class AS asset_class'),'asset classification taken from catalog');$n++;
sameValue('etf',\Mosa2\MarketSources\resolvedType('unknown',['instrument_type'=>'etf','instrument_type_source'=>'lang_schwarz']),'verified unclassified ETF');$n++;
sameValue('fund',\Mosa2\MarketSources\resolvedType('unknown',['instrument_type'=>'fund','instrument_type_source'=>'lang_schwarz']),'verified unclassified fund');$n++;
sameValue('unknown',\Mosa2\MarketSources\resolvedType('unknown',['instrument_type'=>'etf','instrument_type_source'=>'lang_schwarz_conflict']),'conflicting class stays unknown');$n++;
sameValue('etf',\Mosa2\MarketSources\resolvedType('etf',[]),'declared ETF remains authoritative');$n++;
sameValue('unknown',\Mosa2\MarketSources\resolvedType('unknown',[]),'unclassified identity remains unknown');$n++;
// Exact-ISIN identity enrichment uses the same successful provider responses.
// No name is accepted from an unrelated ISIN, blocked source, or conflicting type.
$identityIsin='SE0000115446';
$tradegateHtml='<table><tr><th>Name</th><th>ISIN</th></tr><tr><td>General Example Holdings AB</td><td>'.$identityIsin.'</td></tr></table>';
$identityLab=[
    'instrument_type'=>'stock','instrument_type_source'=>'lang_schwarz',
    'instrument'=>['isin'=>$identityIsin,'name'=>'GENERAL EXAMPLE'],
    'sources'=>['tradegate_quote'=>['isin'=>$identityIsin]],
    'raw_responses'=>['tradegate_quote'=>['http_status'=>200,'body'=>$tradegateHtml]],
];
$identity=\Mosa2\MarketSources\identityEvidence($identityLab,$identityIsin,$active);
sameValue('General Example Holdings AB',$identity['name'],'trusted full name from matching Tradegate');$n++;
sameValue('tradegate_bsx',$identity['name_source'],'explicit name origin');$n++;
sameValue('equity',$identity['asset_class'],'verified stock class is equity in M2');$n++;
sameValue('lang_schwarz',$identity['class_source'],'verified type provenance');$n++;
sameValue(['name'=>'General Example Holdings AB','asset_class'=>'equity'],
    \Mosa2\MarketSources\identityPatch($identityIsin,$identityIsin,'unknown',$identity),'fills only unknowns');$n++;
sameValue(['name'=>'Manual Preferred Name','asset_class'=>'etf'],
    \Mosa2\MarketSources\identityPatch($identityIsin,'Manual Preferred Name','etf',$identity),'preserves existing curated name and class');$n++;
sameValue(['name'=>'General Example Holdings AB','asset_class'=>'etf'],
    \Mosa2\MarketSources\identityPatch($identityIsin,$identityIsin,'etf',$identity),'does not overwrite existing class');$n++;
$other=$identityLab;
$other['raw_responses']['tradegate_quote']['body']=str_replace($identityIsin,'NO0010081235',$tradegateHtml);
sameValue('GENERAL EXAMPLE',\Mosa2\MarketSources\identityEvidence($other,$identityIsin,$active)['name'],'reject mismatched Tradegate ISIN');$n++;
$other=$identityLab;$other['raw_responses']['tradegate_quote']['http_status']=503;
sameValue('GENERAL EXAMPLE',\Mosa2\MarketSources\identityEvidence($other,$identityIsin,$active)['name'],'reject unsuccessful provider fetch');$n++;
$onlyLs=['lang_schwarz'=>$active['lang_schwarz']];
sameValue('GENERAL EXAMPLE',\Mosa2\MarketSources\identityEvidence($identityLab,$identityIsin,$onlyLs)['name'],'disabled Tradegate cannot supply names');$n++;
$other=$identityLab;$other['instrument_type']='etf';
sameValue('etf',\Mosa2\MarketSources\identityEvidence($other,$identityIsin,$active)['asset_class'],'ETF classified from same search');$n++;
$other=$identityLab;$other['instrument_type_source']='lang_schwarz_conflict';
sameValue(null,\Mosa2\MarketSources\identityEvidence($other,$identityIsin,$active)['asset_class'],'ambiguous class never persisted');$n++;
$other=$identityLab;$other['instrument']['name']='<script>spoof</script>';
$other['raw_responses']['tradegate_quote']['http_status']=503;
sameValue(null,\Mosa2\MarketSources\identityEvidence($other,$identityIsin,$active)['name'],'unsafe names rejected');$n++;
sameValue(['name'=>$identityIsin,'asset_class'=>'unknown'],
    \Mosa2\MarketSources\identityPatch($identityIsin,$identityIsin,'unknown',['name'=>null,'asset_class'=>null]),
    'no evidence means no metadata guess');$n++;
sameValue(false,str_contains(file_get_contents(dirname(__DIR__).'/scripts/market_collector/mosa_tick.php'),'UPDATE m2_entities'),
    'stable ISIN entity identity never renamed');$n++;

sameValue(true,str_contains($tick,"check(\$saved!==false,'identity_readback')"),
    'M2 identity writer uses a boolean check instead of mismatched equality arity');$n++;
// Native currencies are accepted only with a frozen, physically seeded M2 unit.
// GBX is a quote unit of GBP, never a synthetic ISO currency or FX rate.
$nativeRows=[
    ['unit_key'=>'EUR','unit_version'=>1,'status'=>'frozen','monetary_currency_code'=>'EUR'],
    ['unit_key'=>'GBP','unit_version'=>1,'status'=>'frozen','monetary_currency_code'=>'GBP'],
    ['unit_key'=>'GBX','unit_version'=>1,'status'=>'frozen','monetary_currency_code'=>'GBP'],
    ['unit_key'=>'POINT','unit_version'=>1,'status'=>'frozen','monetary_currency_code'=>null],
    ['unit_key'=>'USD','unit_version'=>1,'status'=>'draft','monetary_currency_code'=>'USD'],
];
$native=\Mosa2\MarketSources\unitRegistry($nativeRows);
sameValue(['EUR','GBP','GBX'],array_keys($native),'only frozen monetary units');$n++;
sameValue('GBP',$native['GBX']['currency'],'GBX denominated in GBP');$n++;
$nativeQuote=$quote('tradegate_quote','tradegate_bsx',500.0,504.0);
$nativeQuote['currency']='GBP';
$onlyTradegate=['tradegate_bsx'=>$active['tradegate_bsx']];
$nativeLab=['sources'=>['tradegate_quote'=>$nativeQuote]];
$nativeFact=choose($nativeLab,$isin,'stock',$onlyTradegate,$captured,$now,$native);
sameValue('GBP',$nativeFact['currency']??null,'native GBP currency');$n++;
sameValue('GBP',$nativeFact['quote_unit_key']??null,'native GBP unit route');$n++;
sameValue('502',$nativeFact['price']??null,'native price preserved without synthetic FX');$n++;
$nativeQuote['currency']='GBX';$nativeLab['sources']['tradegate_quote']=$nativeQuote;
$gbxFact=choose($nativeLab,$isin,'stock',$onlyTradegate,$captured,$now,$native);
sameValue('GBP',$gbxFact['currency']??null,'GBX monetary currency is GBP');$n++;
sameValue('GBX',$gbxFact['quote_unit_key']??null,'GBX native quote unit remains explicit');$n++;
sameValue('502',$gbxFact['price']??null,'no silent pence to pounds rewrite');$n++;
$nativeQuote['currency']='USD';$nativeLab['sources']['tradegate_quote']=$nativeQuote;
sameValue(null,choose($nativeLab,$isin,'stock',$onlyTradegate,$captured,$now,$native),
    'unseeded USD is rejected rather than mislabeled EUR');$n++;
$nativeQuote['currency']='GBp';$nativeLab['sources']['tradegate_quote']=$nativeQuote;
sameValue(null,choose($nativeLab,$isin,'stock',$onlyTradegate,$captured,$now,$native),
    'ambiguous pence notation cannot be silently uppercased to GBP');$n++;
$nativeQuote['currency']='EUR';$nativeLab['sources']['tradegate_quote']=$nativeQuote;
sameValue('EUR',choose($nativeLab,$isin,'stock',$onlyTradegate,$captured,$now,$native)['currency']??null,
    'old EUR quote path unchanged');$n++;
$both=$nativeLab;
$both['sources']['lang_schwarz_quote']=$quote('lang_schwarz_quote','lang_schwarz',4.0,6.0);
$both['sources']['tradegate_quote']['currency']='GBP';
$cross=choose($both,$isin,'stock',$active,$captured,$now,$native);
sameValue(true,in_array($cross['currency']??null,['EUR','GBP'],true),
    'independent currency groups are routed without comparing their prices');$n++;
$unavailableUnitRows=[['unit_key'=>'GBP','unit_version'=>1,'status'=>'draft','monetary_currency_code'=>'GBP']];
sameValue([], \Mosa2\MarketSources\unitRegistry($unavailableUnitRows),
    'unfrozen DB units never reach Current');$n++;
foreach(['fund','other'] as $kind){
    $q=['canonical_name'=>$isin,'display_name'=>$isin,'asset_class'=>$kind,
       'identifier_type'=>'isin','identifier_value'=>$isin,'normalized_value'=>$isin,
       'scope_key'=>'','is_primary'=>1];
    sameValue($kind,\Mosa2\MarketIdentity\qualifiedIdentity($q)['asset_class'],
        'general asset identity class '.$kind);$n++;
}
// A transient resource refusal should recover on the regular rotation.
foreach ([''=>900,'local_403_900'=>1800,'local_403_1800'=>3600,
          'local_403_3600'=>14400,'local_403_14400'=>14400,'recovered'=>900] as $prior=>$delay) {
    sameValue($delay,\Mosa2\MosaMarket\localRefusalDelay($prior),'resource backoff '.$prior);$n++;
}
$saturday=new DateTimeImmutable('2026-12-12T11:13:00Z');
$weekend=$quote('lang_schwarz_quote','lang_schwarz',10.10,10.20);
$weekend['quoted_at']=fixlabMosaMarketSourceLabLocalClock('12:09:00',$saturday);
$weekend['age_seconds']=240;
$weekend['freshness']='aging';
$received=['lang_schwarz_page'=>'2026-12-12 11:12:59.000000'];
foreach (['stock','etf'] as $kind) {
    $book=['sources'=>['lang_schwarz_quote'=>$weekend]];
    $chosen=choose($book,$isin,$kind,$active,$received,$saturday);
    sameValue('2026-12-12 11:09:00.000000',$chosen['market_at']??null,'weekend Berlin to UTC');$n++;
    sameValue(null,choose($book,$isin,$kind,$active,$received,$saturday->modify('+61 seconds')),
        'a stale offer cannot pass as a current quote');$n++;
    $book['sources']['lang_schwarz_quote']['quoted_at']='2026-12-12T11:13:01Z';
    sameValue(null,choose($book,$isin,$kind,$active,$received,$saturday),'future market time');$n++;
}
echo 'PASS '.$n.'/'.$n." unified M2 market source scenarios\n";
