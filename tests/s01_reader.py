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

# Simulate a reader reporting PRESENT + UNPOWERED before the shared connection.
from unittest.mock import Mock
for atr, expected in m.CARDS.items():
    lib = Mock()
    lib.SCardEstablishContext.return_value = 0
    def waiting(context, timeout, info, count):
        info._obj.event = 0x422
        return 0
    lib.SCardGetStatusChangeW.side_effect = waiting
    lib.SCardConnectW.return_value = 0
    def online(handle, reader, length, state, protocol, data, size):
        data[:len(atr)] = atr
        size._obj.value = len(atr)
        return 0
    lib.SCardStatusW.side_effect = online
    with patch.object(m.c, "WinDLL", create=True, return_value=lib):
        assert m.state() == expected
        lib.SCardDisconnect.assert_called_once()
        lib.SCardReleaseContext.assert_called_once()
        lib.SCardStatusW.side_effect = None
        lib.SCardStatusW.return_value = 1
        assert m.state() == "unavailable"
        assert lib.SCardDisconnect.call_count == 2
        lib.SCardConnectW.return_value = 0x8010000C
        assert m.state() == "no_card"
        assert lib.SCardDisconnect.call_count == 2
print("S01 shared status fallback OK")
