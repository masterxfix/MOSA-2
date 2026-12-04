<?php
$base='/var/www/vhosts/web213.server10.configcenter.info';
$cfg=require $base.'/mosa2-market-write-private/access.php';
if ($cfg['user']!=='h29077_mosa2_test' || $cfg['dsn']!=='mysql:host=127.0.0.1;port=3307;dbname=h29077_mosa2_test;charset=utf8mb4') exit(2);
$db=new PDO($cfg['dsn'],$cfg['user'],$cfg['password'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
unset($cfg);
$allowed=[
    'trades'=>'asset_id fetch_id source_id event_key venue trade_ref event_kind market_at submicro_ns published_at currency price quantity',
    'quote_levels'=>'asset_id fetch_id source_id event_key venue market_at submicro_ns side level_no currency price quantity is_empty',
    'listings'=>'asset_id fetch_id source_id listing_figi composite_figi share_class_figi exchange_code ticker'
];
$start=hrtime(true);
$db->beginTransaction();
$count=0;
foreach($mosa_input['batches'] as $name=>$rows){
    $cols=explode(' ',$allowed[$name]);
    $table='m2_market_'.$name;
    $params=array_map(fn($col)=>$col==='event_key'?'UNHEX(?)':'?',$cols);
    $matches=array_map(fn($col,$param)=>"$col <=> $param",$cols,$params);
    $insert=$db->prepare("INSERT INTO $table (".implode(',',$cols).') VALUES ('.implode(',',$params).')');
    $check=$db->prepare("SELECT id FROM $table WHERE ".implode(' AND ',$matches));
    foreach($rows as $row){
        $values=array_map(fn($col)=>$row[$col],$cols);
        $check->execute($values);
        if($check->fetchColumn()!==false) continue;
        $insert->execute($values);
        $count++;
    }
}
$db->commit();
echo json_encode(['new'=>$count,'ms'=>round((hrtime(true)-$start)/1000000,2)]);
