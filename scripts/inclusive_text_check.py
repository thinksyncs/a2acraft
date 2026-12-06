"""Exercise enlarged Japanese text, keyboard navigation and pointer targets in Chromium."""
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


def check_large_text(page, origin, output):
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    session = page.context.new_cdp_session(page)
    page.emulate_media(reduced_motion="reduce")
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
