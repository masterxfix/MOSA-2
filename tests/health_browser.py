"""M2 health monitor in isolated Chrome. No requests to the actual collector or website."""
import json
from pathlib import Path
import shutil
import subprocess
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from health_layout_browser import check_layout

root = Path(__file__).resolve().parents[1]
fixture = json.loads(subprocess.check_output(["php", "tests/test_health.php", "--fixture"], cwd=root))
package = json.loads(subprocess.check_output(["php", "tests/test_health_capacity.php", "--fixture"], cwd=root))
for key, data in json.loads(subprocess.check_output(["php", "tests/test_storage_api.php", "--fixture"], cwd=root)).items():
    fixture[key]["storage"] = data
    fixture[key]["capacity"] = dict(package)
mode = "ready"
errors = []
seen = {}


def serve(route):
    parsed = urlparse(route.request.url)
    name = parsed.path.lstrip("/")
    if parsed.hostname != "m2.test":
        route.abort()
    elif name == "api/health.php":
        if parsed.query=="press=1":
            if route.request.method=="POST":
                body=route.request.post_data_json
                assert body["id"] in ("nel","ionq") and body["at"]==160
                seen[body["id"]]=body["at"]
                route.fulfill(json=dict(status="ok",seen=seen))
                return
            samples={key:dict(at=196,kind="ok",code=200,ms=87,count=0,next=0,events=[])
                     for key in ["nel","rhm","ionq","drone","max"]}
            for key in ["nel","ionq"]:
                samples[key]["events"]=[[160,"timeout",0,5000],[196,"ok",200,87]]
            route.fulfill(json=dict(status="ok",now=200,press=samples,seen=seen))
        elif mode == "fail":
            route.fulfill(status=503, json={})
        else:
            route.fulfill(json=fixture["past" if parsed.query == "day=2026-12-21" else mode])
    elif (name == "gesundheitsmonitor.html" or name.startswith("assets/")) and (root/name).resolve().is_relative_to(root) and (root/name).is_file():
        route.fulfill(path=root/name)
    else:
        route.fulfill(status=404, json={})


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=shutil.which("google-chrome"), headless=True)
    page = browser.new_page(viewport={"width": 1640, "height": 1050})
    page.set_default_timeout(4000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", serve)
    page.goto("http://m2.test/gesundheitsmonitor.html")
    page.wait_for_selector('[data-page-load-time][title]')
    assert page.locator(".hm-status").inner_text() == "Bereitschaft", errors
    assert page.locator(".hm-meter").count() == 3
    assert page.locator("[data-ticks] button").count() == 24
    assert page.locator(".hm-hours").count() == 1
    assert page.locator(".hs-table").count() == 5
    badge=page.locator(".nel-indicator")
    page.wait_for_selector('.nel-indicator[data-signal="alert"]')
    badge.click()
    assert "Zeitüberschreitung" in page.locator(".nel-dialog").inner_text()
    assert page.locator("[data-press] article").count()==5
    assert page.locator(".press-list section").count()==5
    assert page.locator("[data-seen]:visible").count()==2
    page.locator("[data-seen]:visible").first.click()
    page.wait_for_function("document.querySelectorAll('.press-list [data-seen]:not([hidden])').length===1")
    assert badge.get_attribute("data-signal")=="alert"
    page.locator("[data-seen]:visible").click()
    print("PASS press monitor, 5 companies and separate read states")
    page.wait_for_selector('.nel-indicator[data-signal="ok"]')
    assert badge.get_attribute("data-signal")=="ok"
    other = browser.new_page()
    other.route("**/*", serve)
    other.goto("http://m2.test/gesundheitsmonitor.html")
    other.wait_for_selector('.nel-indicator[data-signal="ok"]',timeout=5000)
    other.close()
    print("PASS second isolated profile uses shared receipts")
    page.keyboard.press("Escape")
    check_layout(page)
    probe = fixture["ready"]["probe"]
    missing = dict(probe, warning=True, reasons=["missing", "projection"], matched=24)
    fixture["ready"]["probe"] = missing
    fixture["ready"]["missing"] = [dict(name="Test <b>AG</b>", first=True, market_at="2026-12-18T20:58:10.000000Z")]
    page.locator("[data-refresh]").click()
    page.get_by_text("Erster Kurs ausstehend", exact=True).wait_for()
    details = page.locator("[data-health-reasons]")
    assert "Test <b>AG</b>" in details.inner_text() and "21:58:10" in details.inner_text()
    assert details.locator("b").count() == 0 and details.get_attribute("data-state") == "warn"
    assert details.locator("li").count() == 1
    missing["reasons"].append("origin")
    page.locator("[data-refresh]").click()
    details.get_by_text("Gespeicherter Kurs ohne passenden Ursprungsdatensatz", exact=True).wait_for()
    assert details.get_attribute("data-state") == "bad" and details.locator("li").count() == 2
    fixture["ready"]["probe"] = probe
    fixture["ready"].pop("missing")
    page.locator("[data-refresh]").click()
    page.get_by_text("Bereitschaft", exact=True).wait_for()
    assert details.is_hidden()
    before = page.locator("[data-table-detail]").inner_text()
    page.locator(".hs-table").first.click()
    assert page.locator("[data-table-detail]").inner_text() != before
    page.locator(".hs-table").first.click()
    assert page.locator("[data-table-detail]").inner_text() == before
    assert page.locator(".hs-pending").is_visible()
    capacity = page.locator("[data-capacity]")
    assert "150 GB" in capacity.inner_text() and "131,7 GB" in capacity.inner_text()
    assert "142,42 GB" in capacity.inner_text() and "manuell" in capacity.inner_text()
    assert page.locator(".hc-slots .is-used").count() == 5
    assert page.locator(".hc-slots i").count() == 50
    assert page.locator(".hc-future .hs-line b").all_inner_texts() == ["–","–"]
    reading = page.locator(".hc-disk").inner_text()
    page.get_by_role("button", name="M2-Modell", exact=True).click()
    assert "Schätzung" in capacity.inner_text()
    assert page.locator(".hc-disk").inner_text() != reading
    page.get_by_role("button", name="Ablesung", exact=True).click()
    assert page.locator(".hc-disk").inner_text() == reading
    assert "26.12.2026" in page.locator("[data-growth-note]").inner_text()
    page.get_by_role("button", name="30 Tage", exact=True).click()
    assert "18.01.2027" in page.locator("[data-growth-note]").inner_text()
    assert "18.01.2027" in capacity.inner_text()
    page.get_by_text("Abstand", exact=True).click()
    page.locator("[data-ticks] button").nth(2).click()
    assert "2/3 HTTP" in page.locator("[data-readout]").inner_text()
    mode = "live"
    page.locator("[data-refresh]").click()
    page.wait_for_selector(".hm-history")
    assert page.locator("[data-slot]").count() == 30
    scenario = page.locator(".hc-future .hs-line b").all_inner_texts()
    assert len(scenario)==2 and "–" not in scenario
    assert "–" not in page.locator(".hs-metrics").inner_text()
    total = page.locator(".hs-metrics").inner_text()
    page.get_by_role("button", name="Datenbank", exact=True).click()
    assert page.locator(".hc-future .hs-line b").all_inner_texts() == scenario
    assert page.locator(".hs-metrics").inner_text() != total
    files = page.get_by_role("button", name="Dateien", exact=True)
    files.click()
    assert files.get_attribute("aria-pressed") == "true"
    assert page.locator(".hs-files b").inner_text() == "434.999"
    assert page.locator(".hs-metrics b").all_inner_texts() == ["+30", "+1", "435.029"]
    assert page.locator(".hc-future .hs-line b").all_inner_texts() == scenario
    page.locator("[data-slot]").last.focus()
    assert "Stand 434.999" in page.locator("[data-growth-note]").inner_text()
    assert "MiB" not in page.locator(".hs-growth").inner_text()
    page.get_by_role("button", name="Marktarchiv", exact=True).click()
    page.get_by_role("button", name="7 Tage", exact=True).click()
    assert page.locator("[data-slot]").count() == 7
    page.locator("[data-slot]").last.click()
    assert "21.12.2026" in page.locator("[data-growth-note]").inner_text()
    assert "5 / 6 Minuten" in page.locator("[data-count]").inner_text()
    assert page.locator(".hm-gap").count() == 1
    page.locator('[data-step="-1"]').click()
    page.get_by_text("21.12.2026", exact=True).wait_for()
    page.locator("[data-today]").click()
    page.get_by_text("22.12.2026", exact=True).wait_for()
    files.click()
    assert page.locator(".hs-metrics b").first.inner_text() == "+7"
    print("PASS archive file count, 7/30 days, keyboard detail, independent capacity")
    for width in (320, 390, 768, 1152, 1366, 1920):
        page.set_viewport_size({"width":width,"height":920})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        assert page.locator("[data-storage]").evaluate("el=>el.scrollWidth<=el.clientWidth+1"), width
        assert capacity.evaluate("el=>el.scrollWidth<=el.clientWidth+1"), width
    fixture["live"]["capacity"].update(pleskGB=142.5,oneHomeGB=127.5,databases=35)
    page.locator("[data-refresh]").click()
    page.locator('.hc-row[data-level="3"]').wait_for()
    assert "Kritisch" in capacity.inner_text() and "Warnung" in capacity.inner_text()
    assert "Beobachten" in capacity.inner_text()
    mode = "fail"
    page.locator("[data-refresh]").click()
    page.wait_for_selector(".hm-notice")
    assert page.locator(".hm-history").is_visible()
    mode = "live"
    fixture[mode]["pulse"]["age"] = 181
    fixture[mode]["storage"] = None
    page.locator("[data-refresh]").click()
    page.get_by_text("Sammlerdaten veraltet", exact=True).wait_for()
    assert page.get_by_text("Speichermessung zurzeit nicht verfügbar", exact=True).is_visible()
    assert "150 GB" in capacity.inner_text()
    assert page.get_by_role("button", name="M2-Modell", exact=True).is_disabled()
    assert "M2-Messung fehlt" in capacity.inner_text()
    page.get_by_role("link", name="Projektüberblick", exact=True).click()
    page.wait_for_selector("#gelber-zettel")
    page.get_by_role("link", name="Gesundheitsmonitor", exact=True).click()
    page.wait_for_selector(".hm-history")
    assert not errors, errors
    print("PASS Chrome package readings, forecast, warnings, standby, live, history, error, stale pulse, six widths, navigation")
    browser.close()
