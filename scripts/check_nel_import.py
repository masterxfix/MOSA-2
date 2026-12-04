"""Bounded NEL archive sample for schema 8 acceptance."""
import gzip
import hashlib
import json
import time
from pathlib import Path

import market_release_check as release
from nel_sample_rows import batches

ISIN = "NO0010081235"
SOURCES = ("euronext_delayed", "nasdaq_nordic_delayed", "deutsche_boerse_delayed", "openfigi")
FILES = release.DB + """
$q=$db->prepare("SELECT f.asset_id,f.source_id,f.id AS fetch_id,d.storage_key,LOWER(HEX(d.sha256)) AS sha,f.parser_key
 FROM m2_asset_identifiers i JOIN m2_provider_fetches f ON f.asset_id=i.asset_id JOIN m2_sources s ON s.id=f.source_id
 JOIN m2_files d ON d.id=f.file_id AND d.entity_id=i.asset_id
 WHERE i.normalized_value=? AND i.identifier_type='isin' AND i.valid_to IS NULL AND s.source_key=? AND d.storage_backend='dogado_private_market_ndjson_gzip_v1'
 ORDER BY f.observed_at DESC,f.id DESC LIMIT 100");
$q->execute([$mosa_input['isin'],'provider:'.$mosa_input['provider']]);echo json_encode($q->fetchAll());
"""


def samples(transport, binary, sftp):
    found = {}
    for provider in SOURCES:
        files = release.php(transport, binary, FILES, isin=ISIN, provider=provider)
        for file in files:
            sha = file["sha"]
            key = sha[:2] + "/" + sha + ".ndjson.gz"
            if file["storage_key"] != key:
                raise ValueError("archive key")
            with sftp.open(release.releases.PERIODIC + "/state/market-evidence/" + key, "rb") as stream:
                raw = stream.read(2097153)
            if hashlib.sha256(raw).hexdigest() != sha:
                raise ValueError("archive hash")
            rows = [json.loads(line, parse_float=str) for line in gzip.decompress(raw).splitlines()]
            if not rows:
                continue
            row = rows[0]
            if provider == "deutsche_boerse_delayed" and "side" not in row:
                continue
            if provider == "nasdaq_nordic_delayed" and "Side" not in row:
                continue
            if provider == "deutsche_boerse_delayed" and not any(
                level["price"] and float(level["price"]) > 0 for record in rows
                for levels in record.get("side", {}).values() for level in levels
            ):
                continue
            print(provider, len(rows), flush=True)
            found[provider] = (file, rows)
            break
        if provider not in found:
            print("No matching file", provider, len(files), flush=True)
    return found


def main():
    with release.ssh.ssh_client(release.testsite.configuration(), {}, release.paramiko) as transport:
        binary, _ = release.remote.capability(transport)
        baseline = release.php(transport, binary, release.PROGRESS)
        with release.paramiko.SFTPClient.from_transport(transport) as sftp:
            found = samples(transport, binary, sftp)
        if len(found) != len(SOURCES):
            raise RuntimeError("incomplete sample")
        data = batches(found)
        write = Path("scripts/nel_sample_write.php").read_text().split("<?php", 1)[1]
        read = release.DB + Path("scripts/nel_sample_read.php").read_text().split("<?php", 1)[1]
        asset = data["trades"][0]["asset_id"]
        before = release.php(transport, binary, read, asset=asset)
        for attempt in range(2):
            result = release.php(transport, binary, write, batches=data)
            print("RESULT import", attempt+1, result, flush=True)
            if attempt and result["new"]:
                raise RuntimeError("replay changed database")
        after = release.php(transport, binary, read, asset=asset)
        print("RESULT readback", json.dumps(after), flush=True)
        for key in data:
            if after[key] != len(data[key]) or before[key] > after[key]:
                raise RuntimeError("sample count " + key)
        if not after["same_time"] or not after["oslo"] or after["fx"] != before["fx"]:
            raise RuntimeError("sample integrity")
        for _ in range(110):
            current = release.php(transport, binary, release.PROGRESS)
            if baseline and all(int(current.get(k,0)) > int(v) for k,v in baseline.items()):
                print("RESULT automatic",len(baseline),flush=True)
                return
            time.sleep(10)
        raise RuntimeError("automatic observations pending")


if __name__ == "__main__":
    main()
