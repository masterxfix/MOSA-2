"""Read-only qualification probe for free DataCedar HKEX daily share volume."""

import json
import os
import re
import sys
from datetime import datetime, timezone, timedelta
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener


SYMBOLS = ("hkex:1211", "hkex:9880")
HK_TIME = timezone(timedelta(hours=8), "HKT")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def normalize(payload, sid):
    meta = payload.get("meta") or {}
    if meta.get("sid") != sid or meta.get("exchange") != "hkex" or meta.get("currency") != "HKD":
        raise ValueError("HKEX response identity or currency")
    if not isinstance(payload.get("data"), list) or not payload["data"]:
        raise ValueError("Missing daily records")
    days = {}
    for row in payload["data"]:
        if row.get("sid") != sid or row.get("adjustment") != "raw" or str(row.get("timeframe")).lower() not in ("1d", "1day"):
            raise ValueError("Unexpected symbol, adjustment or timeframe")
        volume, stamp = row.get("volume"), row.get("ts_ms")
        if not isinstance(volume, str) or not re.fullmatch(r"[0-9]{1,16}", volume):
            raise ValueError("Missing or invalid share volume")
        if not isinstance(stamp, str) or not re.fullmatch(r"[0-9]{13}", stamp):
            raise ValueError("Invalid daily timestamp")
        day = datetime.fromtimestamp(int(stamp) // 1000, HK_TIME).date().isoformat()
        if day in days:
            raise ValueError("Duplicate HKEX session")
        days[day] = int(volume)
    return days


def request_daily(sid, key):
    params = urlencode({"timeframe": "1d", "adjustment": "raw", "limit": 5})
    url = f"https://api.datacedar.com/v3/stocks/{quote(sid, safe='')}/bars?{params}"
    headers = {"Accept": "application/json"}
    if key:
        headers["X-API-Key"] = key
    with build_opener(NoRedirect()).open(Request(url, headers=headers), timeout=12) as res:
        data = res.read(131073)
        if len(data) > 131072:
            raise ValueError("Response exceeds probe size")
        payload = json.loads(data)
        meta = payload.get("meta") or {}
        sample = next(iter(payload.get("data") or []), {})
        print("DIAG", sid, {k:meta.get(k) for k in ("sid","exchange","currency")}, {k:sample.get(k) for k in ("sid","adjustment","timeframe","volume","ts_ms")}, list(sample))
        return normalize(payload, sid)


def main():
    key = os.environ.get("DATACEDAR_API_KEY")
    if not key and sys.argv[1:] != ["--check-auth"]:
        print("No DataCedar API key configured. Use --check-auth for the unauthenticated control.", file=sys.stderr)
        return 2
    try:
        if not key:
            request_daily(SYMBOLS[0], None)
            print("Unexpected unauthenticated data response; inspect before use.", file=sys.stderr)
            return 1
        rows = {sid: request_daily(sid, key) for sid in SYMBOLS}
    except HTTPError as exc:
        if not key and exc.code == 401:
            print("PASS: documented endpoint requires authentication (HTTP 401).")
            return 0
        print(f"DataCedar HTTP {exc.code}", file=sys.stderr)
        return 1
    except (ValueError, KeyError, TypeError, URLError, TimeoutError) as exc:
        print(f"Probe failed: {exc}", file=sys.stderr)
        return 1
    print(json.dumps({"mic": "XHKG", "unit": "pieces", "rows": rows}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
