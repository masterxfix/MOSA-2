"""Fileless archive operation, appended to the existing no-follow directory library."""
import base64
import hashlib
import json
import re

EXECUTIONS = {'fundamentals-droneshield-fy2025-20261101-01', 'fundamentals-pne-q1-20261101-01', 'fundamentals-pne2025-20261101-01', 'fundamentals-zeiss2025-20261101-01', 'fundamentals-nel-q2-2026-20261108-01', 'fundamentals-nel-q2-2026-20261108-02', 'fundamentals-nel-q2-2026-20261108-03'}
EVIDENCE_EXECUTIONS = {'fundamentals-esef-nel-20261101-01', 'fundamentals-esef-pandora-20261101-01', 'fundamentals-esef-nel-20261101-02', 'fundamentals-esef-pandora-20261101-02', 'fundamentals-esef-nel-20261102-03', 'fundamentals-esef-pandora-20261102-03', 'fundamentals-esef-nel-20261102-04', 'fundamentals-esef-pandora-20261102-04', 'fundamentals-sec-nvidia-20261101-02', 'fundamentals-sec-rigetti-20261101-02', 'fundamentals-sec-nvidia-20261101-01', 'fundamentals-sec-rigetti-20261101-01', 'fundamentals-droneshield-html-fy2025-20261101-01', 'fundamentals-hkex-byd-20261102-01', 'fundamentals-hkex-ubtech-20261102-01', 'fundamentals-nel-q2-2026-20261108-01', 'fundamentals-nel-q2-2026-20261108-02', 'fundamentals-nel-q2-2026-20261108-03'}
CURATED_EXECUTIONS = {'fundamentals-curated-droneshield-fy2025-20261101-01',
                      'fundamentals-curated-nel-balances-orders-20261109-01',
                      'fundamentals-curated-nel-registered-shares-20261109-01'}
EXECUTIONS |= EVIDENCE_EXECUTIONS | CURATED_EXECUTIONS
ROOT = BASE + '/private/mosa2-collector'

def checked(data):
    if data['execution'].startswith(('fundamentals-review-', 'fundamentals-ecb-')):
        need(re.fullmatch('fundamentals-(review|ecb)-[a-f0-9]{32}', data['execution']) is not None, 'AUTHORIZATION')
    elif data['execution'].startswith('fundamentals-history-'):
        need(re.fullmatch('fundamentals-history-[a-f0-9]{32}', data['execution']) is not None, 'AUTHORIZATION')
    else:
        need(data['execution'] in EXECUTIONS, 'AUTHORIZATION')
    need(re.fullmatch('[0-9a-f]{40}', data['commit']), 'AUTHORIZATION')
    need((os.getuid(), os.geteuid(), os.getgid(), os.getegid()) == (UID, UID, GID, GID), 'ACCOUNT')
    paths = (BASE, BASE+'/private', ROOT, ROOT+'/runs', ROOT+'/locks')
    measured = {}
    for path in paths:
        fd = checked_fd(os, path, base_identity=tuple(measured[BASE]) if BASE in measured else None)
        try:
            s = os.fstat(fd)
            measured[path] = [s.st_dev, s.st_ino]
        finally:
            os.close(fd)
    if data.get('identity') is not None:
        need(measured == data['identity'], 'PRIVATE_PATH_CHANGED')
    return measured

def create_file(fd, name, raw):
    f = os.open(name, os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW, 0o600, dir_fd=fd)
    try:
        with os.fdopen(f, 'wb', closefd=False) as out:
            need(out.write(raw) == len(raw), 'SHORT_WRITE')
            out.flush()
            os.fsync(f)
    finally:
        os.close(f)
    os.fsync(fd)

def read_file(fd, name):
    f = os.open(name, os.O_RDONLY|os.O_NOFOLLOW, dir_fd=fd)
    try:
        s = os.fstat(f)
        need(stat.S_ISREG(s.st_mode) and (s.st_uid,s.st_gid,stat.S_IMODE(s.st_mode),s.st_nlink)==(UID,GID,0o600,1), 'FILE_PROTECTION')
        need(s.st_size <= 8*1024*1024, 'FILE_BOUND')
        with os.fdopen(f, 'rb', closefd=False) as stream:
            raw = stream.read(8*1024*1024+1)
        need(len(raw)==s.st_size, 'FILE_SIZE')
        return raw
    finally:
        os.close(f)

def operation(data):
    measured = checked(data)
    ONCE = data['execution']
    os.umask(0o077)
    action = data['action']
    review = ONCE.startswith(('fundamentals-review-','fundamentals-ecb-'))
    need(action in (('archive','verify') if review else ('reserve','archive','verify')), 'ACTION')
    locks = checked_fd(os, ROOT+'/locks', base_identity=tuple(measured[BASE]))
    runs = checked_fd(os, ROOT+'/runs', base_identity=tuple(measured[BASE]))
    try:
        token = json.dumps({'execution':ONCE,'commit':data['commit']},sort_keys=True).encode()
        if action == 'reserve':
            create_file(locks, ONCE+'.consumed', token)
            os.mkdir(ONCE, 0o700, dir_fd=runs)
            os.fsync(runs)
            return dict(identity=measured, reserved=True)
        if review:
            need(ONCE.rsplit('-',1)[1] == data['metadata']['sha256'][:32], 'HASH')
            if action == 'archive':
                try:
                    os.mkdir(ONCE, 0o700, dir_fd=runs)
                    os.fsync(runs)
                except FileExistsError:
                    pass
        else:
            need(read_file(locks, ONCE+'.consumed')==token, 'RESERVATION')
        fd = os.open(ONCE, os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW, dir_fd=runs)
        try:
            s=os.fstat(fd)
            need((s.st_uid,s.st_gid,stat.S_IMODE(s.st_mode))==(UID,GID,0o700), 'ARCHIVE_DIRECTORY')
            metadata = data['metadata']
            curated = ONCE in CURATED_EXECUTIONS or ONCE.startswith('fundamentals-review-')
            derived = ONCE in EVIDENCE_EXECUTIONS or curated or (
                ONCE.startswith('fundamentals-history-') and metadata.get('kind') == 'derived_evidence')
            need(metadata.get('kind') == ('curated_evidence' if curated else 'derived_evidence') if derived else metadata.get('kind') is None, 'STORAGE_KIND')
            body_name = 'evidence.json' if derived else 'response.body'
            meta_name = 'evidence-metadata.json' if derived else 'response.json'
            need(re.fullmatch('[0-9a-f]{64}',metadata['sha256']) is not None, 'HASH')
            if action == 'archive':
                raw=base64.b64decode(data['payload'],validate=True)
                need(len(raw)==metadata['bytes'] and hashlib.sha256(raw).hexdigest()==metadata['sha256'], 'PAYLOAD_HASH')
                if derived:
                    need(len(raw)<=131072 and metadata['content_type']=='application/json', 'EVIDENCE_BOUND')
                    doc=json.loads(raw)
                    if curated:
                        need(doc['kind']=='curated_evidence' and doc['format']=='mosa2-curated-evidence-v1'
                             and doc['input_method']=='manually_reviewed_public_facts' and doc['http_request_performed'] is False
                             and doc['http_response'] is None, 'EVIDENCE_KIND')
                    else:
                        need(doc['kind']=='derived_evidence' and doc['format']=='mosa2-fundamental-evidence-v1' and doc['source_response']['retained'] is False, 'EVIDENCE_KIND')
                    need(1<=len(doc['facts'])<=256, 'EVIDENCE_FACTS')
                for name, content in ((body_name,raw),(meta_name,json.dumps(metadata,sort_keys=True,ensure_ascii=True).encode())):
                    try:
                        create_file(fd,name,content)
                    except FileExistsError:
                        need(review and read_file(fd,name)==content, 'ARCHIVE_CONFLICT')
            raw=read_file(fd,body_name)
            need(len(raw)==metadata['bytes'] and hashlib.sha256(raw).hexdigest()==metadata['sha256'], 'READBACK_HASH')
            need(json.loads(read_file(fd,meta_name))==metadata, 'READBACK_METADATA')
            return dict(identity=measured, sha256=metadata['sha256'], bytes=len(raw),
                storage_key=ROOT+'/runs/'+ONCE+'/'+body_name, mode='0600', durable=True)
        finally:
            os.close(fd)
    finally:
        os.close(locks);os.close(runs)

if __name__ == '__main__':
    try:
        result=operation(json.loads(sys.stdin.read()))
        print(json.dumps(dict(ok=True,result=result)))
    except Exception:
        print(json.dumps(dict(ok=False,code='ARCHIVE_STOP_NO_RETRY')))
        sys.exit(1)
