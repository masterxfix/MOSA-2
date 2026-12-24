"""M2 S01, Windows, Python 3. Nur PC/SC-Status. Beenden mit Strg+C."""
import ctypes as c
import json
import os
import socket
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ORIGIN = "https://mosa2-test.scharwerk.de"
HOST = "127.0.0.1"
PORT = 18766
READER = "REINER SCT cyberJack RFID komfort 1"
# Live hardware metadata used for display only. Never identifies the holder.
CARDS = {
    bytes.fromhex("3B 85 80 01 80 73 C8 21 10 0E"): "fido2_nfc",
    bytes.fromhex("3B D5 18 FF 81 91 FE 1F C3 80 73 C8 21 10 0A"): "fido2_contact",
}


class ReaderState(c.Structure):
    _fields_ = [("reader", c.c_wchar_p), ("user", c.c_void_p),
                ("current", c.c_uint32), ("event", c.c_uint32),
                ("size", c.c_uint32), ("atr", c.c_ubyte * 36)]


def classify(flags, atr):
    # Unknown, unavailable, ignored, mute or unpowered.
    if flags & (0x01 | 0x04 | 0x08 | 0x200 | 0x400):
        return "unavailable"
    if flags & 0x30 == 0x10:
        return "no_card"
    if flags & 0x30 == 0x20:
        return CARDS.get(atr, "other_card")
    return "unavailable"


def state():
    pcsc = c.WinDLL("winscard.dll", winmode=0x800)
    context = c.c_size_t()
    if pcsc.SCardEstablishContext(0, None, None, c.byref(context)):
        return "unavailable"
    try:
        info = ReaderState(reader=READER)
        if pcsc.SCardGetStatusChangeW(context, 250, c.byref(info), 1):
            return "unavailable"
        return classify(info.event, bytes(info.atr[:info.size]))
    finally:
        pcsc.SCardReleaseContext(context)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(3)

    def respond(self, preflight):
        if (self.path != "/m2-card" or self.headers.get("Origin") != ORIGIN
                or self.headers.get("Host") != f"{HOST}:{PORT}"):
            self.send_error(403)
            return
        body = b""
        if not preflight:
            try:
                status = state()
            except OSError:
                status = "unavailable"
            body = json.dumps({"version": 1, "state": status}).encode()
        self.send_response(204 if preflight else 200)
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "GET")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body:
            self.wfile.write(body)

    def do_GET(self):
        self.respond(False)

    def do_OPTIONS(self):
        self.respond(True)


class LocalServer(ThreadingHTTPServer):
    allow_reuse_address = False

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


if __name__ == "__main__":
    if os.name != "nt":
        raise SystemExit("Windows erforderlich.")
    with LocalServer((HOST, PORT), Handler) as server:
        print("M2 Kartenanzeige aktiv. Fenster offen lassen. Ende mit Strg+C.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
