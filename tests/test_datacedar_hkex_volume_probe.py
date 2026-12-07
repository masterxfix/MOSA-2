import unittest
from datetime import datetime

from scripts.datacedar_hkex_volume_probe import SYMBOLS, normalize


class HkexProbeTests(unittest.TestCase):
    def test_native_share_count_and_hong_kong_date(self):
        for sid in SYMBOLS:
            stamp = int(datetime.fromisoformat("2026-12-07T00:00:00+08:00").timestamp() * 1000)
            row = dict(sid=sid, timeframe="1Day", adjustment="raw", volume="0", ts_ms=str(stamp))
            payload = dict(meta=dict(sid=sid, exchange="hkex", currency="HKD"), data=[row])
            self.assertEqual(normalize(payload, sid), {"2026-12-07": 0})

    def test_rejects_adjusted_missing_foreign_or_duplicate_rows(self):
        sid = SYMBOLS[0]
        base = dict(sid=sid, timeframe="1Day", adjustment="raw", volume="630669", ts_ms="1796572800000")
        meta = dict(sid=sid, exchange="hkex", currency="HKD")
        for data in ([dict(base, adjustment="all")], [dict(base, volume=None)],
                     [dict(base, sid=SYMBOLS[1])], [base, base], []):
            with self.subTest(data=data), self.assertRaises(ValueError):
                normalize(dict(meta=meta, data=data), sid)
