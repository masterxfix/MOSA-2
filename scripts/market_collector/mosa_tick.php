<?php
declare(strict_types=1);
namespace Mosa2\MosaMarket;

use DateTimeImmutable;
use DateTimeZone;
use PDO;
use Throwable;
use function Mosa2\Phase2\{check,connection,same};
use function Mosa2\MarketLive\{proofRun,bridge,completePlan};
use function Mosa2\MarketAcceptance\{capture,quoteManifest};
use function Mosa2\IsinQuote\{asPrice,sourceAllowed};

require_once __DIR__.'/actions_acceptance.php';
require_once __DIR__.'/mifir_evidence.php';
require_once __DIR__.'/session_close.php';
require_once __DIR__.'/response_evidence.php';
require_once __DIR__.'/openfigi.php';
require_once __DIR__.'/fear_greed.php';
require_once __DIR__.'/vix_daily.php';
require_once __DIR__.'/nasdaq_monthly.php';
require_once __DIR__.'/../market_current/refresh.php';

require_once dirname(__DIR__,2).'/api/market_source_engine.php';
require_once dirname(__DIR__,2).'/api/isin_quote.php';
require_once __DIR__.'/twelve_data.php';
require_once __DIR__.'/eodhd.php';

// One common provider catalog for every registered ISIN and every object class.
// No extra provider-specific or security-specific scheduled collectors.
function sourceRegistry(PDO $db,bool $internationalAuthorized=false,bool $eodhdAuthorized=false): array {
    $registry=[];
    $read=$db->prepare('SELECT id,enabled,source_type FROM m2_sources WHERE source_key=?');
    foreach (\Mosa2\MarketSources\scheduled($internationalAuthorized,$eodhdAuthorized) as $provider=>$source) {
        $read->execute(['provider:'.$provider]);
        $row=$read->fetch();
        if ($row===false) {
            $insert=$db->prepare("INSERT INTO m2_sources
                (source_key,source_type,display_name,base_url,enabled,created_at,updated_at)
                VALUES (?,'market_data',?,?,1,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))");
            $insert->execute(['provider:'.$provider,$source['name'],$source['url']]);
            $row=['id'=>$db->lastInsertId(),'enabled'=>1,'source_type'=>'market_data'];
        }
        if ((int)$row['enabled']===1 && $row['source_type']==='market_data') {
            $registry[$provider]=$source+['id'=>(string)$row['id']];
        }
    }
    return $registry;
}

/** A bare 403 is local to this exact request. Back off further on consecutive refusals. */
function localRefusalDelay(?string $previous): int {
    return match ($previous) {
        'local_403_900' => 1800,
        'local_403_1800' => 3600,
        'local_403_3600', 'local_403_14400' => 14400,
        default => 900,
    };
}

function deferSource(PDO $db,string $sourceId,int $status,mixed $retryAfter,string $resource='scheduled_market_cooldown'): void {
    $now=time();
    $retry=is_string($retryAfter)&&ctype_digit($retryAfter)?$now+min((float)$retryAfter,31536000):
        (is_string($retryAfter)?strtotime($retryAfter):false);
    $delay=$status===429?60:86400;
    $reason=$retry?'retry_after':'http_'.$status;
    if ($resource!=='scheduled_market_cooldown' && $status===403 && !$retry) {
        $prior=$db->prepare('SELECT cursor_value FROM m2_sync_checkpoints WHERE source_id=? AND stream_key=?');
        $prior->execute([$sourceId,$resource]);
        $delay=localRefusalDelay($prior->fetchColumn()?:null);
        $reason='local_403_'.$delay;
    }
    $until=max($now+$delay,$retry?:0);
    $query=$db->prepare("INSERT INTO m2_sync_checkpoints (source_id,stream_key,cursor_value,watermark_at,updated_at)
        VALUES (?,?,?, ?,UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE
        cursor_value=?,watermark_at=GREATEST(COALESCE(watermark_at,UTC_TIMESTAMP(6)),?),updated_at=UTC_TIMESTAMP(6)");
    $stamp=gmdate('Y-m-d H:i:s',(int)$until);
    $query->execute([$sourceId,$resource,$reason,$stamp,$reason,$stamp]);
}

/** Convert only the previous scheduler's exact resource-local 24h default.
 * A provider-wide wait or explicit Retry-After always remains binding. */
function requestAvailability(PDO $db,array $registry,string $isin): array {
    $legacy=$db->prepare("UPDATE m2_sync_checkpoints SET watermark_at=updated_at+INTERVAL 15 MINUTE,
        cursor_value='local_403_900' WHERE source_id=? AND stream_key=? AND cursor_value='http_403'
        AND watermark_at>UTC_TIMESTAMP(6) AND updated_at<=UTC_TIMESTAMP(6)-INTERVAL 15 MINUTE
        AND TIMESTAMPDIFF(SECOND,updated_at,watermark_at) BETWEEN 86399 AND 86400");
    $ready=$db->prepare("SELECT stream_key,cursor_value,watermark_at>UTC_TIMESTAMP(6) AS waiting
        FROM m2_sync_checkpoints WHERE source_id=? AND stream_key IN ('scheduled_market_cooldown',?)");
    $allowed=[];
    $recovering=[];
    foreach ($registry as $source) {
        foreach ($source['requests'] as $key) {
            $parameters=[$source['id'],$key.':'.$isin];
            $ready->execute($parameters);
            foreach ($ready->fetchAll(PDO::FETCH_ASSOC) as $wait) {
                if ($wait['waiting']) {
                    if ($wait['stream_key']!==$parameters[1] || $wait['cursor_value']!=='http_403') continue 2;
                    $legacy->execute($parameters);
                    if ($legacy->rowCount()!==1) continue 2;
                    $recovering[$key]=$parameters;
                }
                if ($wait['stream_key']===$parameters[1] && str_starts_with((string)$wait['cursor_value'],'local_403_')) {
                    $recovering[$key]=$parameters;
                }
            }
            $allowed[$key]=$source['id'];
        }
    }
    return [$allowed,$recovering];
}

/** A legacy, locally generated day-long block also disabled the independent ISIN search.
 * Allow one normal exact-ISIN recovery check after 15 min. Keep explicit provider waits intact. */
function recoverInstrumentSearch(PDO $db,string $sourceId,string $isin,array &$requests): void {
    $q=$db->prepare("SELECT watermark_at FROM m2_sync_checkpoints WHERE source_id=? AND stream_key='scheduled_market_cooldown'
        AND cursor_value IS NULL AND updated_at<UTC_TIMESTAMP()-INTERVAL 15 MINUTE AND watermark_at>UTC_TIMESTAMP()
        AND TIMESTAMPDIFF(SECOND,updated_at,watermark_at) BETWEEN 86399 AND 86400");
    $q->execute([$sourceId]);$expiry=$q->fetchColumn();
    if(!$expiry)return;
    $mark=$db->prepare("UPDATE m2_sync_checkpoints SET cursor_value='recovery_checked' WHERE source_id=?
        AND stream_key='scheduled_market_cooldown' AND watermark_at=? AND cursor_value IS NULL");
    $mark->execute([$sourceId,$expiry]);
    if($mark->rowCount()!==1)return;
    $req=\fixlabMosaMarketSourceLabLsRequest('lang_schwarz_search','Instrument','/_rpc/json/.lstc/instrument/search/main',['q'=>$isin,'localeId'=>2]);
    $reply=fetchSource($req,$requests);
    $rows=json_decode($reply['body']??'',true);
    if(($reply['http_status']??null)===200&&is_array($rows)&&\fixlabMosaMarketSourceLabInstrument($rows,$isin)!==null){
        $q=$db->prepare("UPDATE m2_sync_checkpoints SET watermark_at=UTC_TIMESTAMP(6),cursor_value='recovered_search',
            updated_at=UTC_TIMESTAMP(6) WHERE source_id=? AND stream_key='scheduled_market_cooldown' AND watermark_at=? AND cursor_value='recovery_checked'");
        $q->execute([$sourceId,$expiry]);
    }
}

function fetchSource(array $request,array &$requests): array {
    $request['follow_redirects']=false;
    $response=\fixlabMosaMarketSourceLabLiveTransport($request);
    $key=$request['request_key'];
    $requests[]=['key'=>$key,'status'=>$response['http_status']??null];
    $location=$response['location']??null;
    // L&S redirects its verified numeric instrument URL to its canonical slug.
    // Keep the provider and category fixed and permit only this one redirect.
    if ($key==='lang_schwarz_page' && in_array($response['http_status']??null,[301,302,307,308],true)
        && is_string($location)
        && preg_match('~^https://www\\.ls-tc\\.de/de/(aktie|etf)/[0-9]+$~D',$request['url'],$numeric)
        && preg_match('~^https://www\\.ls-tc\\.de/de/(aktie|etf)/[a-z0-9][a-z0-9-]{0,180}$~D',$location,$canonical)
        && $numeric[1]===$canonical[1]) {
        $request['url']=$location;
        $response=\fixlabMosaMarketSourceLabLiveTransport($request);
        $requests[]=['key'=>$key,'status'=>$response['http_status']??null];
    }
    return $response;
}

/** All delayed-provider requests share the same M2 source registry, scheduler lock,
 * physical ISIN route and MySQL quota. The credential is never included in logs. */
function eodhdFetch(PDO $db,string $isin,string $sourceId,array $cfg,
                    string $kind,string $value,array &$requests):?array {
    if(!\Mosa2\MarketInternational\Eodhd\reserve(
        $db,$sourceId,$cfg,new DateTimeImmutable('now',new DateTimeZone('UTC'))))return null;
    $request=\Mosa2\MarketInternational\Eodhd\request($kind,$value,$cfg['api_token']);
    if(!sourceAllowed($request,$isin)
       ||!\Mosa2\MarketInternational\Eodhd\approvedRequest($request,$kind,$value,$cfg['api_token']))
        throw new \RuntimeException('eodhd_source_scope');
    $response=fetchSource($request,$requests);
    $status=$response['http_status']??null;
    if(in_array($status,[401,402,403,429],true)){
        deferSource($db,$sourceId,($status===429||$status===402)?429:403,$response['retry_after']??null);
        return null;
    }
    if($status!==200||!is_string($response['body']??null))return null;
    $data=json_decode($response['body'],true);
    return is_array($data)?$data:null;
}

function acquire(PDO $db,array $registry,string $isin,string $assetClass,array &$requests,array $units,?array $international=null,?array $eodhd=null): ?array {
    if(isset($registry['lang_schwarz']))recoverInstrumentSearch($db,$registry['lang_schwarz']['id'],$isin,$requests);
    [$allowed,$recovering]=requestAvailability($db,$registry,$isin);
    if ($allowed===[]) return ['fact'=>null,'identity'=>[]];

    $assetType=\Mosa2\MarketSources\resolvedType($assetClass,[]);
    $requestedAt=new DateTimeImmutable('now',new DateTimeZone('UTC'));
    $captured=[];
    $lab=\fixlabRunMosaMarketSourceLab($isin,\FIXLAB_MOSA_MARKET_SOURCE_LAB_PROVIDER,
        static function(array $request) use($db,$isin,&$allowed,&$requests,&$captured,$recovering): array {
            $key=$request['request_key'];
            if (!isset($allowed[$key])||!sourceAllowed($request,$isin)) {
                return ['body'=>'','http_status'=>null,'error_code'=>'provider_not_enabled'];
            }
            $response=fetchSource($request,$requests);
            $captured[$key]=(new DateTimeImmutable('now',new DateTimeZone('UTC')))->format('Y-m-d H:i:s.u');
            $status=$response['http_status']??null;
            if ($status===200 && isset($recovering[$key])) {
                $reset=$db->prepare("UPDATE m2_sync_checkpoints SET cursor_value='recovered',updated_at=UTC_TIMESTAMP(6)
                    WHERE source_id=? AND stream_key=? AND watermark_at<=UTC_TIMESTAMP(6)
                    AND cursor_value IN ('local_403_900','local_403_1800','local_403_3600','local_403_14400')");
                $reset->execute($recovering[$key]);
            }
            if (in_array($status,[401,403,429],true)) {
                $id=$allowed[$key];
                $local=$status===403 && trim((string)($response['retry_after']??''))==='';
                deferSource($db,$id,$status,$response['retry_after']??null,$local?$key.':'.$isin:'scheduled_market_cooldown');
                if($local)unset($allowed[$key]);
                else $allowed=array_filter($allowed,static fn($sourceId)=>$sourceId!==$id);
            }
            return $response;
        },now:$requestedAt,assetType:$assetType,lsQuoteClock:static fn(?string $clock,DateTimeImmutable $now)=>
            \fixlabMosaMarketSourceLabLsDatedQuote($clock,$now)??\fixlabMosaMarketSourceLabLocalClock($clock,$now));
    // Optional international source adapter runs inside the same one M2 job.
    // A missing private entitlement adds zero requests and zero DB changes.
    $internationalKey='twelve_data_quote';
    if($international!==null&&isset($registry['twelve_data'],$allowed[$internationalKey])) {
        $id=$registry['twelve_data']['id'];
        $canSend=\Mosa2\MarketInternational\TwelveData\reserve(
            $db,$id,$international,new DateTimeImmutable('now',new DateTimeZone('UTC'))
        );
        if($canSend){
            $request=\Mosa2\MarketInternational\TwelveData\request($isin,$international['api_key']);
            if(!sourceAllowed($request,$isin))throw new \RuntimeException('international_source_scope');
            $response=fetchSource($request,$requests);
            $captured[$internationalKey]=(new DateTimeImmutable('now',new DateTimeZone('UTC')))
                ->format('Y-m-d H:i:s.u');
            $status=$response['http_status']??null;
            $payload=is_string($response['body']??null)
                ?json_decode($response['body'],true):null;
            if(in_array($status,[401,403,429],true)
                ||($status===200&&is_array($payload)&&($payload['status']??null)==='error'
                    &&in_array((int)($payload['code']??0),[401,403,429],true))) {
                deferSource($db,$id,in_array((int)$status,[401,403,429],true)?(int)$status:403,
                    $response['retry_after']??null);
            }
            $lab['sources'][$internationalKey]=\Mosa2\MarketInternational\TwelveData\source(
                $isin,$status===200?$payload:null,new DateTimeImmutable('now',new DateTimeZone('UTC'))
            );
        }
    }
    // Additional delayed provider: look up the native ticker by exact ISIN
    // and obtain a *unique* physical MIC from the vendor exchanges metadata.
    // Provider identity remains cached in M2's existing sync checkpoints.
    if($eodhd!==null&&isset($registry['eodhd'],$allowed['eodhd_delayed'])){
        $id=$registry['eodhd']['id'];
        $now=new DateTimeImmutable('now',new DateTimeZone('UTC'));
        $route=\Mosa2\MarketInternational\Eodhd\cachedRoute($db,$id,$isin,$now);
        if($route===null){
            $search=eodhdFetch($db,$isin,$id,$eodhd,'eodhd_search',$isin,$requests);
            if($search!==null){
                $exchangeList=eodhdFetch($db,$isin,$id,$eodhd,'eodhd_exchange','',$requests);
                if($exchangeList!==null){
                    $route=\Mosa2\MarketInternational\Eodhd\resolve($isin,$search,$exchangeList);
                    if($route!==null)
                        \Mosa2\MarketInternational\Eodhd\saveRoute($db,$id,$isin,$route,$now);
                    elseif(array_is_list($search)&&array_is_list($exchangeList))
                        \Mosa2\MarketInternational\Eodhd\saveUnavailable($db,$id,$isin,$now);
                }
            }
        }
        if(is_array($route)&&($route['unavailable']??null)!==true){
            $payload=eodhdFetch($db,$isin,$id,$eodhd,'eodhd_delayed',$route['ticker'],$requests);
            if($payload!==null){
                $captured['eodhd_delayed']=(new DateTimeImmutable('now',new DateTimeZone('UTC')))
                    ->format('Y-m-d H:i:s.u');
                $lab['sources']['eodhd_delayed']=\Mosa2\MarketInternational\Eodhd\source(
                    $isin,$route,$payload,new DateTimeImmutable('now',new DateTimeZone('UTC')));
            }
        }
    }
    // One MOSA router and M2 fact contract for every ISIN/asset class.
    // A last trade is eligible only as a validated same-currency fallback.
    $resolvedType=\Mosa2\MarketSources\resolvedType($assetClass,$lab);
    $offers=[];
    foreach ($lab['sources'] as $key=>$source) {
        if (!empty($source['available'])) {
            $offers[$key]=[$source['quoted_at']??null,$source['bid']??null,$source['ask']??null,
                $source['price']??null,$source['currency']??null];
        }
    }
    return [
        'fact'=>\Mosa2\MarketSources\choose(
            $lab,$isin,$resolvedType,$registry,$captured,new DateTimeImmutable('now',new DateTimeZone('UTC')),$units
        ),
        'offers'=>$offers,
        'identity'=>\Mosa2\MarketSources\identityEvidence($lab,$isin,$registry),
        'evidence'=>array_intersect_key($lab,array_flip(['instrument','raw_responses'])),
    ];
}

function syncFact(callable $connect,array $config,string $password,string $isin,string $name,array $fact): array {
    $provider=$fact['provider'];
    $source=[
        'source_key'=>$provider,'reference_key'=>$provider,
        'venue_key'=>$fact['venue_key']??\Mosa2\MarketSources\catalog()[$provider]['venue'],
        'family'=>'mosa_live_quote',
        'reference'=>'M2 acquisition using the MOSA source adapter and quote router',
        'provider_key'=>$provider,'adapter_module'=>'m2_market_observation','adapter_class'=>'MarketObservation',
    ];
    $selection=['isin'=>$isin,'name'=>$name,'quote_unit_key'=>$fact['quote_unit_key']??'EUR','currency'=>$fact['currency']];
    $evidence=\Mosa2\MarketAcceptance\quoteEvidence($isin,$fact['currency'],$source);
    $candidate=\Mosa2\Phase3D\candidate($evidence);
    check(is_string($candidate['proposed_route_key']),'scheduled_route_key');
    $config['state_contract']['scheduled_fact']=[
        'isin'=>$isin,'source_key'=>'provider:'.$provider,'market_at'=>$fact['market_at'],
        'external_key'=>'market-v1:'.hash('sha256',$candidate['proposed_route_key']),
    ];
    $contract=$config['state_contract'];
    $state=capture($connect,$contract);
    $manifest=quoteManifest($state,$selection,$source);
    $plan=completePlan($state,$manifest);
    $assetId=$plan['asset']['asset_id'];
    $current=null;
    foreach ($state['m2_market_current'] as $row) if ($row['asset_id']===$assetId) $current=$row;
    if ($current!==null && $current['route_id']===($plan['route']['route_id']??null)
        && $current['market_at']===$fact['market_at']
        && asPrice($current['price'])===$fact['price']
        && asPrice($current['bid'])===$fact['bid'] && asPrice($current['ask'])===$fact['ask']) {
        return ['writer'=>'UNCHANGED'];
    }

    $toWrite=$fact;
    unset($toWrite['quote_unit_key'],$toWrite['venue_key']); // Unit/venue bind the route, not the raw fact.
    $invoke=static function(array $runtime,array $request) use($toWrite,$isin): array {
        if ($request['action']==='fetch') return ['m2_market_observation'=>$toWrite,'instrument'=>$isin];
        return bridge($runtime,$request);
    };
    // The private acquisition above supplies the validated quote to the existing Schema-6 writer.
    $result=proofRun($config['private_root'],$password,$config,$manifest,static function(array $runtime) {
        same($runtime['state_contract']['schema_version'],6,'mosa_schema_version');
    },$connect,$invoke);
    if (!$result['ok']) return ['failure'=>$result['failure']??$result['readback_failure']??$result['stage']];
    $after=capture($connect,$contract);
    $manifest['policy']='USE_EXISTING_ROUTE';
    $saved=completePlan($after,$manifest);
    $routes=array_column($after['m2_asset_source_routes'],null,'id');
    $id=$saved['route']['route_id'];
    $approved=(new DateTimeImmutable('now',new DateTimeZone('UTC')))->format('Y-m-d H:i:s.u');
    $approval=[
        'route_id'=>$id,'route_sha256'=>hash('sha256',\Mosa2\Phase3D\json($routes[$id])),
        'approved_at'=>$approved,'allow_disabled_projection'=>true,
    ];
    if ($current!==null&&$current['route_id']!==$id) {
        $approval['allow_route_transition']=true;
        $approval['previous_route_sha256']=hash('sha256',\Mosa2\Phase3D\json($routes[$current['route_id']]));
    }
    $readback=\Mosa2\MarketCurrent\refresh($password,$config,[$approval]);
    same($readback['readback']??null,'PASS','mosa_current_readback');
    return ['writer'=>$result['writer'],'observation_id'=>$result['observation_id'],'readback'=>'PASS'];
}


/**
 * Enrich only active, uniquely registered M2 identities after quote publication.
 * Works under the existing m2-collector-scheduler advisory lock, with
 * transaction and strict identity/readback checks. No schema change.
 */
function syncIdentity(PDO $db,string $isin,array $evidence):array {
    if(($evidence['name']??null)===null&&($evidence['asset_class']??null)===null)
        return ['status'=>'NO_EVIDENCE'];
    $db->beginTransaction();
    try {
        $select=$db->prepare("SELECT a.entity_id,a.display_name,a.asset_class
            FROM m2_asset_identifiers i
            JOIN m2_assets a ON a.entity_id=i.asset_id AND a.status='active'
            JOIN m2_entities e ON e.id=a.entity_id AND e.entity_type='asset' AND e.status='active'
            WHERE i.identifier_type='isin' AND i.normalized_value=? AND i.scope_key=''
              AND i.is_primary=1 AND i.valid_to IS NULL
              AND (i.valid_from IS NULL OR i.valid_from<=UTC_TIMESTAMP(6))
            FOR UPDATE");
        $select->execute([$isin]);
        $rows=$select->fetchAll(PDO::FETCH_ASSOC);
        same(count($rows),1,'identity_scope');
        $row=$rows[0];
        $next=\Mosa2\MarketSources\identityPatch($isin,$row['display_name'],$row['asset_class'],$evidence);
        $changed=$next['name']!==$row['display_name']||$next['asset_class']!==$row['asset_class'];
        if($changed){
            $update=$db->prepare("UPDATE m2_assets
                SET display_name=?,asset_class=?,updated_at=UTC_TIMESTAMP(6)
                WHERE entity_id=? AND display_name=? AND asset_class=? AND status='active'");
            $update->execute([$next['name'],$next['asset_class'],$row['entity_id'],$row['display_name'],$row['asset_class']]);
            same($update->rowCount(),1,'identity_cas');
        }
        $db->commit();
        $check=$db->prepare("SELECT display_name,asset_class FROM m2_assets WHERE entity_id=? AND status='active'");
        $check->execute([$row['entity_id']]);
        $saved=$check->fetch(PDO::FETCH_ASSOC);
        check($saved!==false,'identity_readback');
        same($saved['display_name'],$next['name'],'identity_name_readback');
        same($saved['asset_class'],$next['asset_class'],'identity_type_readback');
        return ['status'=>$changed?'UPDATED':'UNCHANGED','name'=>$next['name'],
            'asset_class'=>$next['asset_class']];
    } finally {
        if($db->inTransaction())$db->rollBack();
    }
}

/**
 * Durable, universal rotation for all active ISINs.
 * The existing DB advisory lock serializes calls. Advance before provider I/O,
 * so a skipped cron minute or slow batch can never keep selecting one pair.
 * No market-data or identity records are used as scheduling state.
 */
function dueRoundRobin(array $registered,string $cursorFile,int $maxBatchSize=2): array {
    check($maxBatchSize>=1&&$maxBatchSize<=10,'scheduler_batch_size');
    if($registered===[])return [];
    $count=count($registered);
    $folder=dirname($cursorFile);
    check(is_dir($folder)&&!is_link($folder),'scheduler_state_dir');
    check(!is_link($cursorFile),'scheduler_cursor_symlink');
    $cursor=0;
    if(file_exists($cursorFile)){
        check(is_file($cursorFile)&&((fileperms($cursorFile)&0777)===0600),'scheduler_cursor_permissions');
        $contents=file_get_contents($cursorFile);
        check(is_string($contents)&&preg_match('/\\A(?:0|[1-9][0-9]{0,11})\\n?\\z/D',$contents)===1,
            'scheduler_cursor_invalid');
        $cursor=(int)trim($contents);
    }
    $offset=$cursor%$count;
    $keys=array_keys($registered);
    $size=min($count,$maxBatchSize);
    $due=[];
    for($i=0;$i<$size;$i++){
        $isin=$keys[($offset+$i)%$count];
        $due[$isin]=$registered[$isin];
    }
    $next=(string)(($offset+$size)%$count).PHP_EOL;
    $temporary=tempnam($folder,'.m2-market-scheduler-');
    check(is_string($temporary),'scheduler_cursor_stage');
    try{
        check((fileperms($temporary)&0777)===0600,'scheduler_cursor_temp_permissions');
        same(file_put_contents($temporary,$next,LOCK_EX),strlen($next),'scheduler_cursor_write');
        check(rename($temporary,$cursorFile),'scheduler_cursor_activate');
        same(file_get_contents($cursorFile),$next,'scheduler_cursor_readback');
    }finally{
        if(is_file($temporary))unlink($temporary);
    }
    return $due;
}

/** Increase the target batch with the active registry, then stop starting work
 * when the per-tick budget is exhausted. A slow instrument never skips the next one. */
function scheduledAssets(array $registered,string $cursorFile,callable $clock): \Generator {
    $count=count($registered);
    $target=min($count,max(2,(int)ceil($count/5)));
    $started=$clock();
    for($i=0;$i<$target && ($i===0||$clock()-$started<30.0);$i++){
        $next=dueRoundRobin($registered,$cursorFile,1);
        $isin=array_key_first($next);
        yield $isin=>$next[$isin];
    }
}

/** One due HKD listing per tick, with the same registered assets, source IDs and lock as quotes. */
function dailyVolumes(PDO $db,string $periodic,string $python,array $registered,string $source,string $mappingSource):array {
    $now=new \DateTimeImmutable('now',new \DateTimeZone('Asia/Hong_Kong'));
    $session=(int)$now->format('H')<18?$now->modify('-1 day'):$now;
    while ((int)$session->format('N')>5) $session=$session->modify('-1 day');
    $dayDue=$session->format('Y-m-d');
    $marks=implode(',',array_fill(0,count($registered),'?'));
    $due=$db->prepare("SELECT i.normalized_value FROM m2_asset_identifiers i
        JOIN m2_sync_checkpoints m ON m.source_id=? AND m.stream_key=CONCAT('mapping:',i.normalized_value)
        LEFT JOIN m2_sync_checkpoints c ON c.source_id=? AND c.stream_key=CONCAT('volume:',i.normalized_value)
        WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
          AND i.normalized_value IN ($marks) AND m.cursor_value='mapped' AND m.updated_at>=UTC_TIMESTAMP()-INTERVAL 8 DAY
          AND (c.id IS NULL OR (c.watermark_at<=UTC_TIMESTAMP() AND (c.cursor_value<>?
               OR EXISTS (SELECT 1 FROM m2_market_session_volumes v
                   WHERE v.asset_id=i.asset_id AND v.venue='XHKG' AND v.source_id=c.source_id
                     AND v.session_date=? AND v.basis='session_snapshot' AND v.coverage='partial')))
               OR (c.cursor_value='no_listing' AND m.updated_at>c.updated_at))
          AND NOT EXISTS (SELECT 1 FROM m2_sync_checkpoints throttle WHERE throttle.source_id=?
              AND throttle.stream_key='scheduled_market_cooldown' AND throttle.watermark_at>UTC_TIMESTAMP())
        ORDER BY c.updated_at,i.normalized_value LIMIT 12");
    $due->execute([$mappingSource,$source,...array_keys($registered),'seen:'.$dayDue,$dayDue,$source]);
    $isins=$due->fetchAll(PDO::FETCH_COLUMN);
    if (!$isins) return ['status'=>'up_to_date'];
    $listings=\Mosa2\ListingHints\lookup($db,$periodic.'/state/market-evidence',$isins,
        '\Mosa2\MarketFiles\hongKongSymbols');
    $checkpoint=$db->prepare("INSERT INTO m2_sync_checkpoints (source_id,stream_key,cursor_value,watermark_at,updated_at)
        VALUES (?,?,?,TIMESTAMPADD(MINUTE,?,UTC_TIMESTAMP()),UTC_TIMESTAMP(6))
        ON DUPLICATE KEY UPDATE cursor_value=?,watermark_at=TIMESTAMPADD(MINUTE,?,UTC_TIMESTAMP()),updated_at=UTC_TIMESTAMP(6)");
    $mark=static function(string $isin,string $status,int $minutes) use($checkpoint,$source):void {
        $checkpoint->execute([$source,'volume:'.$isin,$status,$minutes,$status,$minutes]);
    };
    $symbol=null;
    foreach ($isins as $isin) {
        $symbol=$listings[$isin][0]??null;
        if ($symbol!==null) break;
        $mark($isin,'no_listing',1440);
    }
    if ($symbol===null) return ['status'=>'no_due_listing'];
    $mark($isin,'pending',30);
    $secret=$periodic.'/state/datacedar.key';
    check(realpath($secret)===$secret && (fileperms($secret)&0777)===0600,'volume_credential');
    $process=proc_open([$python,dirname(__DIR__).'/datacedar_hkex_volume_probe.py',$symbol],
        [['file','/dev/null','r'],['pipe','w'],['file','/dev/null','a']],$pipes,null,
        ['DATACEDAR_API_KEY'=>trim(file_get_contents($secret))]);
    check(is_resource($process),'volume_process');
    $data=stream_get_contents($pipes[1]);fclose($pipes[1]);
    $exit=proc_close($process);
    if ($exit!==0) {
        $failure=json_decode($data,true);$http=$failure['http']??null;
        if (in_array($http,[401,403,429],true)) deferSource($db,$source,$http,$failure['retry_after']??null);
        if ($http===404) $mark($isin,'unavailable',1440);
        return ['status'=>'volume_import_failed','symbol'=>$symbol,'http'=>$http];
    }
    $result=json_decode($data,true,32,JSON_THROW_ON_ERROR);
    check($result['mic']==='XHKG' && $result['unit']==='pieces','volume_units');
    $db->beginTransaction();
    try {
        $save=$db->prepare("INSERT INTO m2_market_session_volumes
            (asset_id,venue,session_date,source_id,pieces,basis,coverage,market_at,observed_at)
            VALUES (?,'XHKG',?,?,?,'session_snapshot','complete',?,UTC_TIMESTAMP(6))
            ON DUPLICATE KEY UPDATE pieces=VALUES(pieces),source_id=VALUES(source_id),coverage=VALUES(coverage),observed_at=UTC_TIMESTAMP(6)");
        $rows=$result['rows'][$symbol]??[];
        check(count($rows)>0,'volume_rows');
        $latest=null;
        foreach($rows as $day=>$pieces){
            check(preg_match('/^\d{4}-\d{2}-\d{2}$/D',$day)===1 && $day<=$now->format('Y-m-d') && is_int($pieces) && $pieces>=0,'volume_bar');
            if ($day>$dayDue) continue;
            $save->execute([$registered[$isin]['id'],$day,$source,$pieces,$day.' 00:00:00']);
            if ($latest===null || $day>$latest) $latest=$day;
        }
        check($latest!==null,'volume_no_closed_session');
        $mark($isin,'seen:'.$latest,$latest===$dayDue?0:30);
        $db->commit();
        return ['status'=>'stored','symbol'=>$symbol,'session'=>$latest];
    }finally{if($db->inTransaction())$db->rollBack();}
}

/** Keep a bounded private trace of automatic decisions. No URLs, headers or response bodies. */
function recordTick(string $state,array $tick):void {
    $path=$state.'/quote-audit.json';
    if (is_link($path)) return;
    $history=is_file($path)?json_decode((string)file_get_contents($path),true):[];
    if (!is_array($history)) $history=[];
    $history[]=$tick;
    $json=json_encode(array_slice($history,-24),JSON_THROW_ON_ERROR);
    $temp=tempnam($state,'.quote-');
    if ($temp===false) return;
    try {
        if (dirname($temp)===$state && file_put_contents($temp,$json)===strlen($json)) rename($temp,$path);
    } finally {
        if (is_file($temp)) unlink($temp);
    }
}

function main(): void {
    if (PHP_SAPI!=='cli'||realpath($_SERVER['SCRIPT_FILENAME']??'')!==__FILE__) exit(1);
    ini_set('display_errors','0');
    ini_set('log_errors','0');
    umask(0077);
    $project=dirname(__DIR__,2);
    $periodic=dirname($project,2);
    $subscription=dirname($periodic,3);
    try {
        same($periodic,$subscription.'/private/mosa2-collector/periodic','mosa_private_path');
        same(realpath($periodic),$periodic,'mosa_private_path');
        $configFile=$subscription.'/mosa2-market-write-private/access.php';
        check(realpath($configFile)===$configFile&&(fileperms($configFile)&0777)===0600,'mosa_private_config');
        $credentials=require $configFile;
        same($credentials['user']??null,'h29077_mosa2_test','mosa_test_database');
        same($credentials['dsn']??null,'mysql:host=127.0.0.1;port=3307;dbname=h29077_mosa2_test;charset=utf8mb4','mosa_test_database');
        $password=$credentials['password'];
        unset($credentials);
        // User decision: both providers are excluded, irrespective of any private
        // credentials. Adapters remain only as inert historical code references.
        $international=null;
        $eodhd=null;
        $connect=static fn()=>connection($password);
        $db=$connect();
        if ((int)$db->query("SELECT GET_LOCK('m2-collector-scheduler',0)")->fetchColumn()!==1) return;
        try {
            $rows=$db->query("SELECT a.entity_id AS asset_id,i.normalized_value AS isin,a.display_name AS name,a.asset_class AS asset_class FROM m2_asset_identifiers i
                JOIN m2_assets a ON a.entity_id=i.asset_id AND a.status='active'
                JOIN m2_entities e ON e.id=a.entity_id AND e.status='active'
                WHERE i.identifier_type='isin' AND i.scope_key='' AND i.is_primary=1 AND i.valid_to IS NULL
                  AND (i.valid_from IS NULL OR i.valid_from<=UTC_TIMESTAMP(6))
                ORDER BY i.normalized_value")->fetchAll(PDO::FETCH_ASSOC);
            $registered=[];
            foreach($rows as $row)$registered[$row['isin']]=['name'=>$row['name'],'class'=>$row['asset_class'],'id'=>(string)$row['asset_id']];
            $registry=$registered===[]?[]:sourceRegistry($db,$international!==null,$eodhd!==null);
            $delayedSources=array_keys(array_filter($registry,static fn($s)=>($s['data_role']??null)==='delayed_market_data'));
            $unitRegistry=$registered===[]?[]:\Mosa2\MarketSources\persistedUnitRegistry($db);
            // Persistent rotation survives minute skips and slow source requests.
            // Protected private state; no dependence on UTC minute parity.
            $due=scheduledAssets($registered,$periodic.'/state/market-scheduler-cursor-v1.txt',static fn()=>hrtime(true)/1e9);
            $config=[
                'project'=>$project,'python'=>'/opt/alt/python311/bin/python3.11','php'=>PHP_BINARY,
                'runtime_path'=>'/opt/plesk/php/8.4/bin:/usr/bin:/bin','private_root'=>$periodic.'/work',
                'db_host'=>'127.0.0.1','db_port'=>3307,'allow_duplicate'=>true,
                // Schema 7 adds independently verified network tables; market writer stays schema 6.
                'state_contract'=>['schema_version'=>6,'allow_current'=>true,'additive_schema_7'=>true,'allow_market_details'=>true,'allow_session_volumes'=>true],
            ];
            $items=[];$unavailable=[];$requests=[];
            $tick=['release'=>basename($project),'start'=>gmdate('c'),'items'=>[]];
            foreach ($due as $isin=>$asset) {
                $offset=count($requests);
                $acquired=null;
                $fact=null;
                try {
                    $acquired=acquire($db,$registry,$isin,$asset['class'],$requests,$unitRegistry,$international,$eodhd);
                    $fact=$acquired['fact']??null;
                    if($fact===null){
                        $delayed=[];
                        foreach($delayedSources as $provider){
                            $candidate=\Mosa2\MarketFiles\recent($db,$periodic.'/state/market-evidence',$asset['id'],
                                $registry[$provider]['id'],$isin,$unitRegistry);
                            if($candidate!==null)$delayed[]=$candidate;
                        }
                        usort($delayed,static fn($a,$b)=>strcmp($b['market_at'],$a['market_at'])?:strcmp($a['provider'],$b['provider']));
                        foreach($delayed as $candidate)if(\Mosa2\MarketFiles\sourceForFact($db,$candidate)){$fact=$candidate;break;}
                    }
                    if($fact===null){
                        $unavailable[]=$isin;
                        $items[$isin]=['quote'=>'UNAVAILABLE'];
                    }else{
                        // Keep the original registered identity throughout the existing
                        // Phase-3D market writer. Metadata is updated only afterwards.
                        $items[$isin]=['provider'=>$fact['provider']]
                            +syncFact($connect,$config,$password,$isin,$asset['name'],$fact);
                    }
                    $identity=syncIdentity($db,$isin,$acquired['identity']??[]);
                    $items[$isin]['identity']=$identity['status'];
                    if(isset($identity['name']))$items[$isin]['name']=$identity['name'];
                    if(isset($identity['asset_class']))$items[$isin]['asset_class']=$identity['asset_class'];
                    try{
                        $items[$isin]['responses']=\Mosa2\MarketFiles\responseDocuments($db,$periodic.'/state/market-evidence',
                            $asset['id'],$isin,$registry,$acquired['evidence']??[]);
                    }catch(Throwable $e){$items[$isin]['responses']='market_evidence_failed';}
                } catch (Throwable $error) {
                    $code=$error->getMessage();
                    $items[$isin]=['failure'=>preg_match('/^[a-z0-9_]{1,80}$/D',$code)?$code:'m2_market_write_failed'];
                }
                $http=[];
                foreach (array_slice($requests,$offset) as $request) $http[$request['key']][]=$request['status'];
                $tick['items'][$isin]=[
                    'http'=>$http,'offers'=>$acquired['offers']??[],
                    'choice'=>$fact?[$fact['provider'],$fact['market_at'],$fact['price']]:null,
                    'result'=>$items[$isin]['failure']??$items[$isin]['readback']??$items[$isin]['writer']??'UNAVAILABLE',
                ];
            }
            $tick['end']=gmdate('c');
            try {
                recordTick($periodic.'/state',$tick);
            } catch (Throwable) {
                fwrite(STDERR,"quote_trace_failed\n");
            }
            $feedStatus=[];
            foreach($delayedSources as $provider){
                try{
                    $feedStatus[$provider]=\Mosa2\MarketFiles\ingest($db,$config['python'],$periodic.'/state/market-evidence',
                        $registry[$provider]['id'],$registered,$provider);
                }catch(Throwable $e){$feedStatus[$provider]=['status'=>'market_evidence_failed'];}
            }
            if(isset($registry['openfigi'])){
                try{$feedStatus['openfigi']=\Mosa2\MarketFiles\identifiers($db,$periodic.'/state/market-evidence',$registry['openfigi']['id']);}
                catch(Throwable $e){$feedStatus['openfigi']=['status'=>'mapping_failed'];}
            }
            require_once dirname(__DIR__,2).'/api/market_volume_batch.php';
            $ratingRows=[];
            $volumeTime=new \DateTimeImmutable('now',new \DateTimeZone('Europe/Berlin'));
            foreach (array_keys($items) as $isin) {
                try {
                    $sessions=\Mosa2\DayVolume\persistSession($db,$periodic.'/state/market-evidence',
                        $volumeTime,(string)$registered[$isin]['id'],$isin,'Mosa2\\SessionClose\\confirmed');
                    if ($sessions) $ratingRows[$isin]=$sessions;
                    $items[$isin]['volume_status']='stored';
                } catch (Throwable $error) {
                    $items[$isin]['volume_status']='volume_storage_failed';
                }
            }
            // Publish one group after all session transactions have committed.
            if ($ratingRows) {
                try {
                    $ratings=\Mosa2\DayVolume\batchRatings($db,$periodic.'/state/market-evidence',$volumeTime,$ratingRows,true);
                    foreach ($ratings as $isin=>$entry) $items[$isin]['volume_rating']=isset($entry['error'])?'error':'ready';
                } catch (Throwable) {
                    foreach ($ratingRows as $isin=>$_) $items[$isin]['volume_rating']='error';
                }
            }
            if (isset($registry['datacedar'],$registry['openfigi'])) {
                try {
                    $feedStatus['datacedar']=dailyVolumes($db,$periodic,$config['python'],$registered,
                        $registry['datacedar']['id'],$registry['openfigi']['id']);
                } catch(Throwable $error){$feedStatus['datacedar']=['status'=>'volume_import_failed'];}
            }
            // Once per hour for the entire market, after the quote and volume writes.
            try {
                $feedStatus['vix_readings']=['status'=>'not_due'];
                $sentiment = \Mosa2\FearGreed\collect($periodic.'/state',null,null,
                    static function(array $payload,int $now) use ($periodic,&$feedStatus):void {
                        $feedStatus['vix_readings']['status']='invalid';
                        $feedStatus['vix_readings']['status']=\Mosa2\VixCollector\storeReading($periodic.'/state',$payload,$now);
                    });
                if ($sentiment['outcome']==='fetch_failed' && $feedStatus['vix_readings']['status']==='not_due') {
                    $feedStatus['vix_readings']['status']=$sentiment['error_code'];
                }
                $feedStatus['fear_greed'] = ['status' => $sentiment['outcome']];
            } catch (Throwable) {
                $feedStatus['fear_greed'] = ['status' => 'unavailable'];
            }
            try {
                $feedStatus['vix'] = ['status' => \Mosa2\VixCollector\collect($periodic.'/state')];
            } catch (Throwable) {
                $feedStatus['vix'] = ['status' => 'unavailable'];
            }
            try {
                $feedStatus['vix_minutes'] = ['status' => \Mosa2\VixCollector\collectMinutes(
                    $periodic.'/state', (string)getenv('M2_TALLAC_FREE_KEY'), time()
                )];
            } catch (Throwable) {
                $feedStatus['vix_minutes'] = ['status' => 'unavailable'];
            }
            if (isset($registry['nasdaq_us_monthly'])) {
                try {
                    $feedStatus['nasdaq_monthly'] = ['status'=>\Mosa2\NasdaqMonthly\collect($periodic.'/state')];
                } catch (Throwable $e) {
                    $reason = $e->getMessage();
                    $feedStatus['nasdaq_monthly'] = ['status'=>'monthly_report_failed',
                        'reason'=>preg_match('/^nasdaq_[a-z0-9_]+$/D', $reason) ? $reason : 'unavailable'];
                }
            }
            $health=$periodic.'/state/market-file-health.json';
            $stage=tempnam($periodic.'/state','.file-health-');
            if(is_string($stage)){
                try{
                    $summary=json_encode(['utc'=>gmdate('c'),'feeds'=>$feedStatus,'release'=>basename($project),
                        'started'=>$tick['start'],'registered'=>count($registered),'due'=>count($items),
                        'stored'=>count(array_filter($items,static fn($r)=>($r['volume_status']??null)==='stored')),
                        'ratings'=>count($ratingRows),
                        'errors'=>count(array_filter($items,static fn($r)=>($r['volume_rating']??null)==='error'))],JSON_THROW_ON_ERROR);
                    if(file_put_contents($stage,$summary,LOCK_EX)===strlen($summary))rename($stage,$health);
                }finally{if(is_file($stage))unlink($stage);}
            }
            echo json_encode(['release'=>basename(dirname(__DIR__,2)),'delayed_files'=>$feedStatus,'checked_at'=>gmdate('c'),'registered'=>count($registered),'due'=>count($items),
                'provider_requests'=>$requests,'unavailable'=>$unavailable,'items'=>$items],JSON_THROW_ON_ERROR).PHP_EOL;
        } finally {
            $db->query("SELECT RELEASE_LOCK('m2-collector-scheduler')");
        }
    } catch (Throwable $error) {
        $code=$error->getMessage();
        fwrite(STDERR,(preg_match('/^[a-z0-9_]{1,80}$/D',$code)?$code:'mosa_market_sync_failed').PHP_EOL);
        exit(1);
    }
}
if (realpath($_SERVER['SCRIPT_FILENAME']??'')===__FILE__) main();
