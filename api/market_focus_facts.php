<?php
declare(strict_types=1);
namespace Mosa2\MarketFocus;
use PDO;

function facts(PDO $db,string $assetId): array {
    $q=$db->prepare("SELECT c.metric_key,c.value_decimal,c.as_of_at,u.monetary_currency_code AS currency,
            o.field_path,s.display_name FROM m2_fundamental_current c
        JOIN m2_fundamental_observations o ON o.id=c.observation_id AND o.asset_id=c.asset_id
        JOIN m2_fundamental_units u ON u.unit_key=c.unit_key AND u.unit_version=c.unit_version
        JOIN m2_sources s ON s.id=c.source_id
        WHERE c.asset_id=? AND c.period_type='snapshot' AND c.metric_key IN
        ('eps_3m','eps_6m','eps_9m','eps_fy','market_cap_reported','shares_outstanding','parent_equity',
         'dividend_fy','dividend_yield_ttm','price_to_book','fund_accumulating')");
    $q->execute([$assetId]);
    $facts=[];
    foreach($q as $r){
        $url=explode(';url=',$r['field_path'],2)[1]??null;
        $facts[$r['metric_key']]=['value'=>$r['value_decimal'],'date'=>substr($r['as_of_at'],0,10),
            'currency'=>$r['currency'],'source'=>$r['display_name'],'url'=>$url];
    }
    $currency=$facts['parent_equity']['currency']??null;
    if($currency && $currency!=='EUR'){
        $q=$db->prepare("SELECT x.rate,x.market_at,s.base_url FROM m2_market_fx_rates x
            JOIN m2_sources s ON s.id=x.source_id WHERE s.source_key='ecb_euro_reference'
            AND x.base_currency='EUR' AND x.quote_currency=? AND x.rate_type='reference'
            AND x.market_at<=UTC_TIMESTAMP() AND x.market_at>=UTC_TIMESTAMP()-INTERVAL 7 DAY
            ORDER BY x.market_at DESC LIMIT 1");
        $q->execute([$currency]);
        if($r=$q->fetch(PDO::FETCH_ASSOC))$facts['fx']=['value'=>$r['rate'],'date'=>substr($r['market_at'],0,10),
            'market_at'=>$r['market_at'].'Z','currency'=>$currency,'source'=>'EZB','url'=>$r['base_url']];
    }
    $position=$db->prepare("SELECT metadata_json, occurred_at FROM m2_events
        WHERE entity_id=? AND event_type=? AND occurred_at<=UTC_TIMESTAMP(6)
        ORDER BY occurred_at DESC,id DESC LIMIT 1");
    foreach (['position_average_purchase','position_total_invested'] as $type) {
        $position->execute([$assetId,$type]);
        if ($row=$position->fetch(PDO::FETCH_ASSOC)) {
            $snapshot=json_decode($row['metadata_json'],true,16,JSON_THROW_ON_ERROR);
            if (isset($snapshot['value'],$snapshot['currency'])) {
                $facts[$type]=['value'=>$snapshot['value'],'currency'=>$snapshot['currency'],
                    'date'=>substr($row['occurred_at'],0,10),'source'=>'Eigene Position'];
            }
        }
    }
    return $facts;
}
