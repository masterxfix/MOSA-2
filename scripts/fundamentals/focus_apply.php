<?php
declare(strict_types=1);
namespace Mosa2\FocusImport;
use function Mosa2\Phase2\{check,connection};
use function Mosa2\Fundamentals\{query,persist,readback,beginIndependentReadback,validate,storedFile};
require_once __DIR__.'/core.php';
require_once __DIR__.'/focus_fx.php';

/** Reconcile the exact archived input and its projections on the independent connection. */
function alreadyStored(\PDO $reader,string $assetId,array $plan): bool {
    $sources=query($reader,'SELECT id FROM m2_sources WHERE source_key=?',[$plan['source']['source_key']]);
    if(!$sources)return false;
    $meta=$plan['metadata'];$source=(string)$sources[0]['id'];
    $key=\Mosa2\Fundamentals\digest(['fundamental-curated-import-v1',$source,$meta['url'],$meta['sha256'],$meta['observed_at']]);
    $existing=query($reader,'SELECT f.id,fi.storage_key,LOWER(HEX(fi.sha256)) AS evidence FROM m2_provider_fetches f
        JOIN m2_files fi ON fi.id=f.file_id WHERE f.fetch_key=? AND f.asset_id=? AND f.source_id=?',[$key,$assetId,$source]);
    if(!$existing)return false;
    check(count($existing)===1 && $existing[0]['evidence']===$plan['archive']['sha256']
        && $existing[0]['storage_key']===$plan['archive']['storage_key'],'review_evidence_conflict');
    $rows=query($reader,'SELECT o.metric_key,o.as_of_at,o.value_decimal,o.unit_key,o.field_path,o.id,
        c.as_of_at AS current_at,c.observation_id FROM m2_fundamental_observations o
        JOIN m2_fundamental_current c ON c.asset_id=o.asset_id AND c.metric_key=o.metric_key AND c.period_type=o.period_type
        WHERE o.fetch_id=? AND o.asset_id=? AND o.source_id=?',[$existing[0]['id'],$assetId,$source]);
    check(count($rows)===count($plan['observations']),'review_fact_count');
    $byPoint=[];
    foreach($rows as $r)$byPoint[$r['metric_key'].':'.$r['as_of_at']]=$r;
    foreach($plan['observations'] as $fact){
        $r=$byPoint[$fact['metric_key'].':'.$fact['as_of_at']]??null;
        check($r!==null && $r['unit_key']===$fact['unit_key'] && $r['field_path']===$fact['field_path']
            && \Mosa2\Fundamentals\decimal($r['value_decimal'])===\Mosa2\Fundamentals\decimal($fact['value_decimal'])
            && ($r['current_at']>$r['as_of_at'] || (string)$r['observation_id']===(string)$r['id']),'review_fact_conflict');
    }
    return true;
}

function run(array $input): array {
    $plans=$input['plans'];
    check((count($plans)>0 || isset($input['fx'])) && count($plans)<=100,'review_bound');
    $open=fn()=>connection($input['password'],'127.0.0.1',$input['port']);
    $db=$open();
    $reader=$open();
    $digest=$db->query("SELECT LOWER(HEX(checksum)) FROM m2_schema_migrations WHERE version=6")->fetchColumn();
    check($digest===\Mosa2\CollectorSchema5\DIGEST6,'fundamentals_schema');
    check((int)$db->query("SELECT GET_LOCK('m2-fundamentals-pilot',3)")->fetchColumn()===1,'fundamentals_busy');
    $summary=[];
    foreach($plans as $entry){
        $isin=$entry['isin'];$plan=$entry['plan'];
        validate($plan);storedFile($plan);
        $evidence=json_decode($plan['evidence_json'],true,64,JSON_THROW_ON_ERROR);
        check($evidence['issuer']['isin']===$isin,'review_identity');
        $assets=query($db,"SELECT a.entity_id,a.asset_class FROM m2_asset_identifiers i
            JOIN m2_assets a ON a.entity_id=i.asset_id JOIN m2_entities e ON e.id=i.asset_id
            WHERE i.identifier_type='isin' AND i.normalized_value=? AND i.scope_key='' AND i.is_primary=1
            AND i.valid_to IS NULL AND (i.valid_from IS NULL OR i.valid_from<=UTC_TIMESTAMP(6))
            AND a.status='active' AND e.entity_type='asset' AND e.status='active' LIMIT 2",[$isin]);
        if(!$assets){$summary[$isin]='unregistered';continue;}
        check(count($assets)===1 && $assets[0]['asset_class']===$entry['class'],'asset_binding');
        if(alreadyStored($reader,(string)$assets[0]['entity_id'],$plan)){
            $summary[$isin]=($summary[$isin]??0)+count($plan['observations']);
            continue;
        }
        $db->beginTransaction();
        try{
            $receipt=persist($db,$plan,(string)$assets[0]['entity_id'],false);
            readback($db,$receipt);
            $db->commit();
        }finally{if($db->inTransaction())$db->rollBack();}
        beginIndependentReadback($db,$reader);
        try{$facts=readback($reader,$receipt);}finally{$reader->rollBack();}
        $summary[$isin]=($summary[$isin]??0)+count($facts);
    }
    if(isset($input['fx'])){
        $fx=$input['fx'];
        $summary['ECB']=exchangeRates($db,$reader,$fx);
        [$summary['date']]=parseExchangeRates($fx['xml'],gmdate('Y-m-d'),$fx['history_day']??null);
    }
    return $summary;
}
if(realpath($_SERVER['SCRIPT_FILENAME']??'')===__FILE__){
    try{
        $input=json_decode(stream_get_contents(STDIN),true,64,JSON_THROW_ON_ERROR);
        if(($argv[1]??null)==='--check'){
            $sample='<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref"><Cube><Cube time="2026-12-07"><Cube currency="NOK" rate="11.48"/></Cube></Cube></gesmes:Envelope>';
            check(parseExchangeRates($sample,'2026-12-08')===['2026-12-07',['NOK'=>'11.48']],'fx_namespace_regression');
            $series=str_replace('</Cube></Cube>', '</Cube><Cube time="2026-12-08"><Cube currency="NOK" rate="11.51"/></Cube></Cube>', $sample);
            check(parseExchangeRates($series,'2026-12-08','2026-12-07')===['2026-12-07',['NOK'=>'11.48']],'fx_day_selection');
            foreach([null,'2026-12-06'] as $target){
                try{parseExchangeRates($series,'2026-12-08',$target);}
                catch(\Throwable $e){continue;}
                throw new \RuntimeException('fx_ambiguous_or_missing_day');
            }
            foreach($input as $plan){
                $plan['archive']=['storage_key'=>'offline/evidence.json','durable'=>true]+$plan['stored_evidence'];
                validate($plan);storedFile($plan);
            }
        }else echo json_encode(run($input),JSON_THROW_ON_ERROR);
    }
    catch(\Throwable $e){fwrite(STDERR,$e instanceof \PDOException?'database_error: '.$e->getCode():substr($e->getMessage(),0,80));exit(1);}
}
