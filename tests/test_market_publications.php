<?php
declare(strict_types=1);
require dirname(__DIR__).'/scripts/market_collector/mosa_tick.php';
use function Mosa2\MarketFiles\{candidate,instrumentPage};
use function Mosa2\MarketSources\fact;

foreach(['DE0008404005','IE00B1XNHC34'] as $isin){
    $ts='2026-12-02T07:42:00.123456789Z';
    $level=['price'=>12.3,'quantity'=>200,'updateDateAndTime'=>$ts];
    $quote=['instrumentIdentificationCode'=>$isin,'priceNotation'=>'MONE','priceCurrency'=>'EUR','venue'=>'XGAT',
        'side'=>['SELL'=>[['price'=>12.5]+$level],'BUYI'=>[$level]]];
    $item=candidate($quote,$isin);
    $p=$item['provider_key'];
    $f=fact($item,$p,$isin,[$p=>true],[$p=>'2026-12-02 07:58:00'],new DateTimeImmutable('2026-12-02T07:58:01Z'),1800);
    if($f===null||$f['market_at']!=='2026-12-02 07:42:00.123456'||$f['price']!=='12.4')throw new RuntimeException('quote');
    $trade=['MifidInstrumentID'=>$isin,'MifidPriceNotation'=>'MONE','MifidCurrency'=>'NOK','Venue'=>'XOSL',
        'MifidQuantity'=>'150.0','TradeUniqueIdentifier'=>'test1','MifidPrice'=>'1.7600000','TradingDateTime'=>$ts,
        'MmtModificationIndicator'=>'-','MmtContributionToPrice'=>'-'];
    $v=candidate($trade,$isin);
    if($v['provider_key']!=='euronext_xosl_trade_nok'||$v['price']!=='1.7600000')throw new RuntimeException('trade');
    if(candidate(['MmtModificationIndicator'=>'CANC']+$trade,$isin)!==null||candidate($trade,'INVALID')!==null)throw new RuntimeException('cancel');
}
$row=['instrumentIdentificationCode'=>'IE00B1XNHC34','mifidPrice'=>'3.156','mifidQuantity'=>'66',
    'tradingDateAndTime'=>'2026-12-02T10:09:14.857896416Z','priceNotation'=>'','priceCurrency'=>'GBP',
    'venueOfExecution'=>'XLON','transactionIdentificationCode'=>'1569785452185382','mifidFlags'=>',,,ALGO,,,'];
$london=candidate($row,'IE00B1XNHC34');
if($london['provider_key']!=='lseg_xlon_trade_gbp'||$london['price']!=='3.156'
    ||candidate(['mifidFlags'=>'CANC']+$row,'IE00B1XNHC34')!==null)throw new RuntimeException('London trade');
$html='<span item="751@1" field="bidSize">200</span><table><tr><th>Periode</th><td></td><td>52 Wochen</td></tr></table>';
$d=instrumentPage($html,751);
if($d['fields'][0]['instrument_match']!==true||$d['tables'][0]['rows'][0]!==['Periode','','52 Wochen'])throw new RuntimeException('page');
$map=\Mosa2\MarketFiles\mappingResponse('[{"data":[{"figi":"a"},{"figi":"b"}]},{"warning":"No mapping"}]',['ID1','ID2']);
if(array_keys($map)!==['ID1']||count($map['ID1']['data'])!==2)throw new RuntimeException('mapping');
echo "PASS delayed stock/ETF quotes, native trades and complete table cells\n";
