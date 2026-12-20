"""Check the published M2 diagram and flag technical changes without updated documentation."""
from datetime import date
from pathlib import Path
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
DOC = "assets/main-doku.html"


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def parse(source):
    return ET.fromstring(re.sub(r"<input\b([^>]*?)( checked)?>", lambda m:
        "<input" + m[1] + (' checked="checked"' if m[2] else '') + "/>", source))


def content(root):
    # Ignore date-only edits, markup formatting and regenerated resource hashes.
    return " ".join(" ".join(" ".join(node.itertext()).split())
                    for node in root.iter() if node.tag in {"svg", "figcaption", "fieldset", "section"})


def check_diagram(source):
    root = parse(source)
    stamp = root.find(".//time")
    require(stamp is not None and date.fromisoformat(stamp.get("datetime")).strftime("%d.%m.%Y")
            == stamp.text, "Stand der Doku fehlt oder ist inkonsistent")
    radios = root.findall(".//input[@name='dw-route']")
    ids = [r.get("value") for r in radios]
    require(len(set(ids)) == len(ids) > 1 and
            [r.get("value") for r in radios if "checked" in r.attrib] == ["all"], "Signalpfade prüfen")
    for tag in ("p", "g"):
        nodes = root.findall(f".//{tag}[@data-route-note]")
        require(sorted(n.get("data-route-note") for n in nodes) == sorted(ids)
                and all("".join(n.itertext()).strip() for n in nodes), f"Ausgabe oder Erklärung fehlt ({tag})")
    css = (ROOT / "assets/css/main.css").read_text()
    for node in root.findall(".//*[@data-ways]"):
        require(set(node.get("data-ways").split()) <= set(ids), "Unbekannter Signalpfad")
    for key in set(ids) - {"all"}:
        selector = f'.dw-sheet:has(input[value="{key}"]:checked)'
        require(f'{selector} [data-route-note="{key}"]' in css and
                f'{selector} [data-ways]:not([data-ways~="{key}"])' in css, f"CSS fehlt für {key}")
        wires = [n.get("d") for n in root.findall(".//path[@class='dw-wire']")
                 if key in n.get("data-ways").split()]
        require(len(wires) >= 4, f"Unvollständiger Datenweg für {key}")
    require(source.strip() in (ROOT / "doku.html").read_text(), "doku.html neu erzeugen")
    print(f"Doku OK · {stamp.text} · {len(ids)-1} Signalpfade und Gesamtplan")
    return root


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True)


def check_change(base, root):
    require(re.fullmatch("[0-9a-f]{40}", base) and base != "0"*40, "Basis des Vergleichs fehlt")
    changed = git("diff", "--name-only", base, "HEAD").splitlines()
    if not any(re.match(r"^(api/|assets/(js/|main-(?!overview|doku))|scripts/|config/|database/|migrations/|anbieter-labor\.)", p)
               and p not in {"scripts/check_doku.py", "assets/js/isin_bundle.js"} for p in changed):
        return
    if content(parse(git("show", base+":"+DOC))) != content(root):
        print("Doku-Inhalt aktualisiert")
        return
    if re.search(r"(?mi)^Doku unverändert: [^\s].+", git("log", "-1", "--format=%B")):
        print("Wartung ohne fachliche Änderung begründet")
        return
    print("::warning file=assets/main-doku.html::Technische Änderung ohne Doku-Änderung. Bei Erweiterungen Signalpfad, Erklärung und Stand ergänzen.")


if __name__ == "__main__":
    diagram = check_diagram((ROOT / DOC).read_text())
    if len(sys.argv) > 1:
        check_change(sys.argv[1], diagram)
