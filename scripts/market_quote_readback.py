"""Read the pinned M2 cron, current quotes, archived L&S fields and bounded tick traces."""
import json
import re

import market_release_check as release

REPORT = release.DB + r"""
$db->exec('SET SESSION MAX_EXECUTION_TIME=2500');
$state=$base.'/private/mosa2-collector/periodic/state';
$out=['utc'=>gmdate('c'),'cursor'=>(int)file_get_contents($state.'/market-scheduler-cursor-v1.txt')];
$out['waits']=$db->query("SELECT s.source_key,k.stream_key,k.cursor_value,k.updated_at,k.watermark_at
 FROM m2_sync_checkpoints k JOIN m2_sources s ON s.id=k.source_id
 WHERE (k.stream_key='scheduled_market_cooldown' OR k.stream_key REGEXP '^(lang_schwarz|tradegate|boerse_frankfurt).*:')
 AND k.updated_at>UTC_TIMESTAMP()-INTERVAL 36 HOUR ORDER BY k.updated_at DESC LIMIT 100")->fetchAll(PDO::FETCH_NUM);
$rows=$db->query("SELECT i.normalized_value isin,i.asset_id,s.source_key,c.market_at,c.observed_at,
 c.bid,c.ask,c.price,c.currency,c.observation_id,o.id matched,
 (SELECT MAX(market_at) FROM m2_market_observations WHERE asset_id=i.asset_id) newest
 FROM m2_asset_identifiers i JOIN m2_assets a ON a.entity_id=i.asset_id AND a.status='active'
 LEFT JOIN m2_market_current c ON c.asset_id=i.asset_id LEFT JOIN m2_sources s ON s.id=c.source_id
 LEFT JOIN m2_market_observations o ON o.id=c.observation_id AND o.asset_id=c.asset_id
 AND o.route_id=c.route_id AND o.source_id=c.source_id AND o.market_at=c.market_at AND o.price=c.price
 AND o.bid<=>c.bid AND o.ask<=>c.ask AND o.dedupe_key=c.observation_dedupe_key
 WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
 ORDER BY i.normalized_value LIMIT 100")->fetchAll();
$archive=$db->prepare("SELECT f.observed_at,LOWER(HEX(d.sha256)) sha FROM m2_provider_fetches f
 JOIN m2_files d ON d.id=f.file_id WHERE f.asset_id=? AND f.parser_key='market_response_lang_schwarz_page'
 AND f.http_status=200 ORDER BY f.id DESC LIMIT 1");
foreach ($rows as $row){
    $isin=$row['isin'];
    $archive->execute([$row['asset_id']]);
    if ($file=$archive->fetch()){
        $sha=$file['sha'];
        $path=$state.'/market-evidence/'.substr($sha,0,2).'/'.$sha.'.ndjson.gz';
        if (realpath($path)===$path && hash_file('sha256',$path)===$sha) {
            $doc=json_decode(gzdecode(file_get_contents($path)),true);
            if (($doc['isin']??null)===$isin) {
                $row['ls']=['received'=>$file['observed_at']];
                foreach($doc['evidence']['fields'] as $field){
                    if($field['instrument_match'] && in_array($field['field'],['midTime','bid','ask'],true))
                        $row['ls'][$field['field']]=substr($field['value'],0,40);
                }
            }
        }
    }
    $out['quotes'][$isin]=$row;
}
// Seven completed Berlin days. Compare coverage of the current route with all
// matching EUR quotes without exporting holdings, quantities or purchase prices.
$zone=new DateTimeZone('Europe/Berlin');
$utc=new DateTimeZone('UTC');
$end=new DateTimeImmutable('today',$zone);
$coverage=$db->prepare("SELECT COUNT(DISTINCT a.entity_id) total,
    COUNT(DISTINCT CASE WHEN o.route_id=c.route_id AND o.source_id=c.source_id THEN c.asset_id END) current_route,
    COUNT(DISTINCT CASE WHEN r.id IS NOT NULL AND s.id IS NOT NULL THEN c.asset_id END) eligible
    FROM m2_assets a JOIN m2_entities e ON e.id=a.entity_id AND e.entity_type='asset' AND e.status='active'
    LEFT JOIN m2_market_current c ON c.asset_id=a.entity_id
    LEFT JOIN m2_market_observations o ON o.asset_id=c.asset_id AND o.market_at>=? AND o.market_at<?
        AND o.observation_format_version=2 AND o.quote_unit_key='EUR' AND o.quote_unit_version=1
        AND o.currency='EUR' AND o.price>0 AND o.observed_at<=UTC_TIMESTAMP(6)
    LEFT JOIN m2_asset_source_routes r ON r.id=o.route_id AND r.asset_id=o.asset_id AND r.source_id=o.source_id
        AND r.route_type='quote' AND r.quote_unit_key=o.quote_unit_key AND r.quote_unit_version=o.quote_unit_version
    LEFT JOIN m2_sources s ON s.id=r.source_id AND s.enabled=1 AND s.source_type='market_data'
    WHERE a.status='active' AND EXISTS (SELECT 1 FROM m2_asset_identifiers i WHERE i.asset_id=a.entity_id
        AND i.identifier_type='isin' AND i.scope_key='' AND i.is_primary=1 AND i.valid_to IS NULL)
    AND COALESCE((SELECT ev.metadata_json->>'$.state' FROM m2_events ev WHERE ev.entity_id=a.entity_id
        AND ev.event_type='market_tracking' ORDER BY ev.occurred_at DESC,ev.id DESC LIMIT 1),'invested')<>'watch'");
for($n=0;$n<7;$n++){
    $start=$end->modify('-1 day');
    $coverage->execute([$start->setTimezone($utc)->format('Y-m-d H:i:s'),$end->setTimezone($utc)->format('Y-m-d H:i:s')]);
    $out['portfolio_coverage'][$start->format('Y-m-d')]=$coverage->fetch(PDO::FETCH_ASSOC);
    $end=$start;
}
$db->rollBack();
$health=$state.'/market-file-health.json';
if(is_file($health))$out['health']=json_decode(file_get_contents($health),true)['utc']??null;
// Only emit aggregate cron results from this job, never raw log text.
$log=$state.'/mosa-cron.log';
if(is_file($log) && realpath($log)===$log){
    $handle=fopen($log,'rb');
    if(filesize($log)>4194304) fseek($handle,-4194304,SEEK_END);
    $history=[];
    while(($line=fgets($handle,262144))!==false){
        $run=json_decode($line,true);
        if(!is_array($run['items']??null) || !is_string($run['checked_at']??null)) continue;
        $at=strtotime($run['checked_at']);
        if(!$at || $at<time()-86400) continue;
        $bucket=gmdate('Y-m-d H',$at);
        $history[$bucket]??=['ticks'=>0,'due'=>0,'unavailable'=>0,'http'=>[]];
        $history[$bucket]['ticks']++;
        $history[$bucket]['due']+=count($run['items']);
        $history[$bucket]['unavailable']+=count($run['unavailable']??[]);
        foreach ($run['provider_requests']??[] as $request) {
            if(!in_array($request['key']??null,['lang_schwarz_search','lang_schwarz_page'],true)) continue;
            $name=$request['key'].'_'.$request['status'];
            $history[$bucket]['http'][$name]=($history[$bucket]['http'][$name]??0)+1;
        }
    }
    fclose($handle);
    $out['cron']=$history;
}
echo json_encode($out,JSON_THROW_ON_ERROR);
"""


TRACE = release.DB + r"""
$path=$base.'/private/mosa2-collector/periodic/state/quote-audit.json';
$ticks=[];
if (is_file($path) && realpath($path)===$path) {
    $ticks=json_decode(file_get_contents($path),true,64,JSON_THROW_ON_ERROR);
}
$match=$db->prepare("SELECT o.id,o.price,o.bid,o.ask,o.currency FROM m2_asset_identifiers i
    JOIN m2_market_observations o ON o.asset_id=i.asset_id JOIN m2_sources s ON s.id=o.source_id
    WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
    AND i.normalized_value=? AND o.market_at=? AND s.source_key=? AND o.price=?
    ORDER BY o.id DESC LIMIT 1");
$bytes=0;
$selected=[];
foreach(array_reverse($ticks) as $tick){
    foreach($tick['items'] as $isin=>&$item){
        if(!isset($item['choice'])) continue;
        [$provider,$market,$price]=$item['choice'];
        $match->execute([$isin,$market,'provider:'.$provider,$price]);
        $item['saved']=$match->fetch(PDO::FETCH_NUM);
    }
    unset($item);
    $bytes+=strlen(json_encode($tick))+1;
    if($bytes>63000) break;
    array_unshift($selected,$tick);
}
$db->rollBack();
echo json_encode($selected,JSON_THROW_ON_ERROR);
"""


VOLUME_CHECK = release.DB + r"""
require $mosa_input['module'];
$folder=$base.'/private/mosa2-collector/periodic/state/market-evidence';
$db->exec('SET SESSION MAX_EXECUTION_TIME=2500');
$local=new DateTimeImmutable('now',new DateTimeZone('Europe/Berlin'));
$assets=$db->query("SELECT i.normalized_value isin FROM m2_asset_identifiers i JOIN m2_assets a ON a.entity_id=i.asset_id
    WHERE a.status='active' AND i.identifier_type='isin' AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL
    ORDER BY i.normalized_value LIMIT 100")->fetchAll();
$start=hrtime(true);
$batch=\Mosa2\DayVolume\registeredRatings($db,$folder,$local,$assets);
$readMs=round((hrtime(true)-$start)/1e6,2);
$seen=$batch['stamp']??'';
$again=\Mosa2\DayVolume\registeredRatings($db,$folder,$local,$assets,$seen);
$info=['time'=>$local->format('c'),'assets'=>count($assets),'errors'=>$batch['errors'],'ms'=>$readMs,
    'stamp'=>substr($seen,0,12),'repeat'=>$again['status'],'bounds'=>[],'mismatches'=>0,'no_rating'=>0];
$q=$db->prepare("SELECT i.normalized_value isin,v.venue,v.observed_at FROM m2_market_session_volumes v
    JOIN m2_asset_identifiers i ON v.asset_id=i.asset_id AND i.identifier_type='isin'
    AND i.is_primary=1 AND i.scope_key='' AND i.valid_to IS NULL WHERE v.session_date=?");
$q->execute([$local->format('Y-m-d')]);
$times=[];
foreach($q as $r) $times[$r['isin']][$r['venue']]=$r['observed_at'];
foreach($assets as $asset){
    $isin=$asset['isin'];
    $item=$batch['items'][$isin]??[];
    if(!empty($item['error'])) continue;
    $rating=$item['rating']??null;
    if(!$rating){++$info['no_rating'];continue;}
    $until=$rating['until'];
    $info['bounds'][$until]=($info['bounds'][$until]??0)+1;
    $cut=$local->getTimestamp();
    foreach($rating['venues'] as $mic){
        $stamp=$times[$isin][$mic]??null;
        if(!$stamp){++$info['mismatches'];continue 2;}
        $cut=min($cut,(new DateTimeImmutable($stamp,new DateTimeZone('UTC')))->getTimestamp());
    }
    if ($local->setTimestamp(intdiv($cut,900)*900)->format('H:i')!==$until) ++$info['mismatches'];
}
$db->rollBack();
echo json_encode($info,JSON_THROW_ON_ERROR);
"""


def main():
    with release.ssh.ssh_client(release.testsite.configuration(), {}, release.paramiko) as transport:
        cron = release.run(transport, '/usr/bin/crontab -l')
        jobs = [line for line in cron.splitlines() if not line.lstrip().startswith(b'#')
                and b'/scripts/market_collector/mosa_tick.php' in line]
        if len(jobs) != 1:
            raise ValueError('Expected one M2 scheduler')
        job = jobs[0]
        pin = re.search(rb'/releases/([a-f0-9]{40})/scripts/market_collector/mosa_tick\.php', job)
        schedule = job.split()[:5]
        if all(re.fullmatch(rb'[0-9*/,-]+', field) for field in schedule):
            print('M2_SCHEDULE', b' '.join(schedule).decode())
        print('M2_PIN', pin[1].decode(), 'every_minute', schedule in ([b'*'] * 5, [b'*/1'] + [b'*'] * 4),
              'discard_output', b'/dev/null' in job)
        binary, _ = release.remote.capability(transport)
        directory = release.releases.PERIODIC
        with release.paramiko.SFTPClient.from_transport(transport) as sftp:
            for folder in ('', '/state', '/logs'):
                try:
                    names = sftp.listdir(directory + folder)
                except FileNotFoundError:
                    continue
                print('M2_LOG_FILES', folder, [n for n in names if re.fullmatch(r'[a-zA-Z0-9_.-]+\.(?:log|jsonl|out)', n)])
        ticks = release.php(transport, binary, TRACE)
        report = release.php(transport, binary, REPORT)
        report['volume_check'] = release.php(transport, binary, VOLUME_CHECK,
                                             module=release.web.TEST_ROOT + '/api/market_volume_batch.php')
        report['ticks'] = ticks
        for key, value in report.items():
            if key == 'quotes':
                for row in value.values():
                    print('M2_QUOTE', json.dumps(row))
            elif key == 'ticks':
                for tick in value:
                    print('M2_TICK', json.dumps(tick))
            else:
                print('M2_' + key.upper(), json.dumps(value))


if __name__ == '__main__':
    main()
