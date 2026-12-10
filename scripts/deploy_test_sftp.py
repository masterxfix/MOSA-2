"""Manual MOSA-2 testsite profile; no production target or remote shell."""
import argparse
import hashlib
import json
import os
import posixpath
import re
import stat
import sys
import uuid
from pathlib import Path
import base64

import deploy_sftp as shared

PREFIX = "MOSA_TEST_SFTP_"
EXPECTED = {"HOST": "server10.configcenter.info", "PORT": "22", "USER": "web213",
            "PATH": shared.TEST_ROOT}
NAMES = tuple(PREFIX + key for key in (*EXPECTED, "PASSWORD", "HOST_KEY_SHA256"))
CURRENT_WEB_PACKAGE = {'api/read_model.php','api/current_read.php','api/observations_read.php','api/qualified_scope.php',
    'api/market_core/selection.php','api/market_core/values.php','api/market_core/primitives.php','api/market_core/units.json',
    'api/market_focus_facts.php','api/market_core/native_currency_units.json'}


def configuration(env=None):
    env = os.environ if env is None else env
    for name in NAMES:
        if not env.get(name):
            raise ValueError("Missing testsite configuration: " + name)
    for name, expected in EXPECTED.items():
        if env[PREFIX + name] != expected:
            raise ValueError("Testsite configuration differs from fixed profile: " + PREFIX + name)
    pin = env[PREFIX + "HOST_KEY_SHA256"]
    if not re.fullmatch(r"SHA256:[A-Za-z0-9+/]{43}", pin):
        raise ValueError("Invalid testsite host-key fingerprint format")
    return {key.lower(): env[PREFIX + key] for key in (*EXPECTED, "PASSWORD", "HOST_KEY_SHA256")}


def selected_files(encoded):
    try:
        names = json.loads(encoded)
    except (TypeError, json.JSONDecodeError):
        raise ValueError("files_json must be a JSON array of tracked web filenames") from None
    if (not isinstance(names, list) or not names or len(names) > 100
            or any(not isinstance(n, str) for n in names) or len(set(names)) != len(names)):
        raise ValueError("An explicit nonempty unique web file set is required")
    # Reuse the existing tracked-web package validation; never deploy that entire set implicitly.
    available = dict(shared.web_files())
    if any(name not in available for name in names):
        raise ValueError("Requested filename is outside the validated tracked web file set")
    if (CURRENT_WEB_PACKAGE | {'api/market.php'}) & set(names) and not CURRENT_WEB_PACKAGE <= set(names):
        raise ValueError('Incomplete shared market reader dependency package')
    return [(name, available[name]) for name in names]


def backup_files(sftp, files):
    """Only explicit web files. Never inspect the private credential path."""
    before={};contents={}
    for name,_ in files:
        shared.check_remote(sftp,shared.TEST_ROOT,name,scoped=True)
        path=shared.TEST_ROOT+'/'+name
        if shared.remote_kind(sftp,path) is None:before[name]=None;continue
        with sftp.open(path,'rb') as f:data=f.read(2_000_001)
        if len(data)>2_000_000:raise ValueError('Backup size limit')
        before[name]=hashlib.sha256(data).hexdigest();contents[name]=base64.b64encode(data).decode('ascii')
    return before,contents


def persist_backup(before,contents,password):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    root=Path(os.environ['RUNNER_TEMP']);salt=os.urandom(16);nonce=os.urandom(12);context=b'mosa2-testsite-web-backup-v1'
    key=HKDF(algorithm=hashes.SHA256(),length=32,salt=salt,info=context).derive(password.encode())
    payload=json.dumps(dict(before=before,files=contents)).encode()
    envelope=dict(context=context.decode(),salt=base64.b64encode(salt).decode(),nonce=base64.b64encode(nonce).decode(),
        ciphertext=base64.b64encode(AESGCM(key).encrypt(nonce,payload,context)).decode())
    (root/'mosa2-web-backup.sealed.json').write_text(json.dumps(envelope))
    (root/'mosa2-web-before.json').write_text(json.dumps(before))


def probe(sftp, run_id):
    name = ".mosa2-actions-probe-" + uuid.uuid4().hex + ".txt"
    path = shared.TEST_ROOT + "/" + name
    data = ("MOSA2 ACTIONS SFTP PROBE\nRun: " + run_id + "\n").encode("ascii")
    digest = hashlib.sha256(data).hexdigest()
    if shared.remote_kind(sftp, path) is not None:
        raise ValueError("Unexpected existing probe destination")
    # Exercise the same temporary upload, SHA-256 readback and atomic rename as real deployments.
    shared.upload(sftp, shared.TEST_ROOT, [(name, data)], profile="test")
    print("Upload and atomic rename: PASS")
    with sftp.open(path, "rb") as remote:
        returned = remote.read(len(data) + 1)
    if hashlib.sha256(returned).hexdigest() != digest:
        raise ValueError("Final probe readback mismatch")
    print("Final readback/SHA-256: PASS; digest=" + digest)
    # Delete only this unique probe and only after both readback checks passed.
    sftp.remove(path)
    if shared.remote_kind(sftp, path) is not None:
        raise ValueError("Probe still exists after removal")
    print("Probe removal and absence check: PASS")


def provision_chat(sftp, digest, agent):
    """Create only the M2 chat's private directory and a non-rotating verifier."""
    parent = posixpath.dirname(shared.TEST_ROOT)
    if sftp.normalize(parent) != parent:
        raise ValueError("Unexpected private parent")
    directory = parent + "/mosa2-" + agent + "-chat-private"
    if shared.remote_kind(sftp, directory) is None:
        sftp.mkdir(directory, mode=0o700)
    if not stat.S_ISDIR(sftp.lstat(directory).st_mode) or sftp.normalize(directory) != directory:
        raise ValueError("Invalid chat directory")
    if stat.S_IMODE(sftp.lstat(directory).st_mode) != 0o700:
        raise ValueError("Invalid chat directory permissions")
    path = directory + "/worker.sha256"
    if shared.remote_kind(sftp, path) is None:
        temporary = directory + "/.verifier-" + uuid.uuid4().hex
        try:
            with sftp.open(temporary, "wx") as remote:
                sftp.chmod(temporary, 0o600)
                remote.write(digest + "\n")
            sftp.rename(temporary, path)
        finally:
            if shared.remote_kind(sftp, temporary) is not None:
                sftp.remove(temporary)
    if not stat.S_ISREG(sftp.lstat(path).st_mode) or stat.S_IMODE(sftp.lstat(path).st_mode) != 0o600:
        raise ValueError("Invalid chat verifier permissions")
    with sftp.open(path, "rb") as remote:
        if remote.read(66) != (digest + "\n").encode():
            raise ValueError("chat verifier differs; refusing to replace it")
    print("Private " + agent + " chat verifier: PASS")


def provision_market_writer(sftp, secret):
    if not isinstance(secret, str) or not 1 <= len(secret) <= 512:
        raise ValueError("Missing dedicated test database credential")
    root = posixpath.dirname(shared.TEST_ROOT)
    directory = root + "/mosa2-market-write-private"
    if sftp.normalize(root) != root:
        raise ValueError("Unexpected private market writer parent")
    if shared.remote_kind(sftp, directory) is None:
        sftp.mkdir(directory, mode=0o700)
    info = sftp.lstat(directory)
    if not stat.S_ISDIR(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o700 or sftp.normalize(directory) != directory:
        raise ValueError("Invalid private market writer directory")
    password = base64.b64encode(secret.encode("utf-8")).decode("ascii")
    body = ("<?php\nreturn ['dsn'=>'mysql:host=127.0.0.1;port=3307;dbname=h29077_mosa2_test;charset=utf8mb4',"
            "'user'=>'h29077_mosa2_test','password'=>base64_decode('" + password + "',true)];\n").encode()
    target = directory + "/access.php"
    if shared.remote_kind(sftp, target) is None:
        temporary = directory + "/.access-" + uuid.uuid4().hex
        try:
            with sftp.open(temporary, "wx") as stream:
                sftp.chmod(temporary, 0o600)
                stream.write(body)
            sftp.rename(temporary, target)
        finally:
            if shared.remote_kind(sftp, temporary) is not None:
                sftp.remove(temporary)
    info = sftp.lstat(target)
    if not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o600:
        raise ValueError("Invalid private market writer file")
    with sftp.open(target, "rb") as stream:
        if stream.read(len(body) + 1) != body:
            raise ValueError("Market writer configuration differs; refusing replacement")
    print("Private M2 test-database writer verified")


def execute(config, operation, files=None, nova_digest="", codex_digest="", market_writer=""):
    import paramiko

    class PinnedHostKey(paramiko.MissingHostKeyPolicy):
        def missing_host_key(self, client, hostname, key):
            shared.verify_fingerprint(key.asbytes(), config["host_key_sha256"])
            print("Host-key verification: PASS")

    with paramiko.SSHClient() as client:
        client.set_missing_host_key_policy(PinnedHostKey())
        # The existing verified key is Ed25519. Do not negotiate a different unpinned host key.
        client.connect(config["host"], port=22, username=config["user"],
            password=config["password"], allow_agent=False, look_for_keys=False,
            timeout=20, banner_timeout=20, auth_timeout=20, channel_timeout=30,
            disabled_algorithms={"keys": ["ssh-rsa", "rsa-sha2-256", "rsa-sha2-512",
                "ecdsa-sha2-nistp256", "ecdsa-sha2-nistp384", "ecdsa-sha2-nistp521"]})
        with client.open_sftp() as sftp:
            sftp.get_channel().settimeout(30)
            print("SFTP connection and authentication: PASS")
            if sftp.normalize(config["path"]) != shared.TEST_ROOT:
                raise ValueError("Canonical testsite root differs from fixed profile")
            shared.check_remote(sftp, shared.TEST_ROOT, scoped=True)
            print("Exact test-webroot verification: PASS")
            if operation == "probe":
                probe(sftp, os.environ.get("GITHUB_RUN_ID", "local"))
            elif operation == 'backup':
                before,contents=backup_files(sftp,files);persist_backup(before,contents,config['password'])
                print('Explicit existing web files encrypted for backup before upload: PASS')
            else:
                expected=json.loads((Path(os.environ['RUNNER_TEMP'])/'mosa2-web-before.json').read_text())
                actual,_=backup_files(sftp,files)
                if actual!=expected:raise ValueError('Remote files drifted after backup')
                if nova_digest:
                    provision_chat(sftp, nova_digest, "nova")
                if codex_digest:
                    provision_chat(sftp, codex_digest, "codex")
                if market_writer:
                    provision_market_writer(sftp, market_writer)
                shared.upload(sftp, shared.TEST_ROOT, files, profile="test")
                for name,data in files:
                    shared.check_remote(sftp,shared.TEST_ROOT,name,scoped=True)
                    with sftp.open(shared.TEST_ROOT+'/'+name,'rb') as f:returned=f.read(len(data)+1)
                    digest=hashlib.sha256(data).hexdigest()
                    if hashlib.sha256(returned).hexdigest()!=digest:raise ValueError('Final target hash mismatch')
                    print('SHA256 '+name+' '+digest)
                print("Explicit file-set upload/readback/SHA-256: PASS")
            print("Remote file scope: MOSA-2 testsite" + (" and private chat verifier" if nova_digest or codex_digest else " webroot"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("check-config", "probe", "backup", "deploy"))
    args = parser.parse_args()
    config = configuration()  # Before reading files, loading client, or connecting.
    if args.operation == "check-config":
        print("Testsite secrets and fixed target profile: PASS")
        return
    files = selected_files(os.environ.get("MOSA_TEST_SFTP_FILES", "[]")) if args.operation in ('backup','deploy') else None
    nova_digest = os.environ.get("MOSA_TEST_NOVA_WORKER_SHA256", "")
    if nova_digest and (args.operation != "deploy" or re.fullmatch(r"[0-9a-f]{64}", nova_digest) is None
            or "api/nova-transport/worker.php" not in dict(files or [])):
        raise ValueError("NOVA verifier provisioning requires the NOVA chat testsite deployment")
    codex_digest = os.environ.get("MOSA_TEST_CODEX_WORKER_SHA256", "")
    if codex_digest and (args.operation != "deploy" or re.fullmatch(r"[0-9a-f]{64}", codex_digest) is None
            or "api/codex-transport/worker.php" not in dict(files or [])):
        raise ValueError("Codex verifier provisioning requires the Codex chat testsite deployment")
    writer = os.environ.get("MOSA_TEST_MARKET_WRITER", "")
    if writer and (args.operation != "deploy" or not {"api/market_registry.php", "api/market_registry_model.php"} <= dict(files or []).keys()):
        raise ValueError("Market writer provisioning requires the exact registry deployment")
    if os.environ.get("MOSA_TEST_PROVISION_MARKET_WRITER") == "true" and not writer:
        raise ValueError("Test database writer secret unavailable")
    execute(config, args.operation, files, nova_digest, codex_digest, writer)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Never print remote exception messages or user-controlled configuration values.
        print("Testsite SFTP aborted: " + type(error).__name__, file=sys.stderr)
        sys.exit(1)
