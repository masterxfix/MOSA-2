"""M2 health monitor in isolated Chrome. No requests to the actual collector or website."""
import json
from pathlib import Path
import shutil
import subprocess
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
fixture = json.loads(subprocess.check_output(["php", "tests/test_health.php", "--fixture"], cwd=root))
for key, data in json.loads(subprocess.check_output(["php", "tests/test_storage_api.php", "--fixture"], cwd=root)).items():
    fixture[key]["storage"] = data
mode = "ready"
errors = []


def serve(route):
    parsed = urlparse(route.request.url)
    name = parsed.path.lstrip("/")
    if parsed.hostname != "m2.test":
        route.abort()
    elif name == "api/health.php":
        if mode == "fail":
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
    before = page.locator("[data-table-detail]").inner_text()
    page.locator(".hs-table").first.click()
    assert page.locator("[data-table-detail]").inner_text() != before
    page.locator(".hs-table").first.click()
    assert page.locator("[data-table-detail]").inner_text() == before
    assert page.locator(".hs-pending").is_visible()
    assert "26.12.2026" in page.locator("[data-growth-note]").inner_text()
    page.get_by_role("button", name="30 Tage", exact=True).click()
    assert "18.01.2027" in page.locator("[data-growth-note]").inner_text()
    page.get_by_text("Abstand", exact=True).click()
    page.locator("[data-ticks] button").nth(2).click()
    assert "2/3 HTTP" in page.locator("[data-readout]").inner_text()
    mode = "live"
    page.locator("[data-refresh]").click()
    page.wait_for_selector(".hm-history")
    assert page.locator("[data-slot]").count() == 30
    assert "–" not in page.locator(".hs-metrics").inner_text()
    total = page.locator(".hs-metrics").inner_text()
    page.get_by_role("button", name="Datenbank", exact=True).click()
    assert page.locator(".hs-metrics").inner_text() != total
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
    for width in (320, 390, 768, 1152, 1366, 1920):
        page.set_viewport_size({"width":width,"height":920})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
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
    page.get_by_role("link", name="Projektüberblick", exact=True).click()
    page.wait_for_selector("#gelber-zettel")
    page.get_by_role("link", name="Gesundheitsmonitor", exact=True).click()
    page.wait_for_selector(".hm-history")
    assert not errors, errors
    print("PASS Chrome standby, detail, live, history, error, stale pulse, six widths and navigation")
    browser.close()
