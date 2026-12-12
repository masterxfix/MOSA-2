"""Switch the existing M2 market job and verify the requested observations."""
import os
import re
import subprocess
import sys
import time

import market_release_check as release


def verify_index(transport, binary, baseline):
    deadline = time.monotonic() + 300
    state = None
    while time.monotonic() < deadline:
        state = release.php(transport, binary, """
            $file=$mosa_input['path'];
            $s=is_file($file)?json_decode(file_get_contents($file),true):[];
            echo json_encode(['error'=>isset($s['transport_version'])?($s['last_error_code']??null):null,'current'=>$s['current']??null]);
        """, path=release.releases.PERIODIC + "/state/m2_fear_greed.json")
        if state['error']:
            raise RuntimeError('Index source: ' + state['error'])
        point = state['current']
        if point and len(point['indicators']) == 7:
            current = release.php(transport, binary, release.PROGRESS)
            if any(int(current.get(k, 0)) > int(v) for k, v in baseline.items()):
                print('Automatic quote and index readback', point['source_as_of'], point['value'], point['rating'], flush=True)
                return
        time.sleep(8)
    raise RuntimeError('Index / automatic quote readback still missing')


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
