"""Central collector entry for delayed publication files."""
import concurrent.futures
import json
import os
from pathlib import Path
import re
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from scripts.market_collector.mifir_files import FEEDS, collect
from scripts.market_collector.http_transport import mifir_get

if __name__=='__main__':
    os.umask(0o077)
    config=json.load(sys.stdin)
    root=Path(config['directory'])
    if not root.is_absolute() or root!=root.resolve() or not root.parent.is_dir():
        raise ValueError('private_directory')
    registered=set(config['isins'])
    if not registered or not all(re.fullmatch('[A-Z]{2}[A-Z0-9]{9}[0-9]',i) for i in registered):
        raise ValueError('registered_identities')
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        pending={feed:pool.submit(collect,feed,root,registered,config['cursors'].get(feed),mifir_get) for feed in FEEDS}
        print(json.dumps({feed:job.result() for feed,job in pending.items()}))
