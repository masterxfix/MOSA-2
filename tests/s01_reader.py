"""Synthetic states only. No card or Windows hardware required."""
from scripts.s01 import m2_reader as m
from http.client import HTTPConnection
from threading import Thread
from unittest.mock import patch
import json

assert m.classify(0x12, b"") == "no_card"
assert m.classify(0x22, b"?") == "other_card"
for flags in (0x06, 0x08, 0x220, 0x30, 0):
    assert m.classify(flags, b"") == "unavailable"
for atr, state in m.CARDS.items():
    assert m.classify(0x22, atr) == state
with m.LocalServer((m.HOST, 0), m.Handler) as server, patch.object(m, "PORT", server.server_port), patch.object(m, "state", return_value="no_card") as read:
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        for origin,method,code in [(m.ORIGIN,"OPTIONS",204),("https://example.org","GET",403),(m.ORIGIN,"POST",501),(m.ORIGIN,"GET",200)]:
            conn = HTTPConnection(m.HOST, m.PORT, timeout=3)
            conn.request(method, "/m2-card", headers={"Origin":origin})
            r = conn.getresponse()
            assert r.status == code
            if code == 200:
                assert r.getheader("Access-Control-Allow-Origin") == m.ORIGIN
                assert json.load(r) == {"version":1,"state":"no_card"}
            conn.close()
        read.assert_called_once()
    finally:
        server.shutdown()
print("S01 PC/SC mapping and local HTTP OK")
