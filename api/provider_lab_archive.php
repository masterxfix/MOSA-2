<?php
declare(strict_types=1);
namespace Mosa2\ProviderLab;
require_once __DIR__.'/market_registry_model.php';

function attachArchives(array $payload):array {
    $root=dirname(__DIR__,2);
    $isin=$payload['isin'];
    try {
        $db=\Mosa2\MarketRegistry\connection('read',$root);
        $db->exec('SET TRANSACTION READ ONLY');
        $db->beginTransaction();
        $find=$db->prepare("SELECT d.storage_key,LOWER(HEX(d.sha256)) AS sha,f.observed_at
            FROM m2_asset_identifiers i JOIN m2_provider_fetches f ON f.asset_id=i.asset_id
            JOIN m2_sources s ON s.id=f.source_id JOIN m2_files d ON d.id=f.file_id AND d.entity_id=i.asset_id
            WHERE i.identifier_type='isin' AND i.normalized_value=? AND i.scope_key='' AND i.valid_to IS NULL
            AND s.source_key=? AND d.storage_backend='dogado_private_market_ndjson_gzip_v1'
            ORDER BY f.observed_at DESC,f.id DESC LIMIT 1");
    } catch (\Throwable) { $find=null; }
    foreach($payload['providers'] as &$provider){
        $definition=\Mosa2\MarketSources\scheduled()[$provider['key']];
        if(!in_array($definition['data_role']??'',['instrument_identifiers','delayed_market_data'],true))continue;
        try {
            if(!$find)throw new \RuntimeException();
            $find->execute([$isin,'provider:'.$provider['key']]);
            $file=$find->fetch();
            if(!$file){$provider['archive']=['status'=>'Kein archivierter Treffer für diese ISIN.'];continue;}
            $hash=$file['sha'];
            $key=substr($hash,0,2).'/'.$hash.'.ndjson.gz';
            $path=$root.'/private/mosa2-collector/periodic/state/market-evidence/'.$key;
            if(!preg_match('/^[a-f0-9]{64}$/D',$hash)||$file['storage_key']!==$key||realpath($path)!==$path
                ||filesize($path)>8388608||hash_file('sha256',$path)!==$hash)throw new \RuntimeException();
            $fp=gzopen($path,'rb');
            if(!$fp)throw new \RuntimeException();
            $rows=[];
            try {
                while(count($rows)<150 && ($line=gzgets($fp,1048577))!==false){
                    $item=json_decode($line,true,64,JSON_THROW_ON_ERROR);
                    if(($item['request']['idValue']??null)===$isin && $provider['key']==='openfigi'){
                        $rows=array_slice($item['mapping']['data']??[],0,150);break;
                    }
                    $id=$item['MifidInstrumentID']??$item['Instrument identification code']??$item['instrumentIdentificationCode']??null;
                    if($id===$isin)$rows[]=$item;
                }
            } finally {gzclose($fp);}
            $provider['archive']=['status'=>'Neuester archivierter Abruf (UTC) · '.$file['observed_at'],'rows'=>$rows];
        } catch (\Throwable) {$provider['archive']=['status'=>'Archiv zurzeit nicht lesbar.'];}
    }
    unset($provider);
    if(isset($db)&&$db->inTransaction())$db->rollBack();
    return $payload;
}
