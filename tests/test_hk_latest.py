import sys
from pathlib import Path
from datetime import datetime
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
from datacedar_hkex_volume_probe import quote_bar, HK_TIME

sid="hkex:9880"
meta=dict(sid=sid,currency="HKD",exchange="hkex")
at=datetime(2026,12,18,9,31,tzinfo=HK_TIME)
row=dict(exchange_date="2026-12-18",timeframe="1m",adjustment="raw",
         ts_ms=str(int(at.timestamp()*1000)),close="78.7",volume="404700")
clock=at.replace(hour=10)
def read(rows, m=meta, kind="minute", now=clock):
    return quote_bar(dict(meta=m,data=rows),sid,kind,now)
old=dict(row,ts_ms=str(int(row['ts_ms'])-60000),close="76.5")
assert read([row,old])['price']==read([old,row])['price']=="78.7"
assert read([row])['pieces']==404700
assert read([row],now=at) is None
assert read([row],now=clock.replace(day=21)) is None
assert read([]) is None
assert read([dict(row,volume=None)])['pieces'] is None
assert read([dict(row,volume="0")])['pieces']==0
d=dict(row,timeframe='1d',close="79")
assert read([d],kind="daily") is None
assert read([d],kind="daily",now=clock.replace(hour=17))['market_at'] is None
for rows,m in [([row,row],meta),([row],dict(meta,currency="EUR")),([row],dict(meta,sid="hkex:1211")),
               *[([dict(row,**change)],meta) for change in (dict(close="NaN"),dict(adjustment="all"),
                   dict(volume="-2"),dict(exchange_date="2026-12-19"),dict(timeframe="1d"),dict(close="0"))]]:
    try: read(rows,m)
    except ValueError: continue
    raise AssertionError("Invalid reference accepted")
print("RESULT HK bar checks OK")

assert read([row,old])['previous']['price']=='76.5'
prior=dict(d,exchange_date="2026-12-17",close="75",ts_ms=str(int(d['ts_ms'])-86400000))
assert read([d,prior],kind="daily",now=clock.replace(hour=17))['previous']['price']=="75"

v={}
assert quote_bar(dict(meta=meta,data=[old,row]),sid,"minute",clock,v)['price']=="78.7"
assert v=={"570":404700,"571":404700}
v={}
quote_bar(dict(meta=meta,data=[old,row]),sid,"minute",at,v)
assert v=={"570":404700}
print("RESULT HK volume clock OK")
