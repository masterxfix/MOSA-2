<?php
declare(strict_types=1);
use function Mosa2\Phase2\{connection,check};
require_once __DIR__.'/phase2/postcheck.php';

try {
    $in=json_decode(stream_get_contents(STDIN),true,16,JSON_THROW_ON_ERROR);
    check(preg_match('/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/D',$in['isin'])===1,'isin');
    $types=['position_average_purchase','position_total_invested'];
    $values=$in['values']??[($in['type']??$types[0])=>$in['value']];
    $previous=$in['previous']??[];
    $valid=fn($value)=>is_string($value) && preg_match('/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,10})?$/D',$value)===1 && (float)$value>0;
    check($previous ? array_keys($values)===$types && array_keys($previous)===$types : count($values)===1,'position_scope');
    foreach ($values as $type=>$value) check(in_array($type,$types,true) && $valid($value),'position_value');
    foreach ($previous as $value) check($valid($value),'previous_position_value');
    $open=fn()=>connection($in['password'],'127.0.0.1',$in['port']);
    $db=$open();
    $db->beginTransaction();
    $asset=$db->prepare("SELECT a.entity_id FROM m2_asset_identifiers i JOIN m2_assets a ON a.entity_id=i.asset_id
        WHERE i.identifier_type='isin' AND i.normalized_value=? AND i.scope_key='' AND i.is_primary=1
        AND i.valid_to IS NULL AND (i.valid_from IS NULL OR i.valid_from<=UTC_TIMESTAMP(6)) AND a.status='active' FOR UPDATE");
    $asset->execute([$in['isin']]);
    $ids=$asset->fetchAll(PDO::FETCH_COLUMN);
    check(count($ids)===1,'registered_asset');
    $read=function(PDO $conn,string $type)use($ids){
        $q=$conn->prepare("SELECT metadata_json FROM m2_events WHERE entity_id=? AND event_type=?
                           ORDER BY occurred_at DESC,id DESC LIMIT 1");
        $q->execute([$ids[0],$type]);
        $row=$q->fetchColumn();
        return $row===false?null:json_decode($row,true,16,JSON_THROW_ON_ERROR);
    };
    $snapshots=[];
    foreach ($values as $type=>$value) {
        $current=$read($db,$type);
        $snapshot=['currency'=>'EUR','value'=>$value,'origin'=>$previous?'manual_update':'manual_opening'];
        $snapshots[$type]=$snapshot;
        if ($current==$snapshot) continue;
        if ($previous) {
            check(($current['currency']??null)==='EUR' && ($current['value']??null)===$previous[$type],'position_changed');
        } else {
            check($current===null,'position_already_exists');
        }
        $q=$db->prepare("INSERT INTO m2_events(event_type,entity_id,occurred_at,observed_at,created_at,metadata_json)
                          VALUES(?,?,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?)");
        $q->execute([$type,$ids[0],json_encode($snapshot,JSON_THROW_ON_ERROR)]);
    }
    $db->commit();
    $verify=$open();
    $verify->beginTransaction();
    foreach ($snapshots as $type=>$snapshot) check($read($verify,$type)==$snapshot,'position_readback');
    $verify->commit();
    echo "Position values verified on independent connection.\n";
} catch(Throwable $e) {
    if(isset($db) && $db->inTransaction())$db->rollBack();
    fwrite(STDERR,$e instanceof PDOException?'database_error '.$e->getCode():$e->getMessage());
    exit(1);
}
