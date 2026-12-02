"""LSEG delayed London Stock Exchange minute files."""
import csv
import hashlib
import io
import json
import re
from urllib.parse import urlsplit

from .mifir_files import save_evidence

BASE = 'https://dmd.lseg.com/api/web/'
BUCKET = 'lseg-dmd20-prod-euw2-mdaas-files-bucket.s3.eu-west-2.amazonaws.com'
STREAMS = {'XLON-pre': 'LSE Pre-Trade Documents', 'XLON-post': 'LSE Post-Trade Documents'}


def listing(get):
    return json.loads(get(BASE+'files', 8*1024**2))['result']['initialPayloadResponse']['fileDetails']


def files(index, feed):
    pattern = re.compile(re.escape(feed)+r'-\d{4}-\d{2}-\d{2}T\d{2}_\d{2}\.csv')
    return {entry['fileName']:entry['fileKey'] for entry in index[STREAMS[feed]]
            if pattern.fullmatch(entry['fileName']) and entry['fileKey'].endswith('/'+entry['fileName'])
            and re.fullmatch(r'[A-Za-z0-9%_./=-]+', entry['fileKey'])}


def download_url(key,get):
    url=json.loads(get(BASE+'download?fileName='+key,65536))['result']['preSignedUrl']
    parts=urlsplit(url)
    if parts.scheme!='https' or parts.netloc!=BUCKET or parts.fragment:
        raise ValueError('publication_url')
    return url


def extract(stream, registered):
    rows=csv.DictReader(stream, delimiter=';')
    if 'instrumentIdentificationCode' not in (rows.fieldnames or ()):
        raise ValueError('publication_columns')
    selected={}
    for row in rows:
        isin=row['instrumentIdentificationCode']
        if isin in registered:
            if None in row or None in row.values():
                raise ValueError('publication_record')
            selected.setdefault(isin,bytearray()).extend(json.dumps(row,ensure_ascii=False,separators=(',',':')).encode()+b'\n')
    return selected


def collect(feed, root, registered, previous, get, index):
    completed=[]
    try:
        listed=files(index,feed)
        names=sorted(listed)
        due=[n for n in names if n>previous][:3] if previous else names[-1:]
        gap=previous if previous and names and previous<names[0] else None
        for name in due:
            url=download_url(listed[name],get)
            try:
                wire=get(url,8*1024**2)
            except ValueError as error:
                if str(error)!='download_size':
                    raise
                completed.append(dict(name=name,assets={},gap_from='on_demand:'+name))
                continue
            with io.TextIOWrapper(io.BytesIO(wire),encoding='utf-8-sig',newline='') as stream:
                selected=extract(stream,registered)
            evidence={isin:save_evidence(root,rows) for isin,rows in selected.items()}
            completed.append(dict(name=name,sha=hashlib.sha256(wire).hexdigest(),bytes=len(wire),
                                  assets=evidence,mime='text/csv',gap_from=gap if not completed else None))
        status='on_demand' if any('sha' not in item for item in completed) else 'ok'
        return dict(files=completed,status=status)
    except Exception as error:
        return dict(files=completed,status=str(error) if isinstance(error,ValueError) and re.fullmatch('[a-z0-9_]+',str(error)) else type(error).__name__)
