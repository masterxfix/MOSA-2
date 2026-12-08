<?php
declare(strict_types=1);
use function Mosa2\Phase2\{connection,check};
require_once __DIR__.'/phase2/postcheck.php';

try {
    $in=json_decode(stream_get_contents(STDIN),true,16,JSON_THROW_ON_ERROR);
    check(preg_match('/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/D',$in['isin'])===1,'isin');
    check(preg_match('/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,10})?$/D',$in['value'])===1 && (float)$in['value']>0,'price');
    $type=$in['type']??'position_average_purchase';
    check(in_array($type,['position_average_purchase','position_total_invested'],true),'position_type');
    $open=fn()=>connection($in['password'],'127.0.0.1',$in['port']);
    $db=$open();
    $db->beginTransaction();
    $asset=$db->prepare("SELECT a.entity_id FROM m2_asset_identifiers i JOIN m2_assets a ON a.entity_id=i.asset_id
        WHERE i.identifier_type='isin' AND i.normalized_value=? AND i.scope_key='' AND i.is_primary=1
        AND i.valid_to IS NULL AND (i.valid_from IS NULL OR i.valid_from<=UTC_TIMESTAMP(6)) AND a.status='active' FOR UPDATE");
    $asset->execute([$in['isin']]);
    $ids=$asset->fetchAll(PDO::FETCH_COLUMN);
    check(count($ids)===1,'registered_asset');
    $read=function(PDO $conn)use($ids,$type){
        $q=$conn->prepare("SELECT metadata_json FROM m2_events WHERE entity_id=? AND event_type=?
                           ORDER BY occurred_at DESC,id DESC LIMIT 1");
        $q->execute([$ids[0],$type]);
        $row=$q->fetchColumn();
        return $row===false?null:json_decode($row,true,16,JSON_THROW_ON_ERROR);
    };
    $snapshot=['currency'=>'EUR','value'=>$in['value'],'origin'=>'manual_opening'];
    $current=$read($db);
    if ($current===null) {
        $q=$db->prepare("INSERT INTO m2_events(event_type,entity_id,occurred_at,observed_at,created_at,metadata_json)
                          VALUES(?,?,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?)");
        $q->execute([$type,$ids[0],json_encode($snapshot,JSON_THROW_ON_ERROR)]);
    } else {
        check($current==$snapshot,'position_already_exists');
    }
    $db->commit();
    check($read($open())==$snapshot,'position_readback');
    echo "Position opening verified on independent connection.\n";
} catch(Throwable $e) {
    if(isset($db) && $db->inTransaction())$db->rollBack();
    fwrite(STDERR,$e instanceof PDOException?'database_error '.$e->getCode():$e->getMessage());
    exit(1);
}
