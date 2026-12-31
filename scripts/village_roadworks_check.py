"""Observe civic construction, then walk on the deck in the real village canvas."""
import json
import re

from playwright.sync_api import expect


def saved_chats(folder, chats):
    (folder / "conversations.json").write_text(json.dumps(chats, ensure_ascii=False), encoding="utf-8")
    return {}


def field_notes(topic, text):
    return {"id": topic, "title": topic, "messages": [{"id": topic + "-request", "role": "user", "text": text}]}


def road_fixture(folder):
    return saved_chats(folder, [field_notes("orchard-a", "orchard apple harvest irrigation blossom fruit orchard apple"),
                                field_notes("orchard-b", "orchard apple harvest irrigation blossom fruit orchard apple")])


def camera(page):
    return page.locator("#history-village").evaluate("el => [el.dataset.cameraX, el.dataset.cameraY, el.dataset.zoom]")


def marker(page):
    return page.locator("#village-roadworks").evaluate("""el => ({
        road: el.dataset.roadId, kind: el.dataset.kind, progress: Number(el.dataset.progress), label: el.innerText
    })""")


def frame_point(page, world):
    # Use the same 1000 × 640 district scale used for the user's pointer input.
    # Project a known world coordinate, then hit-test at real screen coordinates.
    return page.locator("#village-canvas").evaluate("""(canvas, [x,y]) => {
        const map = document.querySelector('#history-village').dataset, r = canvas.getBoundingClientRect();
        const scale = Math.min(r.width / 1000, r.height / 640) * +map.zoom;
        const clientX = r.left+r.width/2+(x-map.cameraX)*scale;
        const clientY = r.top+r.height/2+(y-map.cameraY)*scale;
        return {x:clientX, y:clientY, hit:document.elementFromPoint(clientX,clientY)?.id};
    }""", world)


def click_ground(page, world):
    p = frame_point(page, world)
    assert p["hit"] == "village-canvas", (world, camera(page), p)
    page.mouse.click(p["x"], p["y"])


def watched_change(page, previous, *, timeout=35000):
    page.wait_for_function("""before => {
        const el = document.querySelector('#village-roadworks'), d = el?.dataset;
        return el && !el.hidden && (d.kind !== before.kind || d.roadId !== before.road ||
            Number(d.progress) > before.progress);
    }""", arg=previous, timeout=timeout)
    return marker(page)


def capture(page, output, name):
    page.screenshot(path=output / (name + ".png"))
    return marker(page)


def backend_records(page, origin):
    state = page.request.get(origin + "/api/state").json()
    return {key: state[key] for key in ("conversations", "todos", "projects")}


def check_road(page, origin, output):
    output.mkdir(parents=True, exist_ok=True)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(origin + "/?desktop=1", wait_until="domcontentloaded")
    prompt = page.locator("#prompt")
    expect(prompt).to_be_focused()
    draft = "Unsaved orchard question"
    prompt.fill(draft)
    original_records = backend_records(page, origin)
    page.locator("#workspace-map-tab").click()
    button = page.locator("#village-roadworks")
    expect(button).to_be_visible()
    expect(button).to_have_attribute("data-kind", "road")
    expect(button).to_contain_text("Roadwork")
    expect(button).to_be_in_viewport(ratio=1)
    initial = marker(page)
    before_camera = camera(page)
    before_focus = page.evaluate("document.activeElement.id")
    second = watched_change(page, initial)
    assert camera(page) == before_camera
    assert page.evaluate("document.activeElement.id") == before_focus

    button.click()
    expect(button).to_have_attribute("aria-pressed", "true")
    assert camera(page) != before_camera
    # For this pair of real saved conversations the middle of the planned
    # orchard road crosses this clearing north of the winding village lane.
    # Sample the new carriageway away from the permanent lane and the workers.
    grass = [[352 + dx, -100 + dy] for dx in (-2, 0, 2) for dy in (-2, 0, 2)]
    bare_ground = page.evaluate(EARTH_OR_TIMBER_PIXELS, grass)
    assert bare_ground == 0, bare_ground
    partial = capture(page, output, "road-under-construction")
    assert partial["kind"] == "road" and 0 < partial["progress"] < 100, partial
    page.wait_for_function("before => +document.querySelector('#village-roadworks').dataset.progress >= before + 12",
                           arg=partial["progress"])
    before_reload = marker(page)
    button.click()
    expect(button).to_have_attribute("aria-pressed", "false")
    assert camera(page) == before_camera
    # Reload an unfinished job as a user would. The saved draft and the route must survive.
    page.reload(wait_until="domcontentloaded")
    if not button.is_visible():
        page.locator("#workspace-map-tab").click()
    expect(button).to_have_attribute("data-road-id", partial["road"])
    after_reload = marker(page)
    assert after_reload["progress"] >= partial["progress"], (before_reload, after_reload)
    expect(button).to_have_attribute("data-kind", "complete", timeout=90000)
    expect(button).to_contain_text("Open to traffic")
    final = marker(page)
    button.click()
    finished_ground = page.evaluate(EARTH_OR_TIMBER_PIXELS, grass)
    assert finished_ground >= 7, (bare_ground, finished_ground)
    page.screenshot(path=output / "road-finished.png")
    page.locator("#town-nav-chat").click()
    expect(prompt).to_have_value(draft)
    assert backend_records(page, origin) == original_records
    assert not errors, errors
    (output / "play.json").write_text(json.dumps(
        {"before": initial, "next": second, "whileFollowing": partial, "beforeReload": before_reload, "reopened": after_reload,
         "final": final, "roadPixelsInClearing":[bare_ground, finished_ground],
         "focusStayed": True, "cameraRestored": before_camera, "errors": errors},
        ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


EARTH_OR_TIMBER_PIXELS = """points => {
    const canvas = document.querySelector('#village-canvas'), rect = canvas.getBoundingClientRect();
    const d = document.querySelector('#history-village').dataset;
    const scale = Math.min(rect.width / 1000, rect.height / 640) * +d.zoom;
    const context = canvas.getContext('2d');
    return points.filter(([x,y]) => {
        const px = (rect.width / 2 + (x-d.cameraX)*scale) * canvas.width / rect.width;
        const py = (rect.height / 2 + (y-d.cameraY)*scale) * canvas.height / rect.height;
        const [red,green,blue] = context.getImageData(Math.floor(px),Math.floor(py),1,1).data;
        return red > green && red > blue + 30;
    }).length;
}"""


def check_bridge(page, origin, output):
    """Use the real flow and clock to test a river crossing in the populated sample."""
    output.mkdir(parents=True, exist_ok=True)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(origin + "/?demo=1&village=sample", wait_until="domcontentloaded")
    owner = page.locator("#history-village")
    button = page.locator("#village-roadworks")
    pause = page.locator("#village-motion")
    canvas = page.locator("#village-canvas")
    expect(button).to_be_visible()
    expect(owner).to_have_attribute("data-open-bridges", "0")
    expect(button).to_contain_text("現場を見る")
    button.click()
    expect(button).to_have_attribute("aria-pressed", "true")
    expect(button).to_have_attribute("data-kind", "bridge", timeout=90000)
    # Stop the workers so output capture and pointer accuracy are independent of
    # the frame rate. Clicking pause is a real user action, not a clock fixture.
    pause.click()
    expect(pause).to_have_attribute("aria-pressed", "true")
    expect(owner).to_have_attribute("data-open-bridges", "0")
    expect(button).to_contain_text("架橋中")
    underway = capture(page, output, "bridge-under-construction")
    # On this horizontal deck both banks have the same y. Read the actual river
    # geometry at that site to click water under the proposed deck centerline.
    site_camera = camera(page)
    probes = page.evaluate("""async y => {
        const {villageRiverSection} = await import('/world-terrain.js');
        const {left,right} = villageRiverSection(y);
        return Array.from({length:9},(_,i)=>[left+(right-left)*(i+1)/10,y+4]);
    }""", float(site_camera[1]))
    deck = [probes[4][0], float(site_camera[1])]
    # One pan leaves follow mode so the same point stays on-screen as timber
    # and rails go into place. Never drag/teleport the party for this test.
    canvas.press("ArrowUp")
    before_goal = owner.evaluate("el => [el.dataset.heroGoalX, el.dataset.heroGoalY]")
    click_ground(page, deck)
    assert owner.evaluate("el => [el.dataset.heroGoalX, el.dataset.heroGoalY]") == before_goal
    expect(owner).to_have_attribute("data-open-bridges", "0")
    page.screenshot(path=output / "closed-crossing.png")
    initial_planks = page.evaluate(EARTH_OR_TIMBER_PIXELS, probes)
    assert initial_planks < 5, initial_planks
    pause.click()
    page.wait_for_function("points => { const count = (" + EARTH_OR_TIMBER_PIXELS +
                           ")(points); return count >= 3 && count < points.length; }",
                           arg=probes, polling=80, timeout=30000)
    pause.click()
    partial_planks = page.evaluate(EARTH_OR_TIMBER_PIXELS, probes)
    expect(owner).to_have_attribute("data-open-bridges", "0")
    assert 0 < partial_planks < len(probes), partial_planks
    page.screenshot(path=output / "partial-timber-deck.png")
    pause.click()
    expect(owner).to_have_attribute("data-open-bridges", re.compile(r"^[1-9]\d*$"), timeout=90000)
    finished_planks = page.evaluate(EARTH_OR_TIMBER_PIXELS, probes)
    assert finished_planks > partial_planks, (partial_planks, finished_planks)
    page.screenshot(path=output / "bridge-in-service.png")
    # Reduced motion resolves ordinary party travel immediately, after the real
    # bridge has already opened. A rejected click cannot move the leader here.
    page.emulate_media(reduced_motion="reduce")
    click_ground(page, deck)
    page.wait_for_function("""([x,y]) => {
        const d = document.querySelector('#history-village').dataset;
        return d.heroGoalX != null && Math.hypot(x-d.heroGoalX,y-d.heroGoalY)<3 &&
            Math.hypot(x-d.heroX,y-d.heroY)<3;
    }""", arg=deck, timeout=15000)
    arrival = owner.evaluate("el => [el.dataset.heroX, el.dataset.heroY]")
    page.screenshot(path=output / "party-on-open-bridge.png")
    # Return to the village a second time to verify the open crossing persists.
    page.reload(wait_until="domcontentloaded")
    expect(owner).to_have_attribute("data-open-bridges", re.compile(r"^[1-9]\d*$"), timeout=45000)
    assert not errors, errors
    (output / "play.json").write_text(json.dumps(
        {"road": underway, "cameraAtWorksite":site_camera, "deckCenter":deck, "goalBeforeOpening":before_goal,
         "arrival":arrival, "timberPixelsAcrossRiver":[initial_planks, partial_planks, finished_planks],
         "openBridgesAfterReload":int(owner.get_attribute("data-open-bridges")),
         "clock":"real time; reduced-motion instant party travel after opening", "errors":errors},
        ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
