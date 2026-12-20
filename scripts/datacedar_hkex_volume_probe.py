"""Read-only qualification probe for free DataCedar HKEX daily share volume."""

from decimal import Decimal, InvalidOperation
import json
import os
import re
import sys
import time
from datetime import datetime, timezone, timedelta
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener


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
        if row.get("sid", sid) != sid or row.get("adjustment") != "raw" or str(row.get("timeframe")).lower() not in ("1d", "1day"):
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


def quote_bar(payload, sid, mode, now, volumes=None, session=None):
    """Only the newest usable raw close. Never sum minutes or infer a closing auction."""
    meta = payload.get("meta") or {}
    if (meta.get("sid"), meta.get("exchange"), meta.get("currency")) != (sid, "hkex", "HKD"):
        raise ValueError("Invalid listing")
    rows = payload.get("data")
    if not isinstance(rows, list) or len(rows) > (500 if session else 15 if mode == "minute" else 5):
        raise ValueError("Unexpected response size")
    minute = mode == "minute"
    frames = ("1m", "1min") if minute else ("1d", "1day")
    points = {}
    local = now.astimezone(HK_TIME)
    for row in rows:
        if (row.get("sid", sid) != sid or row.get("adjustment") != "raw"
                or str(row.get("timeframe")).lower() not in frames):
            raise ValueError("Invalid series")
        stamp = str(row.get("ts_ms"))
        if not re.fullmatch(r"[0-9]{13}", stamp):
            raise ValueError("Invalid timestamp")
        at = datetime.fromtimestamp(int(stamp) / 1000, HK_TIME)
        day = at.date().isoformat()
        if day != row.get("exchange_date") or at > local or at.weekday() > 4:
            raise ValueError("Invalid session")
        if minute:
            if at.date() != (session or local.date()) or at.second or at.microsecond:
                continue
            if at + timedelta(minutes=1) > local:
                continue
        elif at.date() == local.date() and (local.hour, local.minute) < (16, 15):
            continue
        if (local.date() - at.date()).days > 7:
            continue
        close = str(row.get("close"))
        if not re.fullmatch(r"[0-9]{1,9}(?:\.[0-9]{1,10})?", close) or Decimal(close) <= 0:
            raise ValueError("Invalid close")
        volume = row.get("volume")
        if volume is not None and not re.fullmatch(r"[0-9]{1,16}", str(volume)):
            raise ValueError("Invalid volume")
        point = {"session": day, "price": close, "pieces": None if volume is None else int(volume),
                 "market_at": int(stamp) // 1000 if minute else None}
        slot = point["market_at"] if minute else day
        if slot in points:
            raise ValueError("Duplicate observation")
        points[slot] = point
    if minute and volumes is not None:
        for ts, bar in points.items():
            at = datetime.fromtimestamp(ts, HK_TIME)
            clock = at.hour * 60 + at.minute
            if (570 <= clock < 720 or 780 <= clock < 960) and bar["pieces"] is not None:
                volumes[str(clock)] = bar["pieces"]
    if not points:
        return None
    ordered = sorted(points)
    latest = points[ordered[-1]]
    if len(ordered) > 1:
        previous = points[ordered[-2]]
        latest["previous"] = {k: previous[k] for k in ("price", "session", "market_at")}
    return latest


def latest_quote(sid, key, mode, volumes=None, session=None):
    query = {"timeframe": "1m" if mode == "minute" else "1d", "adjustment": "raw",
             "limit": 15 if mode == "minute" else 5}
    if session:
        today = datetime.now(HK_TIME).date()
        if mode != "minute" or not 0 <= (today - session).days <= 7:
            raise ValueError("Invalid profile day")
        query.update(start=session.isoformat(), end=(session + timedelta(days=1)).isoformat(), limit=500)
    params = urlencode(query)
    url = f"https://api.datacedar.com/v3/stocks/{quote(sid, safe='')}/bars?{params}"
    req = Request(url, headers={"Accept": "application/json", "X-API-Key": key})
    with build_opener(NoRedirect()).open(req, timeout=5) as res:
        maximum = 1048576 if session else 131072
        data = res.read(maximum + 1)
        if len(data) > maximum:
            raise ValueError("Oversized response")
        payload = json.loads(data)
        if session and (payload.get("pagination") or {}).get("has_more"):
            raise ValueError("Incomplete profile page")
        return quote_bar(payload, sid, mode, datetime.now(HK_TIME), volumes, session)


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
        return normalize(payload, sid)


def main():
    args = sys.argv[1:]
    if args[:1] == ["--latest"]:
        key = os.environ.get("DATACEDAR_API_KEY")
        if (not key or len(args) not in (3, 4) or args[1] not in ("minute", "daily", "profile")
                or (args[1] == "profile") != (len(args) == 4)
                or not re.fullmatch(r"hkex:[1-9][0-9]{0,3}", args[2])):
            return 2
        try:
            session = datetime.strptime(args[3], "%Y-%m-%d").date() if len(args) == 4 else None
            volumes = {}
            point = latest_quote(args[2], key, "minute" if session else args[1], volumes, session)
            print(json.dumps({"symbol": args[2], "kind": args[1], "point": point, "http": 200,
                              "volumes": volumes, "session": session.isoformat() if session else None}))
            return 0
        except HTTPError as exc:
            print(json.dumps({"http": exc.code, "retry_after": exc.headers.get("Retry-After")}))
        except (ValueError, KeyError, TypeError, OSError, InvalidOperation):
            pass
        return 1
    check_auth = args[:1] == ["--check-auth"]
    symbols = args[1:] if check_auth else args
    if not symbols or not all(re.fullmatch(r"hkex:[1-9][0-9]{0,3}", sid) for sid in symbols):
        print("Supply an HKD listing code for each requested HKEX symbol.", file=sys.stderr)
        return 2
    key = os.environ.get("DATACEDAR_API_KEY")
    if not key and not check_auth:
        print("No DataCedar API key configured. Use --check-auth for the unauthenticated control.", file=sys.stderr)
        return 2
    try:
        if check_auth:
            request_daily(symbols[0], None)
            print("Unexpected unauthenticated data response; inspect before use.", file=sys.stderr)
            return 1
        rows = {}
        for sid in dict.fromkeys(symbols):
            if rows:
                time.sleep(1.2)
            rows[sid] = request_daily(sid, key)
    except HTTPError as exc:
        if check_auth and exc.code == 401:
            print("PASS: documented endpoint requires authentication (HTTP 401).")
            return 0
        print(json.dumps({"http": exc.code, "retry_after": exc.headers.get("Retry-After")}))
        return 1
    except (ValueError, KeyError, TypeError, URLError, TimeoutError) as exc:
        print(f"Probe failed: {exc}", file=sys.stderr)
        return 1
    print(json.dumps({"mic": "XHKG", "unit": "pieces", "rows": rows}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
