"""M02.6. A disposable recovery drill. Only the container receives database writes."""
from contextlib import ExitStack, contextmanager
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import secrets
import subprocess
import tempfile
import time

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from plan import HERE, contract, dep, inspect, php, remote, ssh, validate

MAX_BYTES = 256 * 1024 * 1024
DB = 'mosa2_restore_isolated_a'
IMAGE = 'mysql:8.0.46'


def require(ok):
    if not ok:
        raise RuntimeError('check failed')


def call(args, data=None, timeout=90):
    # No hosting credentials inherited by Docker, MySQL or local PHP.
    return subprocess.run(args, input=data, capture_output=True, timeout=timeout,
                          env={k: os.environ[k] for k in ('PATH', 'HOME')})


def docker(*args, timeout=90):
    p = call(['docker', *args], timeout=timeout)
    require(p.returncode == 0)
    return p.stdout.decode().strip()


@contextmanager
def isolated(directory):
    host = 'm026-' + secrets.token_hex(8)
    mount = directory / 'socket'
    mount.mkdir()
    # Only the runner and the container can traverse the enclosing 0700 directory.
    mount.chmod(0o700)
    owner = f'{os.getuid()}:{os.getgid()}'
    cid = docker('run', '--detach', '--network=none', '--hostname', host,
                 '--user', owner, '--tmpfs',
                 f'/var/lib/mysql:rw,nosuid,nodev,size=2g,uid={os.getuid()},gid={os.getgid()},mode=0700',
                 '--mount', f'type=bind,src={mount},dst=/isolated',
                 '-e', 'MYSQL_ALLOW_EMPTY_PASSWORD=yes', '-e', 'MYSQL_DATABASE=' + DB,
                 IMAGE, '--socket=/isolated/mysql.sock', '--pid-file=/isolated/mysql.pid',
                 '--skip-networking', '--mysqlx=0',
                 '--event-scheduler=OFF', '--local-infile=OFF', '--secure-file-priv=NULL',
                 '--skip-log-bin', '--innodb-flush-log-at-trx-commit=2')
    require(re.fullmatch('[a-f0-9]{64}', cid))
    try:
        require(docker('inspect', '--format', '{{.HostConfig.NetworkMode}}', cid) == 'none')
        cmd = ['php', *remote.PHP_FLAGS, str(HERE / 'restore.php'), str(mount / 'mysql.sock'), host]
        for _ in range(90):
            if docker('exec', cid, 'cat', '/proc/1/comm') == 'mysqld':
                result = call(cmd + ['check'], timeout=5)
                if result.returncode == 0 and result.stdout == b'READY\n':
                    break
            time.sleep(1)
        else:
            raise TimeoutError('container')
        yield cmd
    finally:
        require(docker('rm', '--force', cid) == cid)
        print('M026_CONTAINER_REMOVED', flush=True)


def snapshot():
    import paramiko
    logging.disable(logging.CRITICAL)
    code = php('source.php') + php('rows.php') + """
    try { m026_capture($mosa_input['plan']); }
    catch (Throwable $e) {
        $n=$e instanceof PDOException?(int)($e->errorInfo[1]??0):0;
        fwrite(STDERR, 'CAPTURE_STOP '.(int)$e->getLine().' '.$n); exit(1);
    }
    """
    with ExitStack() as stack:
        # A connection timeout may occur before the first SSH session.
        # Do not retry authentication, host-key failures or partial exports.
        for attempt in range(3):
            try:
                tr = stack.enter_context(ssh.ssh_client(dep.configuration(), {}, paramiko))
                break
            except TimeoutError:
                if attempt == 2:
                    raise
                time.sleep(5)
        binary, _ = remote.capability(tr)
        r = inspect(tr, binary)
        validate(r)
        require(all(r[k] for k in ('reader_match', 'reader_ledger', 'reader_full_access', 'compression')))
        buf = bytearray()
        deadline = time.monotonic() + 210
        with tr.open_session(timeout=15) as chan:
            chan.settimeout(45)
            chan.exec_command(remote.command(binary, remote.BOOTSTRAP))
            chan.sendall(json.dumps({'source': code, 'plan': contract()}).encode())
            chan.shutdown_write()
            while True:
                chunk = chan.recv(65536)
                if not chunk:
                    break
                buf.extend(chunk)
                require(len(buf) <= MAX_BYTES and time.monotonic() < deadline)
            rc = chan.recv_exit_status()
            if rc or chan.recv_stderr_ready():
                reason = chan.recv_stderr(64) if chan.recv_stderr_ready() else b''
                if re.fullmatch(rb'CAPTURE_STOP [0-9]+ [0-9]+', reason):
                    print('M026_' + reason.decode())
                print('M026_READ_STOP', rc, len(buf))
                raise RuntimeError('snapshot')
        require(buf.startswith(b'\x1f\x8b'))
        validate(inspect(tr, binary))
    return bytes(buf)


def seal(path, key, payload, context):
    iv = os.urandom(12)
    blob = iv + AESGCM(key).encrypt(iv, payload, context)
    digest = hashlib.sha256(blob).digest()
    with path.open('xb') as f:
        f.write(blob)
        f.flush()
        os.fsync(f.fileno())
    require(path.stat().st_mode & 0o777 == 0o600)
    return digest


def readback(path, key, digest, context):
    blob = path.read_bytes()
    require(hashlib.sha256(blob).digest() == digest)
    return AESGCM(key).decrypt(blob[:12], blob[12:], context)


def selftest():
    with tempfile.TemporaryDirectory() as work:
        path = Path(work) / 'synthetic'
        key = AESGCM.generate_key(256)
        digest = seal(path, key, b'test', b'9')
        require(readback(path, key, digest, b'9') == b'test')
        try:
            readback(path, key, digest, b'8')
        except InvalidTag:
            pass
        else:
            raise RuntimeError('context accepted')
        path.write_bytes(path.read_bytes()[:-1])
        try:
            readback(path, key, digest, b'9')
        except RuntimeError:
            pass
        else:
            raise RuntimeError('truncation accepted')


def replay(cmd, payload):
    res = call(cmd + [json.dumps(contract())], payload, timeout=600)
    stats = json.loads(res.stdout)
    if res.returncode:
        fields = ('stage','index','errno','line','explicit_charset','type_column','diff_name','diff_type','diff_charset','diff_collation','ddl_line','ddl_column')
        print('M026_STOP', {k: int(stats[k]) for k in fields if k in stats})
        raise RuntimeError('replay')
    require(set(stats) == {'tables','rows','foreign_keys','migrations','published','observations','current',
                           'utc','explicit_charset'})
    require(all(type(v) is int and v >= 0 for k,v in stats.items() if k != 'utc'))
    require(re.fullmatch(r'\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{6}',stats['utc']))
    require(stats['tables'] == 47 and stats['migrations'] == 9 and stats['published'] > 0)
    return stats


def main():
    os.umask(0o077)
    selftest()
    env = os.environ
    require(env.get('GITHUB_ACTIONS') == 'true' and env.get('GITHUB_REPOSITORY') == 'masterxfix/MOSA-2'
            and env.get('GITHUB_REF') == 'refs/heads/main' and env.get('GITHUB_ACTOR') == 'masterxfix')
    context = ('M02.6/schema9/' + env['GITHUB_SHA'] + '/' + env['GITHUB_RUN_ID']).encode()
    print('M026_TESTS_PASS schema binding, truncation, readback', flush=True)
    with tempfile.TemporaryDirectory(prefix='m026-',dir='/tmp') as tmp:
        path = Path(tmp) / 'snapshot.aes'
        with isolated(Path(tmp)) as cmd:
            print('M026_ISOLATION_PASS empty database, network none, local socket, tmpfs', flush=True)
            start = time.monotonic()
            key = AESGCM.generate_key(256)
            digest = seal(path, key, snapshot(), context)
            print('M026_SOURCE_CLOSED encrypted_bytes', path.stat().st_size,
                  'capture_seconds', round(time.monotonic()-start,2), flush=True)
            start = time.monotonic()
            result = replay(cmd, readback(path, key, digest, context))
            del key
            print('M026_VERIFIED', json.dumps(result,sort_keys=True),
                  'restore_seconds', round(time.monotonic()-start,2), flush=True)
    require(not path.exists())
    print('M026_PASS disposable recovery complete, no retained copy')


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        # Never log exception messages, remote output, command inputs or data.
        tb = exc.__traceback__
        while tb:
            if tb.tb_frame.f_code.co_filename == __file__:
                line = tb.tb_lineno
            tb = tb.tb_next
        print('M026_FAILURE',type(exc).__name__,'line',line)
        raise SystemExit(1) from None
