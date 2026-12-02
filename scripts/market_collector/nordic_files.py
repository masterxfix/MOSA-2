"""Minute publications for Nordic and Baltic shares and exchange-traded funds."""
import csv
import hashlib
import io
import json
import re
from .mifir_files import MAX_WIRE, save_evidence

BASE='https://tradereports.nasdaq.com/api/regulatory/'
ASSETS={'NordicEquity':'EQUITY','BalticEquity':'BALTIC_EQUITY','NordicETP':'ETP'}
ON_DEMAND = ('NordicETP-pretrade',)
STREAMS = tuple(feed for group in ASSETS for kind in ('pretrade','posttrade')
                if (feed := f'{group}-{kind}') not in ON_DEMAND)


def extract(wire,registered):
    with io.TextIOWrapper(io.BytesIO(wire), encoding='utf-8-sig', newline='') as text:
        return extract_csv(text, registered)


def extract_csv(text, registered):
    if text.readline().strip() not in ('"sep=;"','sep=;'):
        raise ValueError('publication_format')
    rows=csv.DictReader(text,delimiter=';')
    if 'Instrument identification code' not in (rows.fieldnames or ()):
        raise ValueError('publication_columns')
    selected={}
    for row in rows:
        isin=row['Instrument identification code']
        if isin in registered:
            if None in row or None in row.values():raise ValueError('publication_record')
            selected.setdefault(isin,bytearray()).extend(json.dumps(row,ensure_ascii=False,separators=(',',':')).encode()+b'\n')
    return selected


def listing(feed, get):
    group, kind = feed.split('-')
    params = 'type=' + ('PRE_TRADE' if kind == 'pretrade' else 'POST_TRADE') + '&assetClass=' + ASSETS[group]
    index = json.loads(get(BASE + 'trade-reports?' + params, 2*1024**2))
    pattern = re.compile(re.escape(feed) + r'-\d{4}-\d{2}-\d{2}T\d{4}')
    names = sorted({n for n in index['reports'] if isinstance(n, str) and pattern.fullmatch(n)})
    return BASE+'trade-report/download?'+params+'&fileName=', names


def collect(feed, root, registered, previous, get):
    completed=[]
    try:
        prefix, names = listing(feed, get)
        gap=previous if previous and names and previous<names[0] else None
        due=[n for n in names if n>previous][:3] if previous else names[-1:]
        for name in due:
            wire=get(prefix+name,MAX_WIRE)
            selected=extract(wire,registered)
            evidence={isin:save_evidence(root,rows) for isin,rows in selected.items()}
            completed.append(dict(name=name,sha=hashlib.sha256(wire).hexdigest(),bytes=len(wire),
                assets=evidence,mime='text/csv',gap_from=gap if not completed else None))
        return dict(files=completed,status='ok')
    except Exception as exc:
        return dict(files=completed,status=str(exc) if type(exc) is ValueError and re.fullmatch('[a-z0-9_]+',str(exc)) else type(exc).__name__)
