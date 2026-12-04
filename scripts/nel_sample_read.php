<?php
$asset=(int)$mosa_input['asset'];
$report=[];
foreach(['trades','quote_levels','listings'] as $name){
    $report[$name]=(int)$db->query("SELECT COUNT(*) FROM m2_market_$name WHERE asset_id=$asset")->fetchColumn();
}
$report['fx']=(int)$db->query("SELECT COUNT(*) FROM m2_market_fx_rates")->fetchColumn();
$report['quotes']=$db->query("SELECT venue,side,currency,is_empty,COUNT(*) AS n FROM m2_market_quote_levels WHERE asset_id=$asset GROUP BY venue,side,currency,is_empty")->fetchAll();
$report['examples']=$db->query("SELECT venue,side,currency,price,quantity,market_at FROM m2_market_quote_levels WHERE asset_id=$asset AND is_empty=0 ORDER BY venue,side,id LIMIT 30")->fetchAll();
$report['same_time']=$db->query("SELECT market_at,price,COUNT(DISTINCT trade_ref) AS trades FROM m2_market_trades WHERE asset_id=$asset AND venue='XOSL' GROUP BY market_at,submicro_ns,price HAVING trades>1 ORDER BY trades DESC LIMIT 1")->fetch();
$sql="SELECT trade_ref,currency,price,quantity,market_at FROM m2_market_trades WHERE asset_id=$asset AND venue='XOSL' ORDER BY market_at DESC,submicro_ns DESC,id DESC LIMIT 50";
$report['index']=$db->query("EXPLAIN ".$sql)->fetch()['key'];
$t=hrtime(true);
$recent=$db->query($sql)->fetchAll();
$report['read_ms']=round((hrtime(true)-$t)/1000000,3);
$report['returned']=count($recent);
$report['oslo']=array_values(array_filter($recent,fn($r)=>$r['trade_ref']==='1ZEXOT1SF'));
$report['listing_examples']=$db->query("SELECT exchange_code,ticker,listing_figi FROM m2_market_listings WHERE asset_id=$asset ORDER BY id LIMIT 2")->fetchAll();
echo json_encode($report);
