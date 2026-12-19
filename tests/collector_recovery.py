"""M02.5: kill only our isolated child. No real feed, cron, hosting account or remote DB."""
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor

ROOT = Path(__file__).resolve().parents[1]
HELPER = ROOT / 'tests/fixtures/collector_recovery.php'
ISINS = ['DE0007236101', 'NO0010081235', 'SE0000115446', 'US0378331005']
ENTRY = 'scripts/market_collector/mosa_tick.php'


def between(code, start, end, replacement):
    assert code.count(start) == 1 and code.count(end) == 1
    return code[:code.index(start)] + replacement + code[code.index(end):]


def instrument(project):
    # All substitutions live exclusively in a disposable copy. The scheduler,
    # lock, quote writer, current projection, cursor and reporting stay in use.
    for folder in ('scripts', 'api', 'docs/database', 'config'):
        shutil.copytree(ROOT / folder, project / folder)
    db = project / 'scripts/phase2/postcheck.php'
    db.write_text(between(db.read_text(), '    check($password!==', '    $p->exec("SET NAMES',
                          '    $p=\\isolatedConnection();\n'))
    entry = project / ENTRY
    code = between(entry.read_text(), '        $configFile=$subscription', '        // User decision:',
                   "        $password='fixture';\n")
    code = code.replace('/opt/alt/python311/bin/python3.11', sys.executable)
    code = between(code, '                    $acquired=acquire(', "                    $fact=$acquired",
                   '                    $acquired=\\fixtureQuote($isin);\n')
    code = between(code, '            $feedStatus=[];', "            $health=$periodic.",
                   '            $feedStatus=[];$ratingRows=[];\n')
    slot = '                    $identity=syncIdentity('
    assert code.count(slot) == 1
    entry.write_text(code.replace(slot, "                    \\stopPoint('current');\n" + slot))
    writer = project / 'scripts/market_collector/live_persistence.php'
    code = writer.read_text()
    commit = "same($p->commit(),true,'commit');"
    assert code.count(commit) == 1
    writer.write_text(code.replace(commit, "\\stopPoint('transaction');" + commit + "\\stopPoint('observation');"))
    return ['php', '-d', 'auto_prepend_file=' + str(HELPER), str(entry)]


def snapshot():
    return json.loads(subprocess.check_output(['php', HELPER, 'check'], timeout=15))


def scheduled_tick(deadline, cmd, env):
    # Arm this before the interruption. No input from the fault injector.
    time.sleep(max(0, deadline - time.monotonic()))
    return json.loads(subprocess.check_output(cmd, env=env, timeout=60))


def run_test(root, timer):
    periodic = root / 'private/mosa2-collector/periodic'
    project = periodic / 'releases' / ('a' * 40)
    state = periodic / 'state'
    (state / 'market-evidence').mkdir(parents=True)
    (periodic / 'work').mkdir()
    cursor = state / 'market-scheduler-cursor-v1.txt'
    health = state / 'market-file-health.json'
    audit = state / 'quote-audit.json'
    cmd = instrument(project)
    subprocess.run(['php', HELPER, 'seed', ROOT, *ISINS], check=True, timeout=60)
    start = int(time.time()) - 90
    expected = {}
    saved = {}
    for turn, stage in enumerate(('acquisition', 'transaction', 'observation', 'current')):
        offset = int(cursor.read_text()) if cursor.exists() else 0
        order = ISINS[offset:] + ISINS[:offset]
        price = 100 + turn
        stamp = time.strftime('%Y-%m-%d %H:%M:%S.000000', time.gmtime(start + turn))
        env = dict(os.environ, PENDING_ISIN=order[1], MARKET_AT=stamp, PRICE=str(price))
        before = {p: p.read_bytes() if p.exists() else None for p in (health, audit)}
        with subprocess.Popen(cmd, env=dict(env, INTERRUPT_AT=stage), stdout=subprocess.PIPE, text=True) as child:
            try:
                line = child.stdout.readline().strip()
                assert line == 'READY ' + stage, (stage, line)
                pos = cursor.read_bytes()
                assert int(pos) == (offset + 1) % 4 and snapshot()['busy']
                # A concurrent scheduled invocation must be a no-op.
                assert not subprocess.check_output(cmd, env=env, timeout=15)
                assert cursor.read_bytes() == pos
                assert all(not p.exists() if b is None else p.read_bytes() == b for p, b in before.items())
                deadline = time.monotonic() + 4
                first = timer.submit(scheduled_tick, deadline, cmd, env)
            finally:
                child.kill()
                child.wait(timeout=10)
        assert child.returncode == -signal.SIGKILL
        for _ in range(50):
            interrupted = snapshot()
            if not interrupted['busy']:
                break
            time.sleep(.1)
        assert time.monotonic() < deadline and not interrupted['busy']
        assert cursor.read_bytes() == pos
        assert all(not p.exists() if b is None else p.read_bytes() == b for p, b in before.items())
        pending = [row for row in interrupted['history'] if row['market_at'] == stamp]
        assert len(pending) == (2 if stage in ('observation', 'current') else 1), pending
        pending_id = next((r['id'] for r in pending if r['normalized_value'] == order[1]), None)
        published = (interrupted['current'] or {}).get(order[1])
        assert (pending_id is not None and pending_id == published) == (stage == 'current')
        # Accelerated schedule: normal invocation, no checkpoint/DB repair or reset.
        for i, batch in enumerate((order[1:3], [order[3], order[0]])):
            tick = first.result(timeout=65) if not i else scheduled_tick(time.monotonic(), cmd, env)
            assert list(tick['items']) == batch, tick
            resumed = {'observation': 'DUPLICATE_UNCHANGED', 'current': 'UNCHANGED'}.get(stage, 'INSERT')
            assert [v.get('writer') for v in tick['items'].values()] == (
                ['INSERT', 'UNCHANGED'] if i else [resumed, 'INSERT']), tick
            assert all('failure' not in v and (v['writer']=='UNCHANGED' or v.get('readback')=='PASS')
                       for v in tick['items'].values()), tick
            assert list(json.loads(audit.read_text())[-1]['items']) == batch
            report = json.loads(health.read_text())
            assert report['due'] == len(batch) and report['started'] == json.loads(audit.read_text())[-1]['start']
            assert report['started'] <= report['utc'] and health.read_bytes() != before[health]
            if not i:
                assert int(cursor.read_text()) == (offset+3) % 4
                assert len(snapshot()['history']) == 4*turn+3
        for isin in ISINS:
            expected[isin, stamp] = price
        after = snapshot()
        assert not after['busy'] and len(after['history']) == len(expected), after
        for row in after['history']:
            key = row['normalized_value'], row['market_at']
            assert row['n'] == 1 and float(row['price']) == expected[key], row
            assert saved.setdefault(key, row['id']) == row['id']
        assert after['current'] == {i: saved[i, stamp] for i in ISINS}, after
        assert all(saved[row['normalized_value'], stamp] == row['id'] for row in pending)
        print('M025_PASS', stage, 'timer=armed lock=exclusive resume=pending', resumed,
              'origin=4/4 history=', len(saved), flush=True)


if __name__ == '__main__':
    if os.environ.get('GITHUB_ACTIONS') != 'true' or not __debug__:
        raise SystemExit('Actions disposable DB and enabled checks required')
    with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(max_workers=1) as timer:
        run_test(Path(tmp), timer)
