<?php
declare(strict_types=1);
namespace Mosa2\MarketFocus;
use PDO;

/** Latest recorded pieces, cost and capital per asset at the requested instant. */
function positionSnapshots(PDO $db,array $assetIds,?string $asOf=null): array {
    $result=[];
    foreach(array_chunk(array_unique($assetIds),100) as $ids){
        $marks=implode(',',array_fill(0,count($ids),'?'));
        $until=$asOf===null?'UTC_TIMESTAMP(6)':'?';
        $query=$db->prepare("SELECT e.entity_id,e.event_type,e.occurred_at,e.metadata_json
            FROM m2_assets a
            CROSS JOIN (SELECT 'position_average_purchase' AS kind UNION ALL SELECT 'position_total_invested'
                UNION ALL SELECT 'position_quantity') kinds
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

/** Recorded units take precedence even when costs change. An explicit zero or an
 * invalid position never reopens a holding via historic prices. */
function heldUnits(array $snapshot): ?float {
    if(array_key_exists('position_quantity',$snapshot)){
        $q=json_decode((string)($snapshot['position_quantity']['metadata_json']??''),true);
        if(($q['unit']??null)!=='pieces'||!is_numeric($q['value']??null))return null;
        $units=(float)$q['value'];
    }else{
        $fields=[];
        foreach(['position_total_invested','position_average_purchase'] as $type){
            $value=json_decode((string)($snapshot[$type]['metadata_json']??''),true);
            if(($value['currency']??null)!=='EUR'||!is_numeric($value['value']??null)
                ||!is_finite((float)$value['value'])||(float)$value['value']<=0)return null;
            $fields[]=(float)$value['value'];
        }
        $units=$fields[0]/$fields[1];
    }
    return is_finite($units)&&$units>0?$units:null;
}

/** Absolute portfolio amounts can reveal the size of a holding. */
function canShowHoldings():bool {
    return ($_SERVER['HTTPS']??'')==='on' && is_string($_SERVER['REMOTE_USER']??null) && $_SERVER['REMOTE_USER']!=='';
}

/** A private scenario parameter, independent of trades and market data. */
function lossBudget(string $path): ?array {
    if(!canShowHoldings() || !is_file($path) || is_link($path))return null;
    $raw=@file_get_contents($path,false,null,0,513);
    if($raw===false || strlen($raw)>512)return null;
    $budget=json_decode($raw,true,4);
    $value=$budget['value']??null;
    if(($budget['currency']??null)!=='EUR' || !is_string($value)
        || !preg_match('/^[1-9]\d{0,9}\.\d{2}$/D',$value))return null;
    return ['value'=>$value,'currency'=>'EUR'];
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
        if ($type==='position_quantity') {
            if (canShowHoldings()
                && ($snapshot['unit']??null)==='pieces' && is_numeric($snapshot['value']??null)) {
                $facts[$type]=['value'=>$snapshot['value'],'date'=>substr($row['occurred_at'],0,10),
                    'source'=>'Gespeicherter Depotbestand'];
            }
        } elseif (isset($snapshot['value'],$snapshot['currency'])) {
            $facts[$type]=['value'=>$snapshot['value'],'currency'=>$snapshot['currency'],
                'date'=>substr($row['occurred_at'],0,10),'source'=>'Eigene Position'];
        }
    }
    if(isset($facts['position_quantity'],$facts['position_total_invested'])){
        $budget=lossBudget(dirname(__DIR__,2).'/mosa2-position-private/loss-budget.json');
        if($budget!==null)$facts['position_loss_budget']=$budget;
    }
    return $facts;
}
