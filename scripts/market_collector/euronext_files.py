"""Read the documented Euronext cash-equity and ETF/fund reports by publication time."""
import csv
from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
import re
from zipfile import ZipFile

from .mifir_files import MAX_EXPANDED, MAX_WIRE, save_evidence

BASE='https://marketdata.euronext.com/data-reporting-service/trades-file/download/'
LOCATIONS=('AMS','BRU','DUB','LIS','MIL','OSL','PAR')
SEGMENTS=('EQUITIES','ETFS_FUNDS')
STREAMS=tuple(f'{location}-{segment}' for location in LOCATIONS for segment in SEGMENTS)
FORMAT='%Y-%m-%dT%H_%M'


def extract(wire, registered, start, end):
    selected={}
    with ZipFile(io.BytesIO(wire)) as archive:
        members=archive.infolist()
        if len(members)!=1 or not members[0].filename.lower().endswith('.csv') or members[0].file_size>MAX_EXPANDED:
            raise ValueError('publication_format')
        with archive.open(members[0]) as raw, io.TextIOWrapper(raw,encoding='utf-8-sig',newline='') as stream:
            notice=stream.readline(16384)
            if 'Euronext' not in notice:
                raise ValueError('publication_notice')
            csv_rows=csv.DictReader(stream)
            headers=csv_rows.fieldnames or []
            if not {'MifidInstrumentID','PublicationDateTime','Venue','TradeUniqueIdentifier'}.issubset(headers) or len(set(headers))!=len(headers):
                raise ValueError('publication_columns')
            for row in csv_rows:
                isin=row['MifidInstrumentID']
                if isin not in registered:
                    continue
                stamp=row['PublicationDateTime']
                if not stamp.endswith('Z') or None in row or None in row.values():
                    raise ValueError('publication_record')
                dt=datetime.fromisoformat(stamp[:-1]+'+00:00')
                if start<=dt<end:
                    output=selected.setdefault(isin,bytearray())
                    output.extend(json.dumps(row,ensure_ascii=False,separators=(',',':')).encode()+b'\n')
    return selected


def collect(feed, root, registered, previous, get, now=None):
    now=now or datetime.now(timezone.utc)
    end=(now-timedelta(minutes=16)).replace(second=0,microsecond=0)
    start=datetime.strptime(previous.removeprefix(feed+'-').removesuffix('.zip'),FORMAT).replace(tzinfo=timezone.utc) if previous else end-timedelta(minutes=10)
    if start>=end:
        return dict(files=[],status='ok')
    location,segment=feed.split('-',1)
    if location not in LOCATIONS or segment not in SEGMENTS:
        raise ValueError('publication_stream')
    window='LAST_15_MINUTES' if end-start<=timedelta(minutes=12) else 'LAST_HOUR'
    if end-start>timedelta(minutes=55):
        window='SINCE_PREVIOUS_TRADING_DAY'
    gap=None
    if end-start>timedelta(days=2):
        gap=previous
        start=end-timedelta(minutes=55)
        window='LAST_HOUR'
    name=f'{feed}-{end.strftime(FORMAT)}.zip'
    try:
        wire=get(BASE+segment+'/'+window+'/'+location,MAX_WIRE)
        selected=extract(wire,registered,start,end)
        evidence={isin:save_evidence(root,rows) for isin,rows in selected.items()}
        return dict(files=[dict(name=name,sha=hashlib.sha256(wire).hexdigest(),bytes=len(wire),assets=evidence,gap_from=gap)],status='ok')
    except Exception as exc:
        # The official download form documents 404 as no file for this selection.
        if getattr(exc,'code',None)==404:
            return dict(files=[dict(name=name,sha=None,bytes=0,assets={},gap_from=gap)],status='empty')
        return dict(files=[],status=str(exc) if type(exc) is ValueError and re.fullmatch('[a-z_]+',str(exc)) else type(exc).__name__)


def settlement(feed, root, registered, get, now=None):
    """Independent full-day comparison, never moves an incremental cursor."""
    from zoneinfo import ZoneInfo
    now = now or datetime.now(timezone.utc)
    end = (now - timedelta(minutes=16)).replace(second=0, microsecond=0)
    local = now.astimezone(ZoneInfo('Europe/Berlin'))
    start = local.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    if feed not in STREAMS or end <= start:
        return dict(status='invalid_stream')
    location, segment = feed.split('-', 1)
    try:
        wire = get(BASE + segment + '/SINCE_PREVIOUS_TRADING_DAY/' + location, MAX_WIRE)
        selected = extract(wire, registered, start, end)
        evidence = {isin: save_evidence(root, rows) for isin, rows in selected.items()
                    if len(rows) <= 262144}
        return dict(status='ok', through=int(end.timestamp()), sha=hashlib.sha256(wire).hexdigest(),
                    assets={i: e for i, e in evidence.items() if e['bytes'] <= 65536})
    except Exception as exc:
        return dict(status=type(exc).__name__)
