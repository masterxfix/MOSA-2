import unittest
from datetime import datetime
from unittest.mock import patch

from scripts.datacedar_hkex_volume_probe import main, normalize

SYMBOLS = ("hkex:1211", "hkex:9880", "hkex:700")


class HkexProbeTests(unittest.TestCase):
    def test_registered_symbol_is_not_restricted_to_the_first_two_stocks(self):
        with patch.dict("os.environ", {"DATACEDAR_API_KEY": "test"}), \
             patch("sys.argv", ["probe", "hkex:700"]), \
             patch("scripts.datacedar_hkex_volume_probe.request_daily", return_value={"2026-12-07": 0}) as fetch, \
             patch("builtins.print"):
            self.assertEqual(main(), 0)
            fetch.assert_called_once_with("hkex:700", "test")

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
