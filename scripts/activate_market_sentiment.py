"""Switch the existing M2 market job and verify the requested observations."""
import os
import re
import subprocess
import sys
import time

import market_release_check as release


def verify_index(transport, binary, baseline):
    """Require the scheduled release to publish a valid VIX series as well as quote progress."""
    deadline = time.monotonic() + 300
    sha = os.environ['GITHUB_SHA']
    root = release.releases.PERIODIC
    started = int(time.time())
    status = {}
    while time.monotonic() < deadline:
        status = release.php(transport, binary, r"""
            require $mosa_input['module'];
            $dir=$mosa_input['dir'];
            $read=static fn($name)=>json_decode((string)@file_get_contents($dir.'/'.$name),true);
            $health=$read('market-file-health.json');
            $now=time();
            $session=\Mosa2\MarketVix\minutes($dir.'/m2_vix_readings.json',$now,true);
            $series=$session['points']??[];
            $fg=$read('m2_fear_greed.json');
            $ny=(new DateTimeImmutable('now',new DateTimeZone('America/New_York')));
            $today=$ny->format('Y-m-d');
            $open=$ny->format('N')<=5 && $ny->format('H:i')>='09:30' && $ny->format('H:i')<='16:15';
            $daily=\Mosa2\MarketVix\snapshot($dir.'/m2_vix_daily.csv',false);
            $latest=substr($daily['source_as_of']??'',0,10);
            $last=$series ? end($series)[0] : 0;
            echo json_encode([
                'release'=>$health['release']??null,'start'=>strtotime($health['started']??'')?:0,
                'readings'=>$health['feeds']['vix_readings']['status']??'unknown',
                'fetched'=>$session['fetched']??0,'session'=>$session['key']??null,'points'=>count($series),'last'=>$last,
                'fresh'=>$latest!=='' && ($session['key']??'')>=$latest && ($open ? $now-$last<=10800 : ($session['key']??'')===$latest)
                    && (!$open || ($session['key']??'')===$today),
                'sentiment'=>count($fg['current']['indicators']??[])===7 && empty($fg['last_error_code'])
            ]);
        """, module=root+'/releases/'+sha+'/api/market_vix.php', dir=root+'/state')
        if status['release'] == sha and status['start'] >= started:
            if status['readings'] not in ('stored', 'not_due', 'unchanged'):
                raise RuntimeError('VIX source readback: ' + str(status))
            if status['fetched'] >= started and status['fresh'] and status['points'] >= 1 and status['sentiment']:
                current = release.php(transport, binary, release.PROGRESS)
                if any(int(current.get(k, 0)) > int(v) for k, v in baseline.items()):
                    print('Verified VIX, sentiment and automatic quote', status, flush=True)
                    return
        time.sleep(8)
    raise RuntimeError('Index acceptance incomplete: ' + str(status))


def verify_nasdaq(transport, binary, baseline):
    deadline = time.monotonic() + 300
    path = release.releases.PERIODIC
    while time.monotonic() < deadline:
        rows = release.php(transport, binary, release.DB + r"""
            require $mosa_input['module'];
            $isins=$db->query("SELECT i.normalized_value FROM m2_asset_identifiers i JOIN m2_assets a ON a.entity_id=i.asset_id
                WHERE i.identifier_type='isin' AND i.is_primary=1 AND i.valid_to IS NULL AND a.status='active'")->fetchAll(PDO::FETCH_COLUMN);
            $found=[];
            foreach($isins as $isin) {
                $r=\Mosa2\NasdaqMonthly\detail($db,$mosa_input['evidence'],$isin);
                if($r!==null)$found[$isin]=$r;
            }
            $db->rollBack();echo json_encode((object)$found);
        """, module=path+'/releases/'+os.environ['GITHUB_SHA']+'/api/nasdaq_monthly.php',
                           evidence=path+'/state/market-evidence')
        if rows:
            current = release.php(transport, binary, release.PROGRESS)
            if any(int(current.get(k, 0)) > int(v) for k, v in baseline.items()):
                print('Nasdaq monthly readback', rows, flush=True)
                return
        time.sleep(8)
    raise RuntimeError('No verified Nasdaq monthly instrument and new automatic quote')


def verify_market(transport, binary, baseline):
    """Verify quote progress and continued coverage of previously stored daily-volume feeds."""
    deadline = time.monotonic() + 300
    while time.monotonic() < deadline:
        rows = release.php(transport, binary, release.DB + r"""
            require $mosa_input['catalog'];
            $read=$db->prepare("SELECT i.normalized_value isin,v.session_date,v.pieces,
                    v.observed_at,c.cursor_value checkpoint
                FROM m2_sources s JOIN m2_market_session_volumes v ON v.source_id=s.id AND v.venue=?
                JOIN m2_assets a ON a.entity_id=v.asset_id AND a.status='active'
                JOIN m2_asset_identifiers i ON i.asset_id=a.entity_id AND i.identifier_type='isin'
                    AND i.scope_key='' AND i.is_primary=1 AND i.valid_to IS NULL
                LEFT JOIN m2_sync_checkpoints c ON c.source_id=s.id AND c.stream_key=CONCAT('volume:',i.normalized_value)
                WHERE s.source_key=? AND s.enabled=1 AND v.session_date>=UTC_DATE()-INTERVAL 8 DAY
                    AND v.session_date=(SELECT MAX(prev.session_date) FROM m2_market_session_volumes prev
                        WHERE prev.asset_id=v.asset_id AND prev.venue=v.venue AND prev.source_id=s.id)
                ORDER BY i.normalized_value");
            $rows=[];
            foreach (\Mosa2\MarketSources\scheduled() as $key=>$provider) {
                if (($provider['data_role']??null)!=='daily_session_volume') continue;
                $read->execute([$provider['venue'],'provider:'.$key]);
                array_push($rows,...$read->fetchAll());
            }
            $db->rollBack();echo json_encode($rows);
        """, catalog=release.releases.PERIODIC + '/releases/' + os.environ['GITHUB_SHA'] + '/api/market_sources.php')
        current = release.php(transport, binary, release.PROGRESS)
        if (all(r['checkpoint'] == 'seen:' + r['session_date'] for r in rows)
                and any(int(current.get(k, 0)) > int(v) for k, v in baseline.items())):
            print('Automatic quote and session volume readback', rows, flush=True)
            return
        time.sleep(8)
    raise RuntimeError('Missing automatic quote or session volume confirmation: ' + str(rows))


def main():
    sha = os.environ['GITHUB_SHA']
    if (sha != os.environ['M2_EXPECTED_COMMIT'] or os.environ['GITHUB_REF'] != 'refs/heads/main'
            or os.environ['GITHUB_REPOSITORY'] != 'masterxfix/MOSA-2'):
        raise ValueError('Expected M2 main revision')
    with release.ssh.ssh_client(release.testsite.configuration(), {}, release.paramiko) as transport:
        cron = release.run(transport, '/usr/bin/crontab -l')
        pattern = re.escape(release.releases.PERIODIC.encode()) + rb'/releases/([a-f0-9]{40})/scripts/market_collector/mosa_tick\.php'
        pins = [pin.decode() for line in cron.splitlines() if not line.lstrip().startswith(b'#') for pin in re.findall(pattern, line)]
        if len(pins) != 1:
            raise ValueError('Expected exactly one M2 collector')
        # A history rewrite can change the active commit ID while preserving its entire tree.
        tree = subprocess.check_output(['git', 'rev-parse', '--verify', pins[0] + '^{tree}'], text=True).strip()
        ancestors = subprocess.check_output(['git', 'log', '--format=%T', sha], text=True).splitlines()
        if tree not in ancestors:
            raise ValueError('Active M2 release tree is outside the release history')
        import verify_market_volume
        if sys.argv[1:] == ['volume']:
            verify_market_volume.prepare(transport, sha)
        verify = {'volume': verify_market_volume.verify, 'nasdaq': verify_nasdaq, 'market': verify_market, 'index': verify_index}
        release.activate(transport, sha, release.releases.PERIODIC + '/releases/' + sha, pins[0],
                         verify[sys.argv[1] if sys.argv[1:] else 'index'])


if __name__ == '__main__':
    main()
