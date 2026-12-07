<?php
declare(strict_types=1);
namespace Mosa2\MarketLive;
use PDO;
use Throwable;
use function Mosa2\Phase2\{check,same,qi,connection};
use function Mosa2\MarketIdentity\{planAssetIdentity,planMarketRoute,applyAssetIdentityPlan,applyMarketRoutePlan,matchFields};
require_once __DIR__.'/onboarding.php';
require_once __DIR__.'/../phase3o/live_writer.php';

function strings(array $row): array {foreach($row as &$v)if($v!==null)$v=(string)$v;unset($v);return $row;}
/** Read only the identity, route revisions and timestamp that the scheduled writer can change. */
function scheduledFactState(PDO $p,array $scope): array {
    $isin=$scope['isin'];
    $asset=boundedRows($p,"SELECT a.entity_id,a.display_name,a.asset_class,e.canonical_name
        FROM m2_asset_identifiers i JOIN m2_assets a ON a.entity_id=i.asset_id JOIN m2_entities e ON e.id=a.entity_id
        WHERE i.identifier_type='isin' AND i.normalized_value=? AND i.scope_key=''
          AND i.is_primary=1 AND i.valid_to IS NULL AND a.status='active' AND e.status='active' LIMIT 2",[$isin],1);
    same(count($asset),1,'scheduled_registered_asset');
    $asset=$asset[0];
    $identity=['canonical_name'=>$asset['canonical_name'],'display_name'=>$asset['display_name'],'asset_class'=>$asset['asset_class'],
        'identifier_type'=>'isin','identifier_value'=>$isin,'normalized_value'=>$isin,'scope_key'=>'','is_primary'=>1];
    $state=\Mosa2\MarketIdentity\identityState(new RuntimeStore($p),$identity);
    $sources=boundedRows($p,'SELECT * FROM m2_sources WHERE source_key=? LIMIT 2',[$scope['source_key']],1);
    same(count($sources),1,'scheduled_market_source');
    $assetId=$asset['entity_id'];
    $sourceId=$sources[0]['id'];
    $state['m2_sources']=$sources;
    // Include both uniqueness groups and the outgoing Current route for transition approvals.
    $routes=$p->prepare("SELECT * FROM m2_asset_source_routes WHERE asset_id=?
        OR (source_id=? AND route_type='quote' AND external_key=?) ORDER BY id");
    $routes->execute([$assetId,$sourceId,$scope['external_key']]);
    $state['m2_asset_source_routes']=array_map(__NAMESPACE__.'\\strings',$routes->fetchAll(PDO::FETCH_ASSOC));
    $state['m2_market_current']=boundedRows($p,'SELECT *,HEX(observation_dedupe_key) AS observation_dedupe_key
        FROM m2_market_current WHERE asset_id=? LIMIT 1',[$assetId],1);
    // Keep every matching timestamp across route revisions and legacy formats for conflict and replay checks.
    $facts=$p->prepare('SELECT *,HEX(dedupe_key) AS dedupe_key FROM m2_market_observations
        WHERE asset_id=? AND source_id=? AND market_at=? ORDER BY id');
    $facts->execute([$assetId,$sourceId,$scope['market_at']]);
    $state['m2_market_observations']=array_map(__NAMESPACE__.'\\strings',$facts->fetchAll(PDO::FETCH_ASSOC));
    return $state;
}
function snapshot(PDO $p,array $contract=[]): array {
    require_once __DIR__.'/schema_contract.php';
    $envelope=\Mosa2\CollectorSchema5\envelope($contract['schema_version']??3);$tables=$envelope['tables'];
    // Snapshot and writer remain schema-6 scoped; migration 0007 is verified as
    // an additive, checksum-pinned extension rather than relaxing table integrity.
    $extra=[];
    if(($contract['additive_schema_7']??false)===true){
        check(($contract['schema_version']??null)===6,'schema_extension_contract');
        $extra=\Mosa2\CollectorSchema5\additiveNetworkTables7();
    }
    $actualTables=\Mosa2\Phase2\tables($p);
    $withDetails=$extra!==[] && ($contract['allow_market_details']??false)===true
        && in_array('m2_market_trades',$actualTables,true);
    if($withDetails){
        same(hash_file('sha256',dirname(__DIR__,2).'/docs/database/migrations/0008_market_originals.sql'),
            \Mosa2\CollectorSchema5\DIGEST8,'market_detail_artifact');
        $extra=array_merge($extra,\Mosa2\CollectorSchema5\MARKET_DETAILS);
    }
    $withVolumes = $withDetails && ($contract['allow_session_volumes'] ?? false) === true
        && in_array('m2_market_session_volumes', $actualTables, true);
    if ($withVolumes) {
        $volumeDigest = '0fd2901a29172debce01ae84e3c500ec6af0e469fe31c9f7ac4d41217bf6b6eb';
        same(hash_file('sha256', dirname(__DIR__,2).'/docs/database/migrations/0009_market_session_volumes.sql'), $volumeDigest, 'volume_schema_artifact');
        $extra[] = 'm2_market_session_volumes';
    }
    $expectedTables=array_merge($tables,$extra);sort($expectedTables);
    same($actualTables,$expectedTables,'table_set');$out=[];
    if(isset($contract['scheduled_fact'])){
        same($contract['schema_version'],6,'scheduled_schema');
        $out=scheduledFactState($p,$contract['scheduled_fact']);
        $tables=['m2_schema_migrations','m2_units'];
    }
    foreach($tables as $t){
        $cols=$p->query('SHOW COLUMNS FROM '.qi($t))->fetchAll();$select=[];
        foreach($cols as $c)$select[]=(str_starts_with(strtolower($c['Type']),'binary(')?'HEX('.qi($c['Field']).')':qi($c['Field'])).' AS '.qi($c['Field']);
        $keys=$p->query('SHOW KEYS FROM '.qi($t)." WHERE Key_name='PRIMARY'")->fetchAll();check($keys!==[],'primary_key');
        $out[$t]=array_map(__NAMESPACE__.'\\strings',$p->query('SELECT '.implode(',',$select).' FROM '.qi($t).' ORDER BY '.implode(',',array_map(static fn($k)=>qi($k['Column_name']),$keys)))->fetchAll());
    }
    if(($contract['allow_current']??false)!==true)same($out['m2_market_current'],[],'current_nonempty');
    $versions=$envelope['versions'];$digests=$envelope['digests'];
    if($extra!==[]){
        $versions[]='7';$digests[]=\Mosa2\CollectorSchema5\DIGEST7_NETWORK;
    }
    if($withDetails){
        $versions[]='8';$digests[]=\Mosa2\CollectorSchema5\DIGEST8;
        same($out['m2_schema_migrations'][7]['migration_key']??null,'0008_market_originals','market_detail_migration');
    }
    if ($withVolumes) {
        $versions[] = '9';
        $digests[] = $volumeDigest;
        same($out['m2_schema_migrations'][8]['migration_key'] ?? null, '0009_market_session_volumes', 'volume_migration');
    }
    same(array_column($out['m2_schema_migrations'],'version'),$versions,'ledger_versions');
    foreach($out['m2_schema_migrations'] as $i=>$row)same(strtolower($row['checksum']),$digests[$i],'ledger_checksum');
    if(($contract['schema_version']??3)>=5){
        if($contract['schema_version']===6){
            if($extra!==[])\Mosa2\CollectorSchema5\ledger7Network(array_slice($out['m2_schema_migrations'],0,7));
            else \Mosa2\CollectorSchema5\ledger6($out['m2_schema_migrations']);
            require_once __DIR__.'/schema6.php';
            \Mosa2\CollectorSchema6\database($p,$extra);
        }
        else \Mosa2\CollectorSchema5\ledger5($out['m2_schema_migrations']);
        \Mosa2\CollectorSchema5\lockedDatabase($p);
    }
    $seed=json_decode(file_get_contents(dirname(__DIR__,2).'/docs/database/seeds/0001_market_units_v1.json'),true,32,JSON_THROW_ON_ERROR);
    foreach($seed['definitions'] as $d){$rows=array_values(array_filter($out['m2_units'],static fn($r)=>$r['unit_key']===$d['unit_key']&&$r['unit_version']===$d['unit_version']));same(count($rows),1,'seed_binding');
        foreach($d as $k=>$v)if($k!=='definition_reference')check(array_key_exists($k,$rows[0])&&($k==='definition_sha256'?strtolower($rows[0][$k])===$v:$rows[0][$k]===$v),'seed_definition');}
    return $out;
}
function completePlan(array $state,array $m): array {
    $policy=$m['policy']??'ONBOARD_NEW_ROUTE';check(in_array($policy,['ONBOARD_NEW_ROUTE','USE_EXISTING_ROUTE'],true),'live_policy');
    $asset=planAssetIdentity($state,$m['identity']);check($asset['decision']!=='CONFLICT','asset_plan_conflict');
    if($policy==='USE_EXISTING_ROUTE')same($asset['decision'],'EXISTING_MATCH','existing_asset_required');
    $c=\Mosa2\Phase3D\candidate($m['route_evidence']);$key=$c['proposed_source_key'];
    $sources=array_values(array_filter($state['m2_sources'],static fn($r)=>$r['source_key']===$key));same(count($sources),1,'qualified_source');
    check(matchFields($sources[0],['source_type'=>'market_data','enabled'=>1]),'source_semantics');
    same($m['identity']['normalized_value'],$m['route_evidence']['row']['isin'],'asset_route_identity');
    // Preserve the historical ISIN contract; symbols require explicit qualified binding.
    if(!array_key_exists('request_identity_field',$m)){
        same($m['instrument'],$m['identity']['normalized_value'],'request_identity');
    }else{
        $requestField=$m['request_identity_field'];
        check(in_array($requestField,['isin','symbol'],true),'request_identity_field');
        check(is_string($m['instrument'])&&strlen($m['instrument'])>=1&&strlen($m['instrument'])<=128,'request_identity');
        same($m['instrument'],$m['route_evidence']['proof']['external_identity'][$requestField]??null,'request_identity');
        if($requestField==='isin')same($m['instrument'],$m['identity']['normalized_value'],'request_identity');
        else{
            $ids=array_values(array_filter($state['m2_asset_identifiers'],static fn($r)=>
                in_array($r['identifier_type'],['ticker','symbol'],true)
                &&$r['normalized_value']===$m['instrument']&&$r['identifier_value']===$m['instrument']
                &&$r['scope_key']===$sources[0]['source_key']&&$r['source_id']===$sources[0]['id']
                &&$r['valid_to']===null));
            same(count($ids),1,'request_identity_ambiguous_or_missing');
            same($ids[0]['asset_id'],$asset['asset_id'],'request_identity_asset');
        }
    }
    $unit=$m['unit_binding'];$unitRows=array_values(array_filter($state['m2_units'],static fn($r)=>matchFields($r,['unit_key'=>$unit['quote_unit_key'],'unit_version'=>$unit['quote_unit_version'],'unit_contract_version'=>$unit['unit_contract_version']])));same(count($unitRows),1,'quote_unit_exists');
    same($unitRows[0]['monetary_currency_code'],$m['route_evidence']['row']['currency'],'quote_currency');
    $qualified=['asset_id'=>$asset['asset_id'],'source_id'=>$sources[0]['id'],'route_type'=>'quote','priority'=>0,'enabled'=>$m['route_enabled']??0,'evidence'=>$m['route_evidence']];
    $route=planMarketRoute($state['m2_asset_source_routes'],$qualified,$unit);
    same($route['decision'],$policy==='USE_EXISTING_ROUTE'?'EXISTING_MATCH':'CREATE_REVISION','policy_route_required');
    return ['policy'=>$policy,'asset'=>$asset,'source'=>['decision'=>'EXISTING_MATCH','source_id'=>$sources[0]['id']],
        'qualified_route'=>$qualified,'route'=>$route,'unit_binding'=>$unit,
        'provider_request'=>['adapter_module'=>$m['adapter_module'],'adapter_class'=>$m['adapter_class'],'instrument'=>$m['instrument'],'count'=>1],
        'writer_path'=>'Collector/Adapter/Normalizer/Phase3N INSERT; stored DUPLICATE_UNCHANGED',
        'deltas'=>$asset['deltas']+['m2_asset_source_routes'=>$policy==='USE_EXISTING_ROUTE'?0:1,'m2_market_observations'=>1]];
}
function bridge(array $config,array $request): array {
    if(isset($config['request_script']))$request['request_script']=$config['request_script'];
    $p=proc_open([$config['python'],$config['project'].'/scripts/market_collector/live_bridge.py'],[0=>['pipe','r'],1=>['pipe','w'],2=>['pipe','w']],$pipes,$config['project'],
        ['PATH'=>$config['runtime_path'],'PYTHONDONTWRITEBYTECODE'=>'1']);check(is_resource($p),'bridge_process');
    $wire=json_encode($request,JSON_THROW_ON_ERROR);check(fwrite($pipes[0],$wire)===strlen($wire),'bridge_input');fclose($pipes[0]);
    $out=stream_get_contents($pipes[1]);$err=stream_get_contents($pipes[2]);fclose($pipes[1]);fclose($pipes[2]);same(proc_close($p),0,'bridge_exit');same($err,'','bridge_stderr');
    $reply=json_decode($out,true,512,JSON_THROW_ON_ERROR);check(($reply['ok']??false)===true,'bridge_'.$request['action']);return $reply;
}
function routeBinding(array $r): array {return array_intersect_key($r,array_flip(array_merge(['id','asset_id','source_id','route_revision'],\Mosa2\MarketIdentity\UNIT_FIELDS)));}
function existing(array $rows): array {
    $out=[];foreach($rows as $r){$version=$r['observation_format_version']===null?1:(int)$r['observation_format_version'];
        $fields=$version===1?\Mosa2\Phase3O\CORE:array_merge(\Mosa2\Phase3O\CORE,\Mosa2\Phase3O\UNITS);
        $out[]=['format_version'=>$version,'payload'=>array_intersect_key($r,array_flip($fields)),'dedupe_key'=>['$bytes'=>base64_encode(hex2bin($r['dedupe_key']))]];
    }return $out;
}
function compareDelta(array $before,array $after,array $plan,array $inserted): void {
    foreach($plan['deltas'] as $t=>$n){same(count($after[$t]),count($before[$t])+$n,'delta_'.$t);
        $old=[];foreach($before[$t] as $r)$old[$r[$t==='m2_assets'?'entity_id':'id']]=$r;
        $new=[];foreach($after[$t] as $r){$key=$r[$t==='m2_assets'?'entity_id':'id'];if(isset($old[$key]))same($r,$old[$key],'old_fact_changed');else $new[]=$r;}
        same($new,$inserted[$t]??[],'exact_new_rows');$after[$t]=$before[$t];
    }same($after,$before,'unplanned_delta');
}
/** One read-only plan, one provider acquisition, one atomic business transaction, one independent readback. */
function proofRun(string $privateRoot,string $password,array $config,array $manifest,?callable $acquisitionGate=null,?callable $connect=null,?callable $invoke=null): array {
    $capture=static fn(PDO $db)=>snapshot($db,$config['state_contract']??[]);
    $connect??=static fn()=>connection($password,$config['db_host']??'127.0.0.1',$config['db_port']??3307);
    $invoke??=__NAMESPACE__.'\\bridge';
    $r=['ok'=>false,'stage'=>'preflight','database_connections'=>0,'provider_requests'=>0,'committed'=>false,'rollback'=>null];
    $p=null;$locked=false;$baseline=null;$plan=null;$inserted=[];$lockKey=null;
    try {
        $r['database_connections']++;$p=$connect();
        $lockKey='m2-live:'.substr(hash('sha256',\Mosa2\Phase3D\json(\Mosa2\MarketIdentity\identifierKey($manifest['identity']))),0,48);
        $q=$p->prepare('SELECT GET_LOCK(?,0)');$q->execute([$lockKey]);$locked=(int)$q->fetchColumn()===1;check($locked,'identifier_lock_busy');
        $p->exec('SET TRANSACTION READ ONLY');$p->beginTransaction();
        try{$baseline=$capture($p);$plan=completePlan($baseline,$manifest);
            $indexes=[];foreach($p->query('SHOW INDEX FROM m2_asset_source_routes')->fetchAll() as $index)if((int)$index['Non_unique']===0)$indexes[$index['Key_name']][]=$index['Column_name'];
            check(in_array(['source_id','route_type','external_key','route_revision'],$indexes,true)&&in_array(['asset_id','source_id','route_type','route_revision'],$indexes,true),'route_unique_contracts');
        }finally{if($p->inTransaction())$p->rollBack();}
        if($acquisitionGate===null)\Mosa2\CollectorSchema5\acquisitionAllowed($config['state_contract']??[]);
        else $acquisitionGate($config,$baseline,$plan);
        $r['stage']='provider';$acquired=$invoke($config,['action'=>'fetch','private_root'=>$privateRoot,'php_cli'=>$config['php']]);$r['provider_requests']=1;
        $r['stage']='transaction';$p->beginTransaction();
        try {
            same($capture($p),$baseline,'preflight_drift');same(completePlan($baseline,$manifest),$plan,'plan_drift');
            $now=(new \DateTimeImmutable('now',new \DateTimeZone('UTC')))->format('Y-m-d H:i:s.u');$store=new \Mosa2\MarketIdentity\PdoStore($p);
            $asset=applyAssetIdentityPlan($store,$plan['asset'],$now);$route=strings(applyMarketRoutePlan($store,$plan['route'],$asset['asset_id'],$now));$binding=routeBinding($route);
            $writer=$invoke($config,['action'=>'plan','acquired'=>$acquired,'route'=>$binding,'created_at'=>$now,'existing'=>existing($baseline['m2_market_observations']),'allow_duplicate'=>($config['allow_duplicate']??false)===true])['plan'];
            $r['writer']=$writer['decision'];
            if($writer['decision']==='INSERT'){
                \Mosa2\Phase3O\executePlan($p,$writer,$binding,$now);$observationId=$p->lastInsertId();
            }else{
                same($config['allow_duplicate']??false,true,'duplicate_not_approved');same($writer['decision'],'DUPLICATE_UNCHANGED','writer_decision');
                $key=strtoupper(bin2hex(base64_decode($writer['dedupe_key']['$bytes'],true)));
                $old=array_values(array_filter($baseline['m2_market_observations'],static fn($row)=>$row['dedupe_key']===$key));same(count($old),1,'duplicate_origin');
                $observationId=$old[0]['id'];$plan['deltas']['m2_market_observations']=0;
            }
            $r['observation_id']=$observationId;
            $state=$capture($p);$rows=array_values(array_filter($state['m2_market_observations'],static fn($row)=>$row['id']===$observationId));same(count($rows),1,'observation_readback');$observation=$rows[0];
            if($writer['decision']==='INSERT'){$expected=\Mosa2\Phase3O\insertValues($writer,$binding,$now);$expected['dedupe_key']=strtoupper(bin2hex($expected['dedupe_key']));same($observation,['id'=>$observationId]+strings($expected),'observation_exact');}
            else same(array_intersect_key($observation,$writer['normalized']),strings($writer['normalized']),'duplicate_payload');
            $stored=array_intersect_key($observation,array_flip(array_merge(\Mosa2\Phase3O\CORE,\Mosa2\Phase3O\UNITS)));
            $replay=$invoke($config,['action'=>'replay','route'=>$binding,'stored'=>$stored,'created_at'=>$now,'existing'=>existing($state['m2_market_observations'])])['plan'];
            same($replay['decision'],'DUPLICATE_UNCHANGED','replay');same($replay['canonical_bytes'],$writer['canonical_bytes'],'replay_canonical');same($replay['dedupe_key'],$writer['dedupe_key'],'replay_key');
            foreach($plan['deltas'] as $t=>$delta){$pk=$t==='m2_assets'?'entity_id':'id';$oldIds=array_column($baseline[$t],$pk);$inserted[$t]=array_values(array_filter($state[$t],static fn($row)=>!in_array($row[$pk],$oldIds,true)));}
            compareDelta($baseline,$capture($p),$plan,$inserted);same($p->commit(),true,'commit');$r['committed']=true;
            $r+=['observation_id'=>$observationId,'policy'=>$plan['policy'],'asset_plan'=>$plan['asset']['decision'],'route_plan'=>$plan['route']['decision'],'route_revision'=>$plan['route']['row']['route_revision'],'writer'=>$writer['decision'],'replay'=>'DUPLICATE_UNCHANGED','deltas'=>$plan['deltas']];
        }catch(Throwable $e){if($p->inTransaction())$r['rollback']=$p->rollBack();throw $e;}
    }catch(Throwable $e){$r['failure']=$e->getMessage();}
    finally {
        $r['provider_requests']=is_file($privateRoot.'/provider-consumed.lock')?1:0;
        if($locked&&$p!==null){try{$q=$p->prepare('SELECT RELEASE_LOCK(?)');$q->execute([$lockKey]);same((int)$q->fetchColumn(),1,'lock_release');}catch(Throwable $e){$r['cleanup_failure']=$e->getMessage();}}
        $p=null;
        if($baseline!==null&&($r['committed']||$r['rollback']===true)){
            if($r['committed'])$r['stage']='readback';
            try{$r['database_connections']++;$read=$connect();$read->exec('SET TRANSACTION READ ONLY');$read->beginTransaction();
                try{$after=$capture($read);if($r['committed'])compareDelta($baseline,$after,$plan,$inserted);else same($after,$baseline,'rollback_delta');}
                finally{if($read->inTransaction())$read->rollBack();$read=null;}
                $r['readback']='PASS';$r['private_evidence']=['plan'=>$plan,'baseline'=>$baseline,'after'=>$after,'inserted'=>$inserted,'writer'=>$writer??null];
            }catch(Throwable $e){$r['readback_failure']=$e->getMessage();}
        }
        unset($password);$r['ok']=$r['committed']&&($r['readback']??null)==='PASS'&&!isset($r['failure'])&&!isset($r['cleanup_failure'])&&!isset($r['readback_failure']);
    }return $r;
}
require_once __DIR__.'/runtime_persistence.php';
/** Exhaustive evidence is an explicit test/proof operation, never the runtime default. */
function run(string $privateRoot,string $password,array $config,array $manifest): array {
    $mode=$config['verification_mode']??'runtime';check(in_array($mode,['runtime','proof'],true),'verification_mode');
    if($mode==='proof')return proofRun($privateRoot,$password,$config,$manifest);
    $consumed=is_file($privateRoot.'/provider-consumed.lock');
    try{$result=runtimeRun($privateRoot,$config,$manifest,static fn()=>connection($password,$config['db_host']??'127.0.0.1',$config['db_port']??3307),__NAMESPACE__.'\\bridge');
        $result['provider_requests']=!$consumed&&is_file($privateRoot.'/provider-consumed.lock')?1:0;return $result;}
    finally{unset($password);}
}

/** Complete, ordered, registry-backed qualification before the first acquisition. */
function qualifyBatch(array $state,array $selection,callable $manifestFactory): array {
    check(array_is_list($selection)&&count($selection)>=1&&count($selection)<=10,'batch_size');
    $seen=[];$prepared=[];
    foreach($selection as $isin){
        check(is_string($isin)&&\Mosa2\Phase3D\isinValid($isin),'batch_selection');
        check(!isset($seen[$isin]),'batch_duplicate_identifier');$seen[$isin]=true;
        $ids=array_values(array_filter($state['m2_asset_identifiers'],static fn($r)=>$r['identifier_type']==='isin'&&$r['normalized_value']===$isin&&$r['scope_key']===''));
        same(count($ids),1,'batch_existing_asset');$id=$ids[0]['asset_id'];
        $assets=array_values(array_filter($state['m2_assets'],static fn($r)=>$r['entity_id']===$id));
        same(count($assets),1,'batch_existing_asset');check(in_array($assets[0]['asset_class'],['equity','etf'],true),'batch_qualified_class');
        $m=$manifestFactory($state,['isin'=>$isin,'name'=>$assets[0]['display_name']]);
        same($m['policy']??null,'USE_EXISTING_ROUTE','batch_qualification');
        $plan=\Mosa2\MarketLive\completePlan($state,$m);
        same($plan['asset']['decision'],'EXISTING_MATCH','batch_existing_asset');
        same($plan['route']['decision'],'EXISTING_MATCH','batch_qualification');
        $prepared[]=['isin'=>$isin,'name'=>$assets[0]['display_name'],'manifest'=>$m];
    }
    return $prepared;
}
