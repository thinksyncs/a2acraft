"""Keyboard playthrough for saved conversations, on-device settings and the sample."""
import json
from pathlib import Path

from playwright.sync_api import expect


def dialogue_fixture(folder):
    chats = [
        {"id": name, "title": name, "locale": "en", "messages": [{"id": name + "-note", "role": "user", "text": note}]}
        for name, note in [("Paint", "Mix ultramarine with ochre."), ("Atlas", "Trace the western border.")]
    ]
    chats.append({
        "id": "prior-child", "title": "A saved conversation", "locale": "en",
        "messages": [{"id": "prior-note", "role": "assistant", "text": "Which colors distinguish the two sides?"}],
        "residentTwin": {
            "key": "prior-child", "topic": "maps", "method": "local-excerpts", "createdAt": 1,
            "sourceIds": ["Paint", "Atlas"], "sources": [{"id": name, "name": name} for name in ("Paint", "Atlas")],
        },
    })
    (folder / "conversations.json").write_text(json.dumps(chats), encoding="utf-8")
    control = folder / "control.json"
    control.write_text(json.dumps({"autoComplete": True}), encoding="utf-8")
    return {"A2ACRAFT_FIXTURE_CONTROL": str(control)}


def check_dialogue_settings(page, origin, output):
    screen = Path(output)
    screen.mkdir(parents=True, exist_ok=True)
    page.emulate_media(reduced_motion="reduce")
    assert page.request.post(origin + "/api/connect", headers={"X-Chat-UI":"1"}, data={"allowCloud":True}).ok
    page.goto(origin + "/?view=village")
    page.locator("#village-resident-twin").click()
    dialog = page.locator("#resident-twin-dialog")
    expect(dialog.get_by_text("A saved conversation", exact=True)).to_be_visible()
    expect(dialog.locator("#resident-twin-close")).to_be_focused()
    pause = dialog.locator("#resident-twin-pause")
    resume = dialog.locator("#resident-twin-resume")
    expect(pause).to_be_in_viewport(ratio=1)
    expect(dialog.locator("#resident-twin-status")).to_be_in_viewport(ratio=1)
    page.keyboard.press("Tab")
    expect(pause).to_be_focused()
    page.screenshot(path=screen / "settings.png")
    initial = page.request.get(origin + "/api/state").json()
    assert initial["chatGroups"]["items"][0]["title"] == "Chat 1"
    assert initial["residentTwin"]["population"] == 3
    assert all(chat["characterName"].isascii() for chat in initial["conversations"])
    for enabled, next_button in [(False, resume), (True, pause)]:
        page.keyboard.press("Enter")
        expect(next_button).to_be_focused()
        state = page.request.get(origin + "/api/state").json()
        assert state["residentTwin"]["enabled"] is enabled
        assert state["residentTwin"]["sourceIds"] == initial["residentTwin"]["sourceIds"]
        assert state["encounters"]["enabled"] == initial["encounters"]["enabled"]
        assert any(chat["id"] == "prior-child" for chat in state["conversations"])

    grow = dialog.get_by_role("button", name="Grow to 100 residents")
    grow.focus()
    page.keyboard.press("Enter")
    expect(pause).to_be_focused()
    progress = dialog.get_by_role("progressbar", name="Village population · 3 of 100")
    expect(progress).to_have_js_property("value", 3)
    dialog.get_by_role("button", name="Return to regular conversations").focus()
    page.keyboard.press("Enter")
    expect(grow).to_be_focused()
    expect(progress).to_be_hidden()

    # The ordinary project sample has no birth record. Its example button opens
    # the example chat directly even though the initial view was a project map.
    page.goto(origin + "/?demo=1&projects=sample")
    page.locator("#town-tools-toggle").click()
    page.locator("#workspace-menu-resident-twin").click()
    expect(dialog.locator("#resident-twin-sample-note")).to_be_in_viewport(ratio=1)
    expect(dialog.locator("#resident-twin-settings")).to_be_hidden()
    expect(dialog.locator("#resident-twin-growth")).to_be_hidden()
    expect(dialog.locator("#resident-twin-sources input")).to_have_count(0)
    dialog.locator("#resident-twin-example").click()
    expect(page.locator('.messages[data-chat="village-demo-born-walk"]')).to_be_visible()
