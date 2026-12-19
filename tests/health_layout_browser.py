"""Only run against the health_browser.py isolated route and temporary test profile."""

def check_layout(page):
    assert page.url.startswith("http://m2.test/")
    order = ["health", "capacity", "collector", "venues", "history", "storage"]
    trigger = page.locator("[data-arrange]")
    edit = page.locator("#hm-layout")
    act = lambda name: edit.locator(f"[data-layout-action={name}]")
    item = lambda name: edit.locator(f"li[data-item={name}]")
    action = lambda name, key: item(name).locator(f"[data-edit={key}]")
    sections = lambda: page.locator("[data-stage] [data-module]").evaluate_all("els=>els.map(e=>e.dataset.module)")
    bounds = lambda name: page.locator(f"[data-module={name}]").bounding_box()
    def reload():
        page.reload()
        page.wait_for_selector("[data-page-load-time][title]")
    assert sections() == order
    assert bounds("health")["y"] < bounds("capacity")["y"] < bounds("collector")["y"] == bounds("venues")["y"]
    assert edit.is_hidden()
    page.locator("[data-mode=http]").click()
    trigger.click()
    assert edit.locator("li").count()==6
    action("collector","pair").click()
    assert bounds("collector")["y"] < bounds("venues")["y"]
    action("collector","up").click()
    assert sections()[1] == "collector"
    action("collector","up").press("ArrowDown")
    assert sections()==order
    page.keyboard.press("Escape")
    assert edit.is_hidden() and bounds("collector")["y"]==bounds("venues")["y"]
    assert page.locator("[data-mode=http]").get_attribute("aria-pressed")=="true"
    trigger.click()
    start=item("storage").locator(".hm-grip").bounding_box()
    end=item("health").locator(".hm-grip").bounding_box()
    page.mouse.move(start["x"]+9,start["y"]+12)
    page.mouse.down()
    page.mouse.move(end["x"]+9,end["y"]+12,steps=10)
    assert item("health").get_attribute("data-mark")=="before"
    page.mouse.up()
    assert sections()==["storage"]+order[:-1]
    action("storage","pair").click()
    assert bounds("storage")["y"] == bounds("health")["y"]
    act("save").click()
    reload()
    assert sections()==["storage"]+order[:-1]
    assert bounds("storage")["y"] == bounds("health")["y"]
    page.locator("[data-mode=interval]").click()
    assert page.locator("[data-mode=interval]").get_attribute("aria-pressed")=="true"
    trigger.click()
    act("default").click()
    assert sections()==order
    act("cancel").click()
    assert sections()[0]=="storage"
    page.get_by_role("link",name="Projektüberblick",exact=True).click()
    page.wait_for_selector("#gelber-zettel")
    page.get_by_role("link",name="Gesundheitsmonitor",exact=True).click()
    page.wait_for_selector(".hs-table")
    assert sections()==["storage"]+order[:-1]
    trigger.click()
    act("default").click()
    action("health","pair").click()
    action("history","pair").click()
    assert page.locator(".hm-split").count()==3
    for width in (320,390,768,1152,1366,1640,1920,2560):
        page.set_viewport_size({"width":width,"height":920})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (width, page.evaluate(
            """Array.from(document.querySelectorAll('main *')).filter(e => e.getBoundingClientRect().right>innerWidth)
               .slice(0,8).map(e=>[e.tagName,e.className,e.getBoundingClientRect().right])"""))
        assert edit.evaluate("el=>el.scrollWidth<=el.clientWidth+1"),width
        assert page.locator("[data-capacity]").evaluate("el=>el.scrollWidth<=el.clientWidth+1"),width
        assert (bounds("health")["y"]==bounds("capacity")["y"]) == (width>1150),width
    act("default").click()
    act("save").click()
    assert page.evaluate("localStorage.getItem('m2-health-layout-v1')") is None
    page.evaluate("localStorage.setItem('m2-health-layout-v1','invalid')")
    reload()
    assert sections()==order
    page.evaluate("localStorage.removeItem('m2-health-layout-v1')")
    page.set_viewport_size({"width":1640,"height":1050})
    print("PASS Chrome layout drag, key and button moves, cancel, storage, navigation, default, eight widths")
