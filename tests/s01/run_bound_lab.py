"""Loopback CI. Supply only the ephemeral public key to the PHP server."""
import os
import socket
import subprocess
import sys
import time
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

key = Ed25519PrivateKey.generate()
server_env = dict(os.environ, S01_CI='1', S01_FIXTURE_DEVICE=key.public_key().public_bytes_raw().hex())
client_env = dict(os.environ, S01_FIXTURE_SEED=key.private_bytes_raw().hex())
with subprocess.Popen(['php','-S','localhost:8176'],env=server_env) as server:
    try:
        for _ in range(50):
            if server.poll() is not None:
                raise RuntimeError('Test server exited')
            try:
                with socket.create_connection(('localhost',8176),timeout=.1):
                    break
            except OSError:
                time.sleep(.05)
        else:
            raise RuntimeError('Test server unavailable')
        subprocess.run([sys.executable,'-B','tests/s01/access.py'],env=client_env,check=True)
    finally:
        server.terminate()
