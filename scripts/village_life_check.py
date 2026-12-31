"""Play the village square without input, then visit the two performers and return."""
import base64
import json
import re

from playwright.sync_api import expect


def square_pixels(page):
    # Read the central part of the actual map after the camera has reached the
    # square. The card's animated miniature lives on a separate canvas.
    return page.locator("#village-canvas").evaluate("""map => {
        const crop = document.createElement('canvas');
        crop.width = Math.min(160, map.width); crop.height = Math.min(100, map.height);
        crop.getContext('2d').drawImage(map, (map.width - crop.width) / 2,
            (map.height - crop.height) / 2, crop.width, crop.height, 0, 0, crop.width, crop.height);
        return crop.toDataURL('image/png').split(',')[1];
    }""")


def village_life_fixture(folder):
    saved = [{"id": "forest-journal", "title": "Forest notes", "characterName": "Robin",
              "messages": [{"id": "trail", "role": "user", "text": "Which trail passes the lake?"}]}]
    (folder / "conversations.json").write_text(json.dumps(saved), encoding="utf-8")
    return {}


def check_village_life(page, origin, output, *, mode):
    output.mkdir(parents=True, exist_ok=True)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.emulate_media(reduced_motion="no-preference")
    if mode == "sample":
        page.goto(origin + "/?demo=1&village=sample", wait_until="domcontentloaded")
    else:
        page.goto(origin + "/?desktop=1", wait_until="domcontentloaded")
        page.locator("#workspace-map-tab").click()
    owner = page.locator("#history-village")
    card = page.locator("#village-life")
    action = page.locator("#village-life-focus")
    caption = page.locator("#village-life-caption")
    pause = page.locator("#village-motion")
    expect(card).to_be_visible()
    expect(caption).to_be_in_viewport(ratio=1)
    population = page.locator("#village-population")
    if mode == "empty":
        expect(population).to_have_text("0")
    elif mode == "saved":
        expect(population).to_have_text("1")
    else:
        expect(population).to_have_text(re.compile(r"^[1-9]\d+$"))

    ja = page.locator("html").get_attribute("lang") == "ja"
    expect(caption).to_contain_text(re.compile(r"ミナ|レン|二人" if ja else r"\b(Mina|Ren|They|The two)\b"))
    expect(action).to_have_accessible_name("広場を見る" if ja else "Show square")
    expect(action).to_be_in_viewport(ratio=1)
    bounds = action.bounding_box()
    layout_size = action.evaluate("el => Math.min(el.offsetWidth, el.offsetHeight)")
    # A 44px layout box can project to 43.99998 in Chromium's viewport.
    assert layout_size >= 44 and min(bounds["width"], bounds["height"]) >= 44 - 0.01, bounds
    assert action.evaluate("""el => { const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }""")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")

    # Observe the rendered caption. Waiting for the UI to change also exercises
    # the real animation loop on a slow CI runner without advancing a fake clock.
    camera = lambda: owner.evaluate("el => [el.dataset.cameraX, el.dataset.cameraY, el.dataset.zoom]")
    state = lambda: (card.get_attribute("data-story"), card.get_attribute("data-phase"), caption.inner_text())
    clicks = lambda: page.evaluate("JSON.parse(sessionStorage.getItem('ux-clicks') || '[]').length")
    observation_clicks = clicks()
    before_camera = camera()
    before_focus = page.evaluate("document.activeElement.id")
    if mode == "saved":
        start_records = page.request.get(origin + "/api/state").json()
    rows = [state()]
    assert rows[0][0] and rows[0][2]
    page.screenshot(path=output / "arrival.png")
    for _ in range(9 if mode == "empty" else 1):
        expect(caption).not_to_have_text(rows[-1][2], timeout=35000)
        rows.append(state())
        if mode == "empty" and len({row[0] for row in rows}) == 3:
            break
    if mode == "empty":
        assert len({row[0] for row in rows}) == 3, rows
    assert all(a[:2] != b[:2] and a[2] != b[2] for a, b in zip(rows, rows[1:])), rows
    assert clicks() == observation_clicks
    assert page.evaluate("document.activeElement.id") == before_focus
    assert camera() == before_camera
    expect(action).to_have_attribute("aria-pressed", "false")

    action.click()
    expect(action).to_have_attribute("aria-pressed", "true")
    expect(action).to_have_accessible_name("地図に戻る" if ja else "Back to map")
    page.wait_for_function("""old => {
        const d = document.querySelector('#history-village').dataset;
        return [d.cameraX, d.cameraY, d.zoom].some((v, i) => v !== old[i]);
    }""", arg=before_camera)
    page.screenshot(path=output / "square.png")
    before_pixels = square_pixels(page)
    previous_caption = caption.inner_text()
    expect(caption).not_to_have_text(previous_caption, timeout=35000)
    after_pixels = square_pixels(page)
    assert before_pixels != after_pixels, "The square stayed visually static between beats"
    for label, pixels in [("before", before_pixels), ("after", after_pixels)]:
        (output / f"map-detail-{label}.png").write_bytes(base64.b64decode(pixels))
    action.click()
    expect(action).to_have_attribute("aria-pressed", "false")
    page.wait_for_function("""old => {
        const d = document.querySelector('#history-village').dataset;
        return [d.cameraX, d.cameraY, d.zoom].every((v, i) => v === old[i]);
    }""", arg=before_camera)
    assert clicks() == observation_clicks + 2

    if mode == "saved":
        pause.click()
        expect(pause).to_have_attribute("aria-pressed", "true")
        frozen = state()
        page.wait_for_timeout(6000)  # Longer than one complete five-second beat.
        assert state() == frozen
        pause.click()
        expect(caption).not_to_have_text(frozen[2], timeout=35000)
        page.emulate_media(reduced_motion="reduce")
        expect(pause).to_be_disabled()
        quiet = state()
        page.wait_for_timeout(6000)
        assert state() == quiet
        snapshot = page.request.get(origin + "/api/state").json()
        assert [c["id"] for c in start_records["conversations"] if c["messages"]] == ["forest-journal"]
        for key in ("conversations", "todos", "projects"):
            assert snapshot[key] == start_records[key], f"Village life changed saved {key}"
    if mode == "sample":
        # Exercise the real modal, not the synthetic API. Both topics start split.
        prayers = page.locator("#village-council")
        summary = prayers.locator(".prayer-summary")
        dialog = prayers.locator("dialog")
        expect(summary).to_contain_text("信仰 2人" if ja else "2 believers")
        summary.click()
        expect(dialog).to_be_visible()
        expect(dialog.locator("details")).to_have_count(3)
        dialog.locator("summary").first.click()
        expect(dialog.locator("details").first.locator("li")).to_have_count(2)
        assert dialog.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        page.screenshot(path=output / "prayers.png")
        note = dialog.locator(".resident-petition")
        expect(note).to_contain_text("リン" if ja else "Rin")
        note.get_by_role("button", name="見本で4件進める" if ja else "Simulate 4 more voices").click()
        expect(note).to_contain_text("4件以上" if ja else "4+")
        expect(summary).not_to_contain_text("信仰 2人" if ja else "2 believers")
        page.screenshot(path=output / "waiting.png")
        note.get_by_role("button", name="願いを聞いたと伝える" if ja else "Acknowledge the prayer").click()
        expect(note).to_contain_text("4件以上" if ja else "4+")
        expect(summary).to_contain_text("信仰 2人" if ja else "2 believers")
        expect(summary).to_contain_text("対立 2件" if ja else "2 in dispute")
        expect(dialog).not_to_contain_text("見本で4件進める" if ja else "Simulate 4 more voices")
        assert dialog.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        page.screenshot(path=output / "heard.png")
        dialog.get_by_role("button", name="奇跡で泉を湧かす" if ja else "Create a spring").click()
        expect(summary).to_contain_text("広場の泉" if ja else "Spring")
        dialog.get_by_role("button", name="見守る" if ja else "Watch").click()
        summary.click()
        dialog.get_by_role("button", name="仲裁する" if ja else "Mediate").click()
        dialog.get_by_role("button", name="見守る" if ja else "Watch").click()
        expect(summary).to_contain_text("休戦中" if ja else "Truce")
        expect(summary).not_to_contain_text("対立" if ja else "in dispute")
        page.screenshot(path=output / "spring.png")
    assert not errors, errors
    evidence = {"mode": mode, "locale": page.locator("html").get_attribute("lang"), "events": rows,
                "arrivalFocus": before_focus, "camera": before_camera, "observationClicks": 0,
                "visitAndReturnClicks": 2, "targetBounds": bounds, "pageErrors": errors}
    (output / "play.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
