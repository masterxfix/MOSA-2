<?php
declare(strict_types=1);
namespace Mosa2\FocusImport;
use function Mosa2\Phase2\{check,connection};
use function Mosa2\Fundamentals\{query,persist,readback,beginIndependentReadback,validate,storedFile};
require_once __DIR__.'/core.php';
require_once __DIR__.'/focus_fx.php';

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
    if(isset($input['fx']))$summary['ECB']=exchangeRates($db,$reader,$input['fx']);
    return $summary;
}
if(realpath($_SERVER['SCRIPT_FILENAME']??'')===__FILE__){
    try{
        $input=json_decode(stream_get_contents(STDIN),true,64,JSON_THROW_ON_ERROR);
        if(($argv[1]??null)==='--check'){
            foreach($input as $plan){
                $plan['archive']=['storage_key'=>'offline/evidence.json','durable'=>true]+$plan['stored_evidence'];
                validate($plan);storedFile($plan);
            }
        }else echo json_encode(run($input),JSON_THROW_ON_ERROR);
    }
    catch(\Throwable $e){fwrite(STDERR,$e instanceof \PDOException?'database_error: '.$e->getCode():substr($e->getMessage(),0,80));exit(1);}
}
