"""Read-only Schema 9 checks. Aggregate output only."""
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import sys
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0,str(HERE.parent))
import collector_actions as ssh
import collector_db_locality as remote
import deploy_test_sftp as dep


def contract():
    ledger, tables = [], []
    for i, path in enumerate(sorted((ROOT/'docs/database/migrations').glob('*.sql')),1):
        if not path.name.startswith(f'{i:04d}_'):
            raise RuntimeError('migration numbering')
        data=path.read_bytes()
        ledger.append([str(i),path.stem,hashlib.sha256(data).hexdigest()])
        tables.extend(re.findall(r'^CREATE TABLE (m2_[a-z0-9_]+) \(', data.decode(), re.M))
    if len(ledger)!=9 or len(tables)!=47 or len(set(tables))!=47:
        raise RuntimeError('schema scope')
    return {'ledger':ledger,'tables':sorted(tables)}


def php(name):
    return (HERE/name).read_text().split('declare(strict_types=1);',1)[1]


def inspect(transport, binary):
    code=php('source.php')+"""
    try { echo json_encode(m026_info($mosa_input['plan']), JSON_THROW_ON_ERROR); }
    catch (Throwable $e) { echo json_encode(['check_error'=>get_class($e),'number'=>(int)$e->getCode()]);exit(1); }
    """
    rc,out,err,_=remote.remote_call(transport,remote.command(binary,remote.BOOTSTRAP),
        json.dumps(dict(source=code,plan=contract())).encode(),timeout=60)
    if err or rc:
        raise RuntimeError('inventory')
    return json.loads(out)


def validate(r):
    if (r['tables']!=47 or r['primary']!=47 or r['innodb']!=47 or any(r['objects'].values())
            or not r['mysql8'] or not r['owner_tables_match'] or not r['owner_ledger_match']):
        raise RuntimeError('schema 9 preflight failed')


if __name__=='__main__':
    import paramiko
    logging.getLogger('paramiko').disabled=True
    with ssh.ssh_client(dep.configuration(),{},paramiko) as transport:
        binary,_=remote.capability(transport)
        r=inspect(transport,binary)
        print('M026_INVENTORY',json.dumps(r,sort_keys=True))
        validate(r)
        print('M026_READ_ONLY_PASS')
