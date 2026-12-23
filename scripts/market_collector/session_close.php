<?php
declare(strict_types=1);
namespace Mosa2\SessionClose;

use DateTimeImmutable;
use DateTimeZone;
use function Mosa2\DayVolume\{execution,publishVolume,readVolumeArchive};

require_once dirname(__DIR__,2).'/api/market_volume_batch.php';

// A time gate permits verification, never certification by itself. Use Berlin
// civil time (also on DST transitions). No early-close guesses on holidays.
// Use the very same venue aliases as the execution parser. Unknown MICs stay ineligible.
function feedFor(string $provider,string $mic):?string {
    foreach (\Mosa2\DayVolume\EXECUTION_FORMATS[$provider]['venues']??[] as $feed=>$aliases) {
        if (in_array($mic,$aliases,true)) return $feed;
    }
    return null;
}

function path(string $root,string $stream):string {
    return $root.'/session-'.hash('sha256',$stream).'.json';
}
function state(string $root,string $stream):array {
    $file=path($root,$stream);
    if (!is_file($file) || is_link($file) || filesize($file)>1048576) return [];
    $data=json_decode((string)@file_get_contents($file),true);
    return is_array($data)?$data:[];
}
function eligible(string $mic,DateTimeImmutable $now):bool {
    $clock=$now->setTimezone(new DateTimeZone('Europe/Berlin'));
    if ((int)$clock->format('N')>5) return false;
    $after=match(true) {
        $mic==='XOSL'=>'17:00',
        feedFor('euronext_delayed',$mic)!==null=>'18:30',
        feedFor('deutsche_boerse_delayed',$mic)!==null,$mic==='XFRA'=>'22:30',
        default=>null,
    };
    return $after!==null && $clock->format('H:i')>=$after;
}

// A committed post-trade file covers one UTC minute even when no registered
// security traded. Never bridge a missing minute or a change of universe.
function advance(array $prior,string $feed,array $file,array $assets):array {
    if (!preg_match('/^(DGAT|DETR)-posttrade$/D',$feed)
        || !preg_match('/^'.preg_quote($feed,'/').'-(\d{4}-\d\d-\d\dT\d\d_\d\d)\.json\.gz$/D',$file['name'],$m)
        || empty($file['sha'])) return [];
    $time=DateTimeImmutable::createFromFormat('!Y-m-d\TH_i',$m[1],new DateTimeZone('UTC'));
    if (!$time || $time->format('Y-m-d\TH_i')!==$m[1]) return [];
    $day=$time->setTimezone(new DateTimeZone('Europe/Berlin'))->format('Y-m-d');
    $stamp=$time->getTimestamp();
    if (($prior['day']??null)!==$day) $prior=[];
    $since=$prior['since']??[];
    if (!empty($file['gap_from']) || ($prior['last']??0)!==$stamp-60) $since=[];
    $tracked=[];
    foreach ($assets as $isin=>$asset) {
        $key=$isin.'-'.$asset['id'];
        $tracked[$key]=$since[$key]??$stamp;
    }
    return ['day'=>$day,'last'=>$stamp,'since'=>$tracked];
}

function covered(array $series,string $key,DateTimeImmutable $now):bool {
    $local=$now->setTimezone(new DateTimeZone('Europe/Berlin'));
    return ($series['day']??null)===$local->format('Y-m-d')
        && ($series['since'][$key]??PHP_INT_MAX)<=$local->setTime(7,30)->getTimestamp()
        && ($series['last']??0)>=$local->setTime(22,0)->getTimestamp()
        && $series['last']<=$now->getTimestamp();
}

// Reconcile the independent full publication with the archived active trades.
// Cancelled or conflicting IDs have the same retirement semantics as the ledger.
function fingerprint(array $trades):string {
    $active=array_filter($trades,static fn($t)=>isset($t[0]));
    ksort($active,SORT_STRING);
    return hash('sha256',json_encode($active,JSON_THROW_ON_ERROR));
}

function replay(string $body,string $isin,string $mic,string $feed,DateTimeImmutable $end):?string {
    $day=$end->setTimezone(new DateTimeZone('Europe/Berlin'))->format('Y-m-d');
    $trades=$times=[];
    foreach (explode("\n",$body) as $line) {
        if ($line==='') continue;
        $row=json_decode($line,true,32,JSON_THROW_ON_ERROR);
        if (($row['Venue']??null)!==$mic || ($row['MifidInstrumentID']??null)!==$isin) return null;
        $r=execution($row,$isin,'euronext_delayed','mifir_'.$feed.'-replay',$end,$times);
        if (!$r) return null;
        if ($r['session_date']!==$day) continue;
        $id=$r['id'];
        $trade=[$r['pieces'],$r['market_at'],$r['slot']];
        if (!array_key_exists($id,$trades)) $trades[$id]=$trade;
        elseif ($trades[$id]!==$trade) $trades[$id]=null;
    }
    return $trades?fingerprint($trades):null;
}

// Choose at most one active segment per tick. Retry failed downloads after
// 30 minutes. Successful files can be revisited for delayed corrections.
function due(\PDO $db,string $folder,array $assets,DateTimeImmutable $now):?string {
    $day=$now->format('Y-m-d');
    $q=$db->prepare("SELECT i.normalized_value isin,v.venue FROM m2_market_session_volumes v
        JOIN m2_asset_identifiers i ON i.asset_id=v.asset_id AND i.identifier_type='isin'
        AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
        WHERE v.session_date=? AND v.basis='executions' AND v.pieces>0");
    $q->execute([$day]);
    $due=[];
    foreach ($q as $r) {
        $mic=$r['venue'];
        if (feedFor('euronext_delayed',$mic)===null || !isset($assets[$r['isin']]) || !eligible($mic,$now)) continue;
        $feed=feedFor('euronext_delayed',$mic).'-'.($assets[$r['isin']]['class']==='etf'?'ETFS_FUNDS':'EQUITIES');
        $last=state($folder,$feed)['attempt']??0;
        if ($last+1800<=$now->getTimestamp()) $due[$feed]=$last;
    }
    asort($due);
    return array_key_first($due);
}

function remember(string $folder,string $feed,array $result,DateTimeImmutable $now):void {
    $prior=state($folder,$feed);
    if (($prior['day']??'')!==$now->format('Y-m-d')) $prior=[];
    $prior['attempt']=$now->getTimestamp();
    $prior['status']=$result['status']??'unavailable';
    if ($prior['status']==='ok') {
        $prior=['attempt'=>$prior['attempt'],'day'=>$now->format('Y-m-d'),'status'=>'ok',
            'through'=>$result['through'],'sha'=>$result['sha'],'assets'=>$result['assets']];
    }
    publishVolume(path($folder,$feed),$prior);
}

// The evidence archive deduplicates payloads. Its first stored time cannot tell
// whether a later, byte-identical reply actually arrived on the wire.
function frankfurtReceipt(string $isin,?string $stamp,array $response):?array {
    if (!$stamp || ($response['http_status']??null)!==200 || !is_string($response['body']??null)) return null;
    $at=DateTimeImmutable::createFromFormat('!Y-m-d H:i:s.u',$stamp,new DateTimeZone('UTC'));
    if (!$at || $at->format('Y-m-d H:i:s.u')!==$stamp || !eligible('XFRA',$at)) return null;
    $payload=json_decode($response['body'],true);
    if (!is_array($payload) || isset($payload['error'])) return null;
    $doc=['request'=>'boerse_frankfurt_trade','isin'=>$isin,'evidence'=>$payload];
    $v=\Mosa2\DayVolume\pieces($doc,$isin,$at->setTimezone(new DateTimeZone('Europe/Berlin')),$at);
    return $v ? ['isin'=>$isin]+$v : null;
}

function withReceipt(?array $receipt):\Closure {
    return static function(string $folder,DateTimeImmutable $now,string $asset,string $isin,array &$v,array $trades) use ($receipt):bool {
        if ($v['mic']!=='XFRA') return confirmed($folder,$now,$asset,$isin,$v,$trades);
        if (!eligible('XFRA',$now) || $v['source']!=='boerse_frankfurt_api'
            || $v['kind']!=='cumulative_session_snapshot') return false;
        $day=$now->setTimezone(new DateTimeZone('Europe/Berlin'));
        $seen=new DateTimeImmutable($v['observed_at']);
        if ($v['session_date']!==$day->format('Y-m-d') || $seen>$now
            || $seen->setTimezone($day->getTimezone())->format('Y-m-d')!==$v['session_date']) return false;

        // A single bounded proof per asset. Never reuse the old, second-resolution proof.
        $key='xfra-receipt-v2-'.$asset.'-'.$isin;
        $prior=state($folder,$key);
        $value=[$v['session_date'],$v['market_at'],$v['pieces']];
        $same=($prior['value']??null)===$value;
        $at=null;
        if ($receipt!==null) {
            if ($receipt['isin']!==$isin || $receipt['session_date']!==$v['session_date']) return false;
            $at=new DateTimeImmutable($receipt['observed_at']);
            if ($at>$now || !eligible('XFRA',$at)) return false;
        }
        if (!$v['pieces'] || ($receipt && [$receipt['market_at'],$receipt['pieces']]!==[$v['market_at'],$v['pieces']])) {
            if ($prior) publishVolume(path($folder,$key),[]);
            return false;
        }
        $first=$same ? ($prior['first_us']??null) : null;
        $last=$same ? ($prior['second_us']??null) : null;
        $lower=(int)$day->setTime(22,30)->format('Uu');
        $upper=(int)$now->format('Uu');
        if (!is_int($first) || $first<$lower || $first>$upper) {
            if ($at) publishVolume(path($folder,$key),['value'=>$value,'first_us'=>(int)$at->format('Uu')]);
            elseif ($prior) publishVolume(path($folder,$key),[]);
            return false;
        }
        if (!is_int($last) || $last>$upper || $last-$first<60000000) {
            if (!$at || (int)$at->format('Uu')-$first<60000000) return false;
            $last=(int)$at->format('Uu');
            publishVolume(path($folder,$key),['value'=>$value,'first_us'=>$first,'second_us'=>$last]);
        }
        // Never project a final balance back to an earlier intraday cutoff.
        if ($last>(int)$seen->format('Uu')) {
            $v['observed_at']=gmdate('Y-m-d\TH:i:s',intdiv($last,1000000)).sprintf('.%06dZ',$last%1000000);
        }
        return true;
    };
}

function confirmed(string $folder,DateTimeImmutable $now,string $asset,string $isin,array $v,array $trades):bool {
    $mic=$v['mic'];
    $local=$now->setTimezone(new DateTimeZone('Europe/Berlin'));
    if (!eligible($mic,$local) || $v['session_date']!==$local->format('Y-m-d') || !$v['pieces']) return false;
    $seen=new DateTimeImmutable($v['observed_at']);
    if ($seen>$now || $seen->setTimezone($local->getTimezone())->format('Y-m-d')!==$v['session_date']) return false;
    // A snapshot read from disk alone cannot supply fresh XFRA receipts.
    if (!$trades || $v['kind']!=='archived_trades_sum') return false;
    if (feedFor('deutsche_boerse_delayed',$mic)!==null && $v['source']==='deutsche_boerse_delayed') {
        $stream=state($folder,feedFor('deutsche_boerse_delayed',$mic).'-posttrade');
        return covered($stream,$isin.'-'.$asset,$now)
            && (new DateTimeImmutable($v['market_at']))->getTimestamp()<=$stream['last'];
    }
    if (feedFor('euronext_delayed',$mic)===null || $v['source']!=='euronext_delayed') return false;
    foreach (['EQUITIES','ETFS_FUNDS'] as $segment) {
        $feed=feedFor('euronext_delayed',$mic).'-'.$segment;
        $proof=state($folder,$feed);
        $entry=$proof['assets'][$isin]??null;
        if (!$entry || $proof['day']!==$v['session_date'] || $proof['through']>$now->getTimestamp()
            || !preg_match('/^[a-f0-9]{64}$/D',$entry['sha'])) continue;
        $end=$now->setTimestamp($proof['through']);
        if (!eligible($mic,$end) || $end->format('Y-m-d')!==$v['session_date']) continue;
        $sha=$entry['sha'];
        $body=readVolumeArchive($folder,['sha'=>$sha,'storage_key'=>substr($sha,0,2).'/'.$sha.'.ndjson.gz']);
        if (replay($body,$isin,$mic,$feed,$end)===fingerprint($trades)) return true;
    }
    return false;
}
