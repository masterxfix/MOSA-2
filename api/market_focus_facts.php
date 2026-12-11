<?php
declare(strict_types=1);
namespace Mosa2\MarketFocus;
use PDO;

/** Latest recorded cost and capital per asset at the requested instant. */
function positionSnapshots(PDO $db,array $assetIds,?string $asOf=null): array {
    $result=[];
    foreach(array_chunk(array_unique($assetIds),100) as $ids){
        $marks=implode(',',array_fill(0,count($ids),'?'));
        $until=$asOf===null?'UTC_TIMESTAMP(6)':'?';
        $query=$db->prepare("SELECT e.entity_id,e.event_type,e.occurred_at,e.metadata_json
            FROM m2_assets a
            CROSS JOIN (SELECT 'position_average_purchase' AS kind UNION ALL SELECT 'position_total_invested') kinds
            JOIN m2_events e ON e.id=(
                SELECT p.id FROM m2_events p WHERE p.entity_id=a.entity_id
                AND p.event_type=kinds.kind AND p.occurred_at<=$until
                ORDER BY p.occurred_at DESC,p.id DESC LIMIT 1)
            WHERE a.entity_id IN ($marks)");
        $query->execute($asOf===null?$ids:[$asOf,...$ids]);
        foreach($query as $row)$result[$row['entity_id']][$row['event_type']]=$row;
    }
    return $result;
}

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
    foreach (positionSnapshots($db,[$assetId])[$assetId]??[] as $type=>$row) {
        $snapshot=json_decode($row['metadata_json'],true,16,JSON_THROW_ON_ERROR);
        if (isset($snapshot['value'],$snapshot['currency'])) {
            $facts[$type]=['value'=>$snapshot['value'],'currency'=>$snapshot['currency'],
                'date'=>substr($row['occurred_at'],0,10),'source'=>'Eigene Position'];
        }
    }
    if (($_SERVER['HTTPS']??'')==='on' && is_string($_SERVER['REMOTE_USER']??null) && $_SERVER['REMOTE_USER']!=='') {
        $quantity=$db->prepare("SELECT metadata_json,occurred_at FROM m2_events
            WHERE entity_id=? AND event_type='position_quantity' AND occurred_at<=UTC_TIMESTAMP(6)
            ORDER BY occurred_at DESC,id DESC LIMIT 1");
        $quantity->execute([$assetId]);
        if ($row=$quantity->fetch(PDO::FETCH_ASSOC)) {
            $snapshot=json_decode($row['metadata_json'],true);
            if (($snapshot['unit']??null)==='pieces' && is_numeric($snapshot['value']??null)) {
                $facts['position_quantity']=['value'=>$snapshot['value'],'date'=>substr($row['occurred_at'],0,10),
                    'source'=>'Depotbestand laut bereitgestelltem Beleg'];
            }
        }
    }
    return $facts;
}
