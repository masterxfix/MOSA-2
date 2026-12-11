<?php
declare(strict_types=1);
// Executed once by the testsite deployment via SSH. All position data stays on Dogado.
try {
    $subscription='/var/www/vhosts/web213.server10.configcenter.info';
    $source=file_get_contents($subscription.'/mosa2-test.scharwerk.de/assets/js/isin_quotes.js');
    if (!preg_match('/const documentedQuantity=\{([^{}]+)\}\[detail\.isin\];/s',$source,$map)
        || !preg_match('/documentedQuantity===undefined\?null:\{date:"(\d{4}-\d{2}-\d{2})"/',$source,$date)) {
        throw new RuntimeException('legacy_format');
    }
    $values=json_decode('{'.preg_replace('/([A-Z]{2}[A-Z0-9]{9}\d):([\d.]+)/','"$1":"$2"',trim($map[1])).'}',true,8,JSON_THROW_ON_ERROR);
    if(count($values)!==2)throw new RuntimeException('legacy_count');
    $cfg=require $subscription.'/mosa2-market-write-private/access.php';
    $db=new PDO($cfg['dsn'],$cfg['user'],$cfg['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
    $db->beginTransaction();
    $asset=$db->prepare("SELECT a.entity_id FROM m2_assets a JOIN m2_asset_identifiers i ON a.entity_id=i.asset_id
        WHERE i.identifier_type='isin' AND i.normalized_value=? AND i.is_primary=1 AND i.scope_key=''
        AND i.valid_to IS NULL AND a.status='active' FOR UPDATE");
    $lookup=$db->prepare("SELECT metadata_json FROM m2_events WHERE entity_id=? AND event_type='position_quantity' AND occurred_at=?");
    $insert=$db->prepare("INSERT INTO m2_events(event_type,entity_id,occurred_at,observed_at,created_at,metadata_json)
        VALUES('position_quantity',?,?,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?)");
    $at=$date[1].' 00:00:00';
    foreach($values as $isin=>$value){
        if(!preg_match('/^\d{1,12}\.\d{1,6}$/D',$value))throw new RuntimeException('quantity');
        $asset->execute([$isin]);$ids=$asset->fetchAll(PDO::FETCH_COLUMN);
        if(count($ids)!==1)throw new RuntimeException('asset');
        $params=[$ids[0],$at];$lookup->execute($params);
        $snap=['value'=>$value,'unit'=>'pieces','origin'=>'manual_opening'];
        if(!$lookup->fetchColumn())$insert->execute([...$params,json_encode($snap,JSON_THROW_ON_ERROR)]);
        $lookup->execute($params);$rows=$lookup->fetchAll(PDO::FETCH_COLUMN);
        if(count($rows)!==1||json_decode($rows[0],true)!=$snap)throw new RuntimeException('readback');
    }
    $db->commit();
    echo "Verified\n";
} catch(Throwable $e){
    if(isset($db)&&$db->inTransaction())$db->rollBack();
    exit(1);
}
