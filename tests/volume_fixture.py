"""Run the isolated, reproducible Chrome comparison with PHP and PDO SQLite."""
from pathlib import Path
import os
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix="m2-load-") as work:
    folder = Path(work)
    env = dict(os.environ, M2_VOLUME_FIXTURE=work)
    for name, path in [('old.php','api/market_day_volume.php'),('old.js','assets/js/isin_bundle.js')]:
        code = subprocess.check_output(['git','show','deb5964:'+path],cwd=root)
        (folder/name).write_bytes(code.replace(b'namespace Mosa2',b'namespace Legacy'))
    php = ['php']
    if os.name == 'nt':
        php.extend(['-d','extension_dir=C:/php/ext','-d','extension=pdo_sqlite'])
    router = 'tests/volume_fixture.php'
    subprocess.run(php + [router],cwd=root,env=env,check=True)
    print(work, flush=True)
    with (folder/'server.log').open('w') as log:
        proc = subprocess.Popen(php + ['-S','127.0.0.1:18763',router],cwd=root,env=env,stderr=log)
        try:
            print("http://127.0.0.1:18763/{old,new}/{23,50,100,250}/{profiles,raw,next,switch,prepared,prepared-next,prepared-switch}/marktdaten.html",flush=True)
            while proc.poll() is None and not (folder/'stop').exists():
                try:
                    proc.wait(1)
                except subprocess.TimeoutExpired:
                    pass
        finally:
            proc.terminate()
            proc.wait()
