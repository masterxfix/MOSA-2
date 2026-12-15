"""Central collector entry for delayed publication files."""
import concurrent.futures
from functools import partial
import json
import os
from pathlib import Path
import re
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from scripts.market_collector.mifir_files import SCHEDULED, collect
from scripts.market_collector.http_transport import mifir_get
from scripts.market_collector import euronext_files, nordic_files, london_files

if __name__=='__main__':
    os.umask(0o077)
    config=json.load(sys.stdin)
    root=Path(config['directory'])
    if not root.is_absolute() or root!=root.resolve() or not root.parent.is_dir():
        raise ValueError('private_directory')
    registered=set(config['isins'])
    if not registered or not all(re.fullmatch('[A-Z]{2}[A-Z0-9]{9}[0-9]',i) for i in registered):
        raise ValueError('registered_identities')
    feeds=SCHEDULED
    adapter=collect
    if config.get('provider')=='nasdaq_nordic_delayed':
        feeds=nordic_files.STREAMS
        adapter=nordic_files.collect
    if config.get('provider')=='euronext_delayed':
        # Two oldest report streams per minute cover all 14 public selections in seven ticks.
        attempts=config.get('attempts',{})
        feeds=sorted(euronext_files.STREAMS,key=lambda feed: attempts.get(feed,''))[:2]
        adapter=euronext_files.collect
    get=partial(mifir_get,php_binary=config['php_binary'])
    if config.get('provider')=='london_stock_exchange_delayed':
        feeds=london_files.STREAMS
        try:
            index=london_files.listing(get)
        except Exception as exc:
            print(json.dumps({feed:dict(files=[],status='listing_unavailable') for feed in feeds}))
            sys.exit(0)
        adapter=partial(london_files.collect,index=index)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        pending={feed:pool.submit(adapter,feed,root,registered,config['cursors'].get(feed),get) for feed in feeds}
        close = config.get('settlement')
        if config.get('provider') == 'euronext_delayed' and close in euronext_files.STREAMS:
            pending['settlement'] = pool.submit(euronext_files.settlement,close,root,registered,get)
        print(json.dumps({feed:job.result() for feed,job in pending.items()}))
