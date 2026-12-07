"""Check village map space, enlarged text, keyboard navigation and pointer targets."""
import hashlib
import json
from pathlib import Path

from playwright.sync_api import expect

from resident_birth_check import button_metrics


LONG_NAME = "Éléonore-Marie de la Cruz García 12"
VIEWPORTS = [(390, 844), (640, 400), (320, 640)]


def large_text_fixture(folder):
    """Leave another report in the workspace while the first resident is visited."""
    parents = [{"id": key, "characterName": name, "title": name,
                "messages": [{"id": key + "-msg", "role": "user", "text": "A walk around town"}]}
               for key, name in [("alice", "Alice"), ("aki", "アキ")]]
    sources = [{"id": row["id"], "name": row["characterName"], "messageId": row["messages"][0]["id"]}
               for row in parents]
    children = []
    for key, name, title, stamp in [("visit", LONG_NAME, "Walk", 180000), ("next", "ليلى 12", "Été 京都 56", 160000)]:
        children.append({"id": key, "characterName": name, "title": title, "status": "idle",
                         "createdAt": stamp, "updatedAt": stamp,
                         "messages": [{"id": key + "-turn", "role": "assistant", "createdAt": stamp, "text": "Where shall we meet?"}],
                         "residentTwin": {"key": hashlib.sha256(key.encode()).hexdigest(), "topic": "Walk",
                                          "sourceIds": [s["id"] for s in sources], "sources": sources,
                                          "method": "local-excerpts", "question": "Where?", "createdAt": stamp}})
    (folder / "conversations.json").write_text(json.dumps(parents + children), encoding="utf-8")
    return {}


def click_map_target(target):
    target.scroll_into_view_if_needed()
    bounds = target.evaluate("""el => new Promise(resolve => {
        const observer = new IntersectionObserver(([entry]) => {
            observer.disconnect();
            const visible = entry.intersectionRect, box = entry.boundingClientRect;
            resolve({width: visible.width, height: visible.height,
                     left: visible.left - box.left, top: visible.top - box.top});
        });
        observer.observe(el);
    })""")
    assert min(bounds["width"], bounds["height"]) >= 44, (target, target.page.viewport_size, bounds)
    # Hit the lower part of the 44px target, beyond the compact text label.
    target.click(position={"x": bounds["left"] + 22, "y": bounds["top"] + 41})


def check_wheel_access_to_nearby(page):
    # Coordinate-based input must not let a locator scroll a clipped control into view.
    hit_center = """selector => {
        const el = document.querySelector(selector), box = el.getBoundingClientRect();
        const x = box.left + box.width / 2, y = box.top + box.height / 2;
        return el.contains(document.elementFromPoint(x, y)) && {x, y};
    }"""
    board = "#village-work-board"
    summary = "#village-context > summary"
    panel = page.locator("#village-context")
    start = page.locator("#town-view").evaluate("town => town.scrollTop")
    expect(panel).to_have_js_property("open", False)
    work = page.evaluate(hit_center, board)
    assert work, "The village work board must be reachable before scrolling"
    page.mouse.move(work["x"], work["y"])
    page.mouse.wheel(0, 420)
    for opened in (True, False):
        point = page.wait_for_function(hit_center, arg=summary, timeout=5000).json_value()
        page.mouse.click(point["x"], point["y"])
        expect(panel).to_have_js_property("open", opened)
    # Begin the following target-size checks from the same unopened sample village.
    page.goto(page.url)
    expect(page.locator(board)).to_be_visible()
    expect(page.locator("#town-view")).to_have_js_property("scrollTop", start)


def check_opening_map_space(page, origin, output, shell):
    """Measure the initial map before scrolling or opening the birth report."""
    session = page.context.new_cdp_session(page)
    # Reopen the same named sample each time so a random name cannot change wrapping.
    page.add_init_script("""if (!localStorage.getItem('chat-ui-demo-character-names'))
        localStorage.setItem('chat-ui-demo-character-names', JSON.stringify({'village-demo-born-walk':'Morgan'}));""")
    cases = [(320, 640, 16, 320), (390, 844, 16, 506), (640, 400, 16, 160)]
    if shell == "web":
        cases.append((320, 640, 32, 110))
    results = []
    for width, height, font, minimum in cases:
        page.set_viewport_size({"width": width, "height": height})
        session.send("Page.setFontSizes", {"fontSizes": {"standard": font}})
        page.goto(origin + "/?demo=1&village=sample&birth=sample")
        expect(page.locator("html")).to_have_css("font-size", f"{font}px")
        expect(page.locator("html")).to_have_attribute("lang", "ja" if shell == "desktop" else "en")
        expect(page.locator("#village-work-board [data-work-all]")).to_be_visible()
        if width <= 390:
            check_sample_header(page)
        notice = page.locator("#birth-notice")
        button_metrics(notice, follow_text=".birth-notice-action")
        expect(notice.locator(".birth-notice-title")).to_have_css("font-size", f"{font}px")
        geometry = page.locator("#village-canvas").evaluate("""async canvas => {
            await document.fonts.ready;
            // The intersection accounts for the viewport and scrolling containers.
            // A fixed bottom toolbar can cover an otherwise intersecting canvas.
            const frame = await new Promise(resolve => {
                const observer = new IntersectionObserver(([entry]) => {
                    observer.disconnect();
                    resolve(entry.intersectionRect);
                });
                observer.observe(canvas);
            });
            const nav = document.querySelector('#town-navigation .town-navigation-actions').getBoundingClientRect();
            const bottom = nav.width >= innerWidth * .8 && nav.bottom >= innerHeight - 1
                ? Math.min(frame.bottom, nav.top) : frame.bottom;
            return {top:frame.top, bottom, height:Math.max(0, bottom - frame.top),
                    desktop:document.body.classList.contains('desktop-app')};
        }""")
        assert geometry["desktop"] == (shell == "desktop"), (shell, geometry)
        case = {"width": width, "height": height, "font": font, "visibleMap": geometry}
        results.append(case)
        page.screenshot(path=output / f"opening-{shell}-{width}x{height}-{font}px.png")
        assert geometry["height"] >= minimum, (case, minimum)
        if shell == "web" and font == 32:
            check_wheel_access_to_nearby(page)
        panel = page.locator("#village-context")
        summary = panel.locator(":scope > summary")
        expect(panel).to_have_js_property("open", False)
        click_map_target(summary)
        expect(panel).to_have_js_property("open", True)
        click_map_target(summary)
        expect(panel).to_have_js_property("open", False)
        resident_name = page.locator("#village-controller-name").inner_text()
        click_map_target(page.locator("#village-controller"))
        heading = page.locator("#village-detail-title")
        expect(heading).to_be_visible()
        expect(heading).to_have_text(resident_name)
    (output / f"opening-{shell}.json").write_text(json.dumps(results, indent=2))
    session.detach()


def check_sample_header(page):
    # DOM visibility alone misses the return button painting over the counts.
    # Check map-relative geometry even when larger text requires scrolling.
    heading = page.locator(".village-heading")
    expect(heading.locator("#village-preview-return")).to_be_visible()
    geometry = heading.evaluate("""async header => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        const counts = box('.village-statistics'), note = box('#village-preview-note');
        return {countsBottom: counts.bottom, noteTop: note.top, noteBottom: note.bottom,
            legendTop: box('.village-legend').top, mapRight: box('.village-map-frame').right,
            returnRight: box('#village-preview-return').right};
    }""")
    assert geometry["countsBottom"] <= geometry["noteTop"] + 1, geometry
    assert geometry["noteBottom"] <= geometry["legendTop"] + 1, geometry
    assert geometry["returnRight"] <= geometry["mapRight"] + 1, geometry


def check_large_text(page, origin, output):
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    page.emulate_media(reduced_motion="reduce")
    check_opening_map_space(page, origin, output, "desktop")
    with page.context.browser.new_context(locale="en-US", reduced_motion="reduce") as web:
        web.add_cookies(page.context.cookies(origin))
        check_opening_map_space(web.new_page(), origin, output, "web")
    page.set_viewport_size({"width": 390, "height": 844})
    session = page.context.new_cdp_session(page)
    page.goto(origin + "/?demo=1&village=sample&birth=sample")
    notice = page.locator("#birth-notice")
    expect(notice).to_be_visible()
    notice_text = [notice.locator(".birth-notice-" + part) for part in ("label", "title", "action")]
    for size in (16, 32):
        session.send("Page.setFontSizes", {"fontSizes": {"standard": size}})
        for text, ratio in zip(notice_text, (.875, 1, .9375)):
            expect(text).to_have_css("font-size", f"{size * ratio:g}px")
    for width, height in VIEWPORTS:
        page.set_viewport_size({"width": width, "height": height})
        button_metrics(notice, follow_text=".birth-notice-action")
    page.locator("#village-title").focus()
    page.keyboard.press("Tab")
    expect(notice).to_be_focused()
    page.keyboard.press("Enter")
    owner = page.locator("#history-village")
    expect(owner).to_have_attribute("data-visit-phase", "arrived")
    back = page.locator("#birth-visit-return")
    marker = page.locator("#village-visit-marker")
    expect(back).to_be_focused()
    expect(back).to_have_css("font-size", "32px")
    expect(marker).to_have_css("font-size", "28px")
    check_arrival_layout(page, output, "visit")
    page.keyboard.press("Enter")
    expect(back).to_be_hidden()
    expect(page.locator("#village-canvas")).to_be_focused()

    assert page.request.post(origin + "/api/connect", headers={"X-Chat-UI": "1"},
                             data={"allowCloud": True}).ok
    page.goto(origin + "/?view=village")
    page.locator("#town-tools-toggle").click()
    page.locator("#workspace-menu-language").click()
    expect(page.locator("html")).to_have_attribute("lang", "en")
    notice.click()
    expect(marker).to_have_text(LONG_NAME)
    expect(notice).to_have_attribute("data-conversation-id", "next")
    check_arrival_layout(page, output, "pending-report")
    back.click()
    page.locator("#town-tools-toggle").click()
    page.locator("#workspace-menu-language").click()
    page.locator("#village-resident-twin").click()
    dialog = page.locator("#resident-twin-dialog")
    expect(dialog).to_be_visible()
    expect(page.locator("#resident-twin-title")).to_have_css("font-size", "40px")
    participant = dialog.locator("label:has(#resident-twin-automatic)")
    for width, height in VIEWPORTS:
        page.set_viewport_size({"width": width, "height": height})
        assert dialog.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        participant.scroll_into_view_if_needed()
        button_metrics(participant)
        dialog.locator("#resident-twin-automatic").focus()
        page.keyboard.press("Tab")
        query = dialog.locator("#resident-twin-query")
        expect(query).to_be_focused()
        expect(query).to_be_in_viewport()
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()


def check_arrival_layout(page, output, case):
    for width, height in VIEWPORTS:
        page.set_viewport_size({"width": width, "height": height})
        page.locator("#history-village").scroll_into_view_if_needed()
        button_metrics(page.locator("#birth-visit-return"))
        # The label is deliberately pointer-transparent. Check the geometry
        # against the entire return bar, including the noninteractive space.
        page.wait_for_function("""() => {
            const label = document.querySelector('#village-visit-marker').getBoundingClientRect();
            const bar = document.querySelector('#birth-visit').getBoundingClientRect();
            const frame = document.querySelector('.village-map-frame').getBoundingClientRect();
            return label.width > 0 && label.top >= Math.max(0, frame.top, bar.bottom)
                && label.bottom <= Math.min(innerHeight, frame.bottom)
                && label.left >= frame.left && label.right <= frame.right
                && [.1,.5,.9].every(x => [.1,.5,.9].every(y => {
                    const hit = document.elementFromPoint(label.x + x * label.width, label.y + y * label.height);
                    return hit && !hit.closest('button, #birth-visit, nav');
                }));
        }""", timeout=5000)
        page.screenshot(path=output / f"{case}-{width}x{height}.png")
