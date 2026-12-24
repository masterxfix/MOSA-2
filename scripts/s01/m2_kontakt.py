"""M2 S01: lokale PC/SC-Diagnose, Python 3 unter Windows, ohne Zusatzpakete.
Nur FIDO SELECT, authenticatorGetInfo und ggf. GET RESPONSE. Kein Login.
Keine Ausgabe von Kennungen, kein Netzwerk, keine Speicherung.
"""
import ctypes as c
import os
import time

READER = "REINER SCT cyberJack RFID komfort 1"
CONTACT = bytes.fromhex("3B D5 18 FF 81 91 FE 1F C3 80 73 C8 21 10 0A")
NFC = bytes.fromhex("3B 85 80 01 80 73 C8 21 10 0E")
SELECT = bytes.fromhex("00 A4 04 00 08 A0 00 00 06 47 2F 00 01")
INFO = bytes.fromhex("80 10 00 00 01 04 00")
D = c.c_uint32
P = c.c_size_t
ref = c.byref


class Stop(Exception):
    pass


def check(code, name):
    if code:
        raise Stop(f"{name} PC/SC {code & 0xffffffff:08X}")


def exchange(send, command, name):
    data = b""
    for _ in range(16):
        raw = send(command)
        if len(raw) < 2:
            raise Stop(name + " Antwort unvollstaendig")
        data += raw[:-2]
        if raw[-2:] == b"\x90\x00":
            return data
        if raw[-2] != 0x61:
            raise Stop(f"{name} SW {raw[-2:].hex().upper()}")
        command = b"\x00\xc0\x00\x00" + raw[-1:]
    raise Stop(name + " Antwort zu lang")


def diagnose(read_atr, send):
    atr = read_atr()
    if atr == NFC:
        return "NFC erkannt. Bitte einstecken, nicht auflegen."
    if atr != CONTACT:
        raise Stop("Kontaktprofil unbekannt. Keine Abfrage.")
    exchange(send, SELECT, "SELECT")
    data = exchange(send, INFO, "GETINFO")
    if read_atr() != atr:
        raise Stop("Kartenstatus geaendert. Ergebnis verworfen.")
    if not data or data[0] != 0 or len(data) < 4 or data[1] >> 5 != 5:
        raise Stop("Kontakt: keine auswertbare CTAP2-Antwort")
    # Only examine the beginning of the canonical GetInfo versions array.
    if data[2] != 1 or data[3] >> 5 != 4 or not 1 <= (data[3] & 31) < 24:
        raise Stop("Kontakt: Versionsliste unklar")
    i = 4
    found = False
    for _ in range(data[3] & 31):
        if i >= len(data) or not 0x61 <= data[i] <= 0x77:
            raise Stop("Kontakt: Versionsformat unklar")
        end = i + 1 + (data[i] & 31)
        if end > len(data):
            raise Stop("Kontakt: Version unvollstaendig")
        found |= data[i+1:end] in (b"FIDO_2_0", b"FIDO_2_1", b"FIDO_2_2", b"FIDO_2_3")
        i = end
    return "Kontakt: FIDO2 GetInfo OK" if found else "Kontakt: FIDO2 nicht bestaetigt"


def probe(pc, ctx):
    handle, proto = P(), D()
    result = pc.SCardConnectW(ctx, c.c_wchar_p(READER), 2, 3, ref(handle), ref(proto))
    if result & 0xffffffff == 0x8010000C:
        return None
    check(result, "Verbinden")
    try:
        if proto.value not in (1, 2):
            raise Stop("PC/SC-Protokoll unbekannt")
        check(pc.SCardBeginTransaction(handle), "Leser reservieren")
        try:
            def read_atr():
                name, length = c.create_unicode_buffer(512), D(512)
                atr, size = (c.c_ubyte*36)(), D(36)
                check(pc.SCardStatusW(handle, name, ref(length), None, None, atr, ref(size)), "Status")
                if name.value != READER:
                    raise Stop("Leser nicht eindeutig")
                return bytes(atr[:size.value])

            def send(command):
                pci = (D*2)(proto.value, 8)
                out, size = (c.c_ubyte*4096)(), D(4096)
                buf = (c.c_ubyte*len(command)).from_buffer_copy(command)
                check(pc.SCardTransmit(handle, pci, buf, len(buf), None, out, ref(size)), "Abfrage")
                return bytes(out[:size.value])

            return diagnose(read_atr, send)
        finally:
            pc.SCardEndTransaction(handle, 0)
    finally:
        pc.SCardDisconnect(handle, 0)


def run():
    if os.name != "nt":
        return "Windows erforderlich"
    pc = c.WinDLL("winscard.dll", winmode=0x800)
    ctx = P()
    check(pc.SCardEstablishContext(0, None, None, ref(ctx)), "PC/SC")
    try:
        print("FIDO-Karte einmal einstecken. Steckt sie schon, bitte stecken lassen.")
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            result = probe(pc, ctx)
            if result is not None:
                return result
            time.sleep(0.5)
        return "Keine Karte in 60 Sekunden"
    finally:
        pc.SCardReleaseContext(ctx)


if __name__ == "__main__":
    try:
        print("M2 |", run())
    except (Stop, OSError) as exc:
        print("M2 |", exc)
    except KeyboardInterrupt:
        raise SystemExit
    try:
        input("Zum Schliessen Enter druecken.")
    except EOFError:
        pass
