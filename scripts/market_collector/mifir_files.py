"""Private batch adapter for the Deutsche Börse published delayed file service."""
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import tempfile

BASE = "https://mfs.deutsche-boerse.com/api/"
FEEDS = tuple(f"{venue}-{kind}" for venue in ("DGAT", "DFRA", "DETR") for kind in ("posttrade", "pretrade"))
# The large full-market Xetra order book is explicitly requested per slot.
ON_DEMAND = ('DETR-pretrade',)
SCHEDULED = tuple(feed for feed in FEEDS if feed not in ON_DEMAND)
ISIN = re.compile(rb'"instrumentIdentificationCode"\s*:\s*"([A-Z0-9]{12})"')
MAX_WIRE = 32 * 1024**2
MAX_EXPANDED = 256 * 1024**2


def filenames(feed, listing, previous):
    pattern = re.compile(re.escape(feed)+r'-\d{4}-\d{2}-\d{2}T\d{2}_\d{2}\.json\.gz')
    names = sorted({n for n in listing['CurrentFiles'] if isinstance(n,str) and pattern.fullmatch(n)})
    if previous is None:
        return names[-1:]
    return [n for n in names if n>previous][:3]


def matching_rows(data, registered):
    selected, expanded = {}, 0
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as stream:
        while True:
            line = stream.readline(1024*1024+1)
            if not line:
                break
            expanded += len(line)
            if expanded>MAX_EXPANDED or len(line)>1024*1024:
                raise ValueError('expanded_size')
            if not line.strip():
                continue
            identity = ISIN.search(line)
            if not identity:
                record=json.loads(line)
                if isinstance(record,dict) and 'instrumentIdentificationCode' not in record:
                    raise ValueError('unknown_identity_format')
                continue
            isin=identity[1].decode('ascii')
            if isin in registered:
                record=json.loads(line)
                if record.get('instrumentIdentificationCode')!=isin:
                    raise ValueError('identity_mismatch')
                selected.setdefault(isin,bytearray()).extend(line.rstrip(b'\r\n')+b'\n')
    return selected


def save_evidence(root, rows):
    blob=gzip.compress(bytes(rows),compresslevel=5,mtime=0)
    digest=hashlib.sha256(blob).hexdigest()
    directory=root/digest[:2]
    directory.mkdir(mode=0o700,parents=True,exist_ok=True)
    dest=directory/(digest+'.ndjson.gz')
    if not dest.exists():
        with tempfile.NamedTemporaryFile(dir=directory,delete=False) as handle:
            stage=Path(handle.name)
            try:
                handle.write(blob)
                handle.flush()
                os.fsync(handle.fileno())
                os.link(stage,dest)
            finally:
                stage.unlink()
    if dest.is_symlink() or hashlib.sha256(dest.read_bytes()).hexdigest()!=digest:
        raise ValueError('evidence_readback')
    return dict(sha=digest,bytes=len(blob),records=rows.count(b'\n'))


def collect(feed, root, registered, previous, get):
    completed=[]
    try:
        index=json.loads(get(BASE+feed,2*1024**2))
        due=filenames(feed,index,previous)
        published=sorted(n for n in index['CurrentFiles'] if isinstance(n,str) and re.fullmatch(re.escape(feed)+r'-\d{4}-\d{2}-\d{2}T\d{2}_\d{2}\.json\.gz',n))
        gap=previous if previous and published and previous<published[0] else None
        for filename in due:
            wire=get(BASE+'download/'+filename,MAX_WIRE)
            selected=matching_rows(wire,registered)
            evidence={isin:save_evidence(root,rows) for isin,rows in selected.items()}
            completed.append(dict(name=filename,sha=hashlib.sha256(wire).hexdigest(),bytes=len(wire),assets=evidence,gap_from=gap if not completed else None))
        return dict(files=completed,status='ok')
    except Exception as exc:
        # Never log transient signed URLs or response contents.
        return dict(files=completed,status=str(exc) if type(exc) is ValueError and re.fullmatch('[a-z_]+',str(exc)) else type(exc).__name__)
