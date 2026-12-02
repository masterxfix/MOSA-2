<?php
declare(strict_types=1);
namespace Mosa2\MarketFiles;

use PDO;
use RuntimeException;
use function Mosa2\Phase2\check;

const BACKEND='dogado_private_market_ndjson_gzip_v1';

function store(PDO $db,string $source,string $asset,string $isin,array $file,array $evidence,string $folder):void {
    $sha=$evidence['sha'];
    check(preg_match('/^[0-9a-f]{64}$/D',$sha)===1,'market_evidence_hash');
    $path=substr($sha,0,2).'/'.$sha.'.ndjson.gz';
    $local=$folder.'/'.$path;
    check(realpath($local)===$local && filesize($local)===$evidence['bytes'] && hash_file('sha256',$local)===$sha,
        'market_evidence_readback');
    $key=hash('sha256',implode("\n",['mifir_minute_v1',$source,$isin,$file['name'],$file['sha']]));
    $existing=$db->prepare('SELECT HEX(f.payload_sha256),HEX(d.sha256) FROM m2_provider_fetches f JOIN m2_files d ON d.id=f.file_id WHERE f.fetch_key=UNHEX(?)');
    $existing->execute([$key]);
    if($row=$existing->fetch(PDO::FETCH_NUM)){
        check(strtolower($row[0])===$file['sha'] && strtolower($row[1])===$sha,'market_evidence_conflict');
        return;
    }
    $insert=$db->prepare("INSERT INTO m2_files
        (entity_id,source_id,storage_backend,storage_key,mime_type,byte_size,sha256,observed_at,created_at)
        VALUES (?,?,?,?,'application/gzip',?,UNHEX(?),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))");
    $insert->execute([$asset,$source,BACKEND,$path,$evidence['bytes'],$sha]);
    $fileId=$db->lastInsertId();
    $insert=$db->prepare("INSERT INTO m2_provider_fetches
        (fetch_key,source_id,asset_id,file_id,payload_sha256,payload_bytes,content_type,observed_at,http_status,parser_key,parser_version,parse_status,created_at)
        VALUES (UNHEX(?),?,?,?,UNHEX(?),?,'application/gzip',UTC_TIMESTAMP(6),200,?,'1','parsed',UTC_TIMESTAMP(6))");
    // Include the official feed and minute in the parser key for traceability.
    $parser='mifir_'.substr($file['name'],0,-8);
    $insert->execute([$key,$source,$asset,$fileId,$file['sha'],$file['bytes'],$parser]);
}

function ingest(PDO $db,string $python,string $folder,string $source,array $assets):array {
    $q=$db->prepare("SELECT stream_key,cursor_value FROM m2_sync_checkpoints WHERE source_id=? AND stream_key LIKE 'mifir:%'");
    $q->execute([$source]);
    $cursors=[];
    foreach($q->fetchAll(PDO::FETCH_KEY_PAIR) as $key=>$value)$cursors[substr($key,6)]=$value;
    $process=proc_open([$python,dirname(__DIR__).'/market_file_ingestion.py'],[['pipe','r'],['pipe','w'],['file','/dev/null','a']],$pipes);
    if(!is_resource($process))throw new RuntimeException('market_evidence_process');
    try{
        $payload=json_encode(['directory'=>$folder,'isins'=>array_keys($assets),'cursors'=>(object)$cursors],JSON_THROW_ON_ERROR);
        check(fwrite($pipes[0],$payload)===strlen($payload),'market_evidence_input');
        fclose($pipes[0]);
        $report=stream_get_contents($pipes[1]);
        fclose($pipes[1]);
    }finally{
        foreach($pipes as $pipe)if(is_resource($pipe))fclose($pipe);
        $status=proc_close($process);
    }
    check($status===0,'market_evidence_download');
    $streams=json_decode($report,true,32,JSON_THROW_ON_ERROR);
    $update=$db->prepare("INSERT INTO m2_sync_checkpoints (source_id,stream_key,cursor_value,updated_at)
        VALUES (?,?,?,UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE cursor_value=?,updated_at=UTC_TIMESTAMP(6)");
    $summary=[];
    foreach($streams as $feed=>$result){
        check(preg_match('/^(DGAT|DFRA|DETR)-(pretrade|posttrade)$/D',$feed)===1,'market_evidence_stream');
        $count=0;
        foreach($result['files'] as $file){
            check(preg_match('/^'.preg_quote($feed,'/').'-[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}_[0-9]{2}\.json\.gz$/D',$file['name'])===1,'market_evidence_filename');
            $db->beginTransaction();
            try{
                foreach($file['assets'] as $isin=>$evidence){
                    check(isset($assets[$isin]),'market_evidence_registered');
                    store($db,$source,$assets[$isin]['id'],$isin,$file,$evidence,$folder);
                    $count+=$evidence['records'];
                }
                $update->execute([$source,'mifir:'.$feed,$file['name'],$file['name']]);
                $db->commit();
            }finally{if($db->inTransaction())$db->rollBack();}
        }
        $summary[$feed]=['files'=>count($result['files']),'records'=>$count,'status'=>$result['status']];
    }
    return $summary;
}
