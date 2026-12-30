"""Measure the first desktop chat → sample village → chat round trip.

From an npm-installed checkout, run python scripts/measure-desktop-ux.py --output /tmp/ux.
Requires Python Playwright and Chromium (optionally set CHROMIUM_PATH). Use --root
to measure another checkout with the same instrument. Add --check to enforce the
first-use interaction budgets in CI. Output is JSON plus screenshots.
"""
import argparse
from contextlib import contextmanager
from functools import partial
import json
import math
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import tempfile

from playwright.sync_api import expect, sync_playwright

from conversation_history_check import check_conversation_history, history_fixture
from inclusive_dialogue_check import check_dialogue_settings, dialogue_fixture
from inclusive_text_check import check_large_text, large_text_fixture
from parallel_workspace_check import parallel_workspace_fixture
from project_pr_check import check_project_pr, project_pr_fixture
from project_cloud_check import check_project_cloud, project_cloud_fixture
from resident_switch_check import check_resident_switch, switch_fixture
from resident_birth_check import birth_fixture, check_resident_birth
from village_agent_exchange_check import village_agent_exchange_fixture
from village_conversation_density_check import check_density, density_fixture
from village_life_check import check_village_life, village_life_fixture
from village_roadworks_check import check_bridge, check_road, road_fixture
from village_work_check import check_handoff_refresh, check_village_work, handoff_refresh_fixture, work_fixture
from work_village_check import WorkVillageCheck, restored_village, check_restored_village
from workspace_language_check import check_workspace_language


# Rendering the full sample map can take several seconds on software-rendered CI.
expect.set_options(timeout=45000)
ROOT = Path(__file__).resolve().parents[1]
MODEL = "a2acraft-builtin:qwen2.5-0.5b"
# Model availability and native persisted window state are fixtures. All screens,
# sample data, navigation, and the desktop-session backend come from the checkout.
BRIDGE = """window.desktop = {
    isTauri: true, platform: 'darwin', version: 'fixture', getSettings: async () => ({}),
    getUiState: async () => JSON.parse(sessionStorage.getItem('ux-draft') || '{}'),
    saveUiState: async state => sessionStorage.setItem('ux-draft', JSON.stringify(state)),
    getMapState: async ({demo}) => ({version: 1, items: JSON.parse(sessionStorage.getItem('ux-map-' + demo) || '{}')}),
    saveMapState: async ({demo, items}) => sessionStorage.setItem('ux-map-' + demo, JSON.stringify(items)),
    setLocale: async () => {}, onBeforeClose: () => {}
};
document.addEventListener('click', event => {
    if (!event.isTrusted || event.detail === 0) return;
    const clicks = JSON.parse(sessionStorage.getItem('ux-clicks') || '[]');
    clicks.push({x: event.clientX, y: event.clientY, target: event.target.closest('a,button')?.id});
    sessionStorage.setItem('ux-clicks', JSON.stringify(clicks));
}, true);"""
# Include the visible portion of a partially clipped control. For nested actions
# attribute a hit to its nearest control, not to a containing panel as well.
VISIBLE_ACTIONS = """() => {
    const selector = 'a[href],button,input:not([type=hidden]),select,textarea,summary,canvas[tabindex],[role=button],[role=tab],[role=link],[contenteditable=true]';
    return Array.from(document.querySelectorAll(selector)).filter(el => {
        if (el.matches(':disabled') || el.closest('[inert],[aria-disabled=true]') ||
            !el.checkVisibility({checkOpacity:true, checkVisibilityCSS:true})) return false;
        const rect = el.getBoundingClientRect();
        const left = Math.max(0, rect.left), top = Math.max(0, rect.top);
        const width = Math.min(innerWidth, rect.right) - left, height = Math.min(innerHeight, rect.bottom) - top;
        if (width <= 0 || height <= 0) return false;
        return [.5,.1,.9].some(x => [.5,.1,.9].some(y =>
            document.elementFromPoint(left + x * width, top + y * height)?.closest(selector) === el));
    }).map(el => el.id || el.getAttribute('aria-label') || el.getAttribute('title') ||
                 el.innerText?.trim().slice(0, 70) || el.tagName);
}"""


@contextmanager
def server(root, prepare=None, preload=None):
    with tempfile.TemporaryDirectory() as tmp:
        token = secrets.token_hex(32)
        env = dict(os.environ, PORT="0", CHAT_UI_DESKTOP="1", CHAT_UI_SESSION_TOKEN=token,
                   CHAT_UI_DATA_DIR=tmp, CODEX_BIN=str(root / "test/fake-codex.mjs"))
        if prepare:
            env.update(prepare(Path(tmp)))
        init = ["--import", str(root / preload)] if preload else []
        process = subprocess.Popen(["node", *init, "server.mjs"], cwd=root, env=env, text=True,
                                   stdout=subprocess.PIPE)
        try:
            for line in process.stdout:
                match = re.search(r"http://127\.0\.0\.1:\d+", line)
                if match:
                    yield match.group(), token
                    return
            raise RuntimeError(f"Server exited before startup (code {process.wait()})")
        finally:
            process.terminate()
            process.wait(timeout=10)


def click_target(page, selector):
    target = page.locator(selector)
    expect(target).to_be_visible()
    rect = target.bounding_box()
    center = [rect["x"] + rect["width"] / 2, rect["y"] + rect["height"] / 2]
    assert target.evaluate("(el,[x,y]) => el.contains(document.elementFromPoint(x,y))", center), selector
    page.mouse.click(*center)
    return {"center": center, "size": [rect["width"], rect["height"]]}


def tabs_to(page, selector, key):
    # Native keyboard events also catch panel/document focus traps.
    for presses in range(61):
        if page.locator(selector).evaluate("el => el === document.activeElement"):
            return presses
        page.keyboard.press(key)
    raise AssertionError(f"Could not reach {selector} with {key}")


def snapshot(page, output, name):
    # CSS backgrounds can still be decoding after the prompt has received focus.
    page.evaluate(r"""async () => {
        await document.fonts.ready;
        const chat = document.querySelector('#chat-view');
        if (chat?.checkVisibility()) {
            const css = getComputedStyle(chat).backgroundImage;
            for (const match of css.matchAll(/url\("([^"]+)"\)/g)) {
                const image = new Image();
                image.src = match[1];
                await image.decode();
            }
        }
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    }""")
    page.screenshot(path=output / (name + ".png"))
    return {"visible_actions": page.evaluate(VISIBLE_ACTIONS),
            "focus": page.evaluate("document.activeElement.id"),
            "page_scroll": page.evaluate("[window.scrollX,window.scrollY]")}


def exercise(browser, root, output, width, height, locale):
    output.mkdir(parents=True, exist_ok=True)
    with server(root) as (origin, token), browser.new_context(
        viewport={"width": width, "height": height}, locale=locale
    ) as context:
        context.add_cookies([{"name": "chat_ui_session", "value": token, "url": origin,
                              "httpOnly": True, "sameSite": "Strict"}])
        context.add_init_script(BRIDGE)
        context.route("**/api/local/models", lambda route: route.fulfill(json={
            "models": [{"name": MODEL, "label": "Qwen2.5 0.5B（内蔵）"}], "selectedModel": MODEL
        }))
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(origin + "/?desktop=1", wait_until="domcontentloaded")
        prompt = page.locator("#prompt")
        expect(prompt).to_be_focused()
        expect(page.locator("#local-chat-model")).to_have_value(MODEL)
        result = {"viewport": [width, height], "locale": locale,
                  "chat": snapshot(page, output, "chat")}
        original_chat = page.locator("#mobile-chat").input_value()
        # Type into the initially focused field, without adding a mouse click.
        draft = "UX sample"
        page.keyboard.type(draft)
        open_target = click_target(page, "#chat-try-sample")
        expect(page.locator("#village-population")).to_have_text(re.compile(r"^[1-9]\d+$"))
        result["sample"] = snapshot(page, output, "sample")
        back_target = click_target(page, "#village-preview-return")
        expect(prompt).to_have_value(draft)
        expect(prompt).to_be_focused()
        assert original_chat and page.locator("#mobile-chat").input_value() == original_chat
        expect(page.locator("#local-chat-model")).to_have_value(MODEL)
        result["restored"] = snapshot(page, output, "restored")
        clicks = page.evaluate("JSON.parse(sessionStorage.getItem('ux-clicks'))")
        assert [click["target"] for click in clicks] == ["chat-try-sample", "village-preview-return"]
        result.update(targets=[open_target, back_target], clicks=len(clicks),
                      center_distance_px=round(math.dist(open_target["center"], back_target["center"]), 1))
        assert all(result[s]["page_scroll"] == [0, 0] for s in ("chat", "sample", "restored"))

        # Repeat using only the keyboard, starting at the restored draft.
        to_sample = tabs_to(page, "#chat-try-sample", "Shift+Tab")
        page.keyboard.press("Enter")
        expect(page.locator("#village-population")).to_have_text(re.compile(r"^[1-9]\d+$"))
        expect(page.locator("#village-title")).to_be_focused()
        to_chat = tabs_to(page, "#village-preview-return", "Tab")
        page.keyboard.press("Enter")
        expect(prompt).to_be_focused()
        expect(prompt).to_have_value(draft)
        result["keyboard"] = {"shift_tabs_from_prompt_to_sample": to_sample,
                              "tabs_from_village_title_to_return": to_chat}
        assert not errors, errors
        return result


def check_reply_controls(page, origin, output):
    """Switch providers using the fixture account. Fail on any attempted send."""
    output.mkdir(parents=True, exist_ok=True)
    page.emulate_media(reduced_motion="reduce")
    page.route("**/api/local/models", lambda route: route.fulfill(json={
        "models": [{"name": MODEL, "label": "Qwen2.5 0.5B"}], "selectedModel": MODEL
    }))
    for path in ("send", "local/send", "responses/send", "login", "terminal/start"):
        page.route("**/api/" + path, lambda route: route.abort())
    requests, errors = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda req: requests.append(req.url.split("/api/")[-1].split("?")[0])
            if req.method == "POST" and "/api/" in req.url else None)
    page.goto(origin + "/?desktop=1")
    prompt = page.locator("#prompt")
    expect(prompt).to_be_focused()
    expect(page.locator("#local-chat-model")).to_have_value(MODEL)
    english = page.evaluate("document.documentElement.lang.startsWith('en')")
    welcome = page.locator('.empty[data-welcome="true"] small')
    local = "Chat privately" if english else "端末内 AI"
    expect(welcome).to_contain_text(local)
    expect(page.locator("#reply-cost")).to_have_text("No AI fees" if english else "AI 利用料なし")
    for selector in ("#reply-device", "#reply-cost", "#chat-open-history", "#chat-chatgpt-login", "#prompt"):
        expect(page.locator(selector)).to_be_in_viewport(ratio=1)
    title = page.locator('.empty[data-welcome="true"] p')
    expect(title).to_have_text("What’s on your mind?" if english else "今日は何を進めますか？")
    snapshot(page, output, "local")
    # A heading can have text and a box but paint no glyphs without a CJK font.
    painted = title.screenshot(animations="disabled")
    blank = title.screenshot(animations="disabled", style="""
        #chat-view .empty[data-welcome=true] p {
            color: transparent !important;
            text-shadow: none !important;
        }
    """)
    assert painted != blank, "Welcome heading rendered without visible text"
    page.locator("#chat-open-history").click()
    expect(page.locator("#history-dialog")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator("#history-dialog")).to_be_hidden()

    draft = "Draft\n確認用\nThree"
    prompt.fill(draft)
    assert prompt.evaluate("el => el.clientHeight >= el.scrollHeight - 1")
    login = page.locator("#chat-chatgpt-login")
    login.click()
    expect(page.locator("#inline-cloud-choice-cancel")).to_be_focused()
    page.keyboard.press("Escape")
    expect(login).to_be_focused()
    expect(prompt).to_have_value(draft)
    assert "connect" not in requests
    login.click()
    page.locator("#inline-cloud-choice-accept").click()
    expect(page.locator("#codex-allowance")).to_have_text(
        "Uses your ChatGPT allowance" if english else "ChatGPT の利用枠を使用")
    expect(page.locator("#chat-try-sample")).to_be_hidden()
    expect(welcome).to_contain_text("Ask Codex" if english else "Codex に相談")
    expect(page.locator("#restore-draft-text")).to_be_visible()
    expect(prompt).to_have_value("")
    page.locator("#restore-draft-text").click()
    expect(prompt).to_have_value(draft)
    expect(prompt).to_be_focused()
    scope = page.locator("#chat-scope")
    expect(scope).to_have_attribute("data-work", "false")
    expect(scope).to_be_in_viewport(ratio=1)
    snapshot(page, output, "online")
    scope.click()
    expect(page.locator("#royal-back")).to_be_focused()
    page.keyboard.press("Escape")
    expect(scope).to_be_focused()
    assert "castle/permit" not in requests
    scope.click()
    page.locator("#royal-confirm").click()
    expect(scope).to_have_attribute("data-work", "true")
    expect(welcome).to_contain_text("dedicated folder" if english else "専用フォルダ")
    scope.click()
    page.locator("#royal-confirm").click()
    expect(scope).to_have_attribute("data-work", "false")
    page.locator("#chat-switch-local").click()
    expect(welcome).to_contain_text(local)
    expect(page.locator("#reply-cost")).to_be_visible()
    expect(prompt).to_have_value(draft)
    expect(prompt).to_be_focused()
    assert requests.count("connect") == 1 and requests.count("local-mode") == 1
    assert requests.count("castle/permit") == 1 and requests.count("conversation-mode") == 2
    # Offer all providers from the same summary. Cancelling a paid switch preserves the draft.
    picker = page.locator("#reply-provider")
    expect(picker).to_be_hidden()
    page.locator("#local-chat-settings > summary").click()
    expect(picker).to_be_visible()
    picker.select_option("responses")
    expect(page.locator("#cloud-choice-cancel")).to_be_focused()
    page.keyboard.press("Escape")
    expect(picker).to_have_value("local")
    expect(picker).to_be_focused()
    expect(prompt).to_have_value(draft)
    assert "responses/mode" not in requests
    assert not set(requests).intersection({"send", "local/send", "responses/send", "terminal/start", "login"})
    assert not errors, errors


def api_world_fixture(folder):
    chats = [
        {"id": "openai-orchard", "title": "Orchard notes", "characterName": "Iris", "status": "idle",
         "messages": [{"id": "orchard-note", "role": "user", "text": "Plan the orchard harvest."}]},
        {"id": "gemini-harbor", "title": "Harbor notes", "characterName": "Rowan", "status": "idle",
         "messages": [{"id": "harbor-note", "role": "user", "text": "Plan the harbor visit."}]},
    ]
    (folder / "conversations.json").write_text(json.dumps(chats), encoding="utf-8")
    return {"A2ACRAFT_OPENAI_API_KEY": "sk-synthetic-mode-selection",
            "A2ACRAFT_GEMINI_API_KEY": "synthetic-mode-selection"}


def check_api_providers_share_village(page, origin, output):
    """Exercise the normal app and local server with synthetic API responses."""
    output.mkdir(parents=True, exist_ok=True)
    page.goto(origin + "/?desktop=1&view=chat")
    prompt = page.locator("#prompt")
    expect(prompt).to_be_focused()
    chooser = page.locator("#mobile-chat")
    picker = page.locator("#reply-provider")
    summary = page.locator("#local-chat-settings > summary")

    def open_chat(chat_id):
        expect(chooser.locator('option[value="' + chat_id + '"]')).to_have_count(1)
        if chooser.input_value() != chat_id:
            page.locator("#chat-actions > summary").click()
            expect(chooser).to_be_visible()
            chooser.select_option(chat_id)
        expect(chooser).to_have_value(chat_id)
        expect(prompt).to_be_focused()

    def select_provider(provider, chat_id):
        if not picker.is_visible():
            summary.click()
        picker.select_option(provider)
        expect(page.locator("#cloud-choice-cancel")).to_be_focused()
        with page.expect_response(lambda response: response.url.endswith("/api/" + provider + "/mode")) as finished:
            page.locator("#cloud-choice-accept").click()
        response = finished.value
        assert response.ok, response.status
        chat = response.json()
        assert (chat["id"], chat["apiProvider"]) == (chat_id, provider)
        expect(picker).to_have_value(provider)

    open_chat("openai-orchard")
    prompt.fill("Orchard draft")
    select_provider("responses", "openai-orchard")
    expect(prompt).to_have_value("Orchard draft")
    open_chat("gemini-harbor")
    prompt.fill("Harbor draft")
    select_provider("gemini", "gemini-harbor")
    open_chat("openai-orchard")
    expect(picker).to_have_value("responses")
    expect(prompt).to_have_value("Orchard draft")
    open_chat("gemini-harbor")
    expect(picker).to_have_value("gemini")
    expect(prompt).to_have_value("Harbor draft")

    with page.expect_response(lambda response: response.url.endswith("/api/gemini/send")) as gemini:
        page.locator("#send-btn").click()
    assert gemini.value.ok, gemini.value.status
    expect(page.locator("#grid")).to_contain_text("Gemini fixture reply")
    expect(page.locator("#grid")).not_to_contain_text("OpenAI fixture reply")
    open_chat("openai-orchard")
    with page.expect_response(lambda response: response.url.endswith("/api/responses/send")) as openai:
        page.locator("#send-btn").click()
    assert openai.value.ok, openai.value.status
    expect(page.locator("#grid")).to_contain_text("OpenAI fixture reply")

    page.locator("#workspace-map-tab").click()
    expect(page.locator("#village-population")).to_have_text("2")
    snapshot(page, output, "api-residents")
    page.goto(origin + "/?desktop=1&view=chat")
    expect(prompt).to_be_focused()
    open_chat("openai-orchard")
    expect(picker).to_have_value("responses")
    open_chat("gemini-harbor")
    expect(picker).to_have_value("gemini")


def check_castle_permissions(page, origin, output):
    """Use only a fresh local chat. Never launch a shell or submit a prompt."""
    output.mkdir(parents=True, exist_ok=True)
    page.emulate_media(reduced_motion="reduce")
    page.route("**/api/local/models", lambda route: route.fulfill(json={
        "models": [{"name": MODEL, "label": "Qwen2.5 0.5B"}], "selectedModel": MODEL
    }))
    page.route("**/api/terminal/start", lambda route: route.abort())
    requests = []
    page.on("request", lambda req: requests.append(req.url.split("/api/")[-1])
            if req.method == "POST" and "/api/" in req.url else None)
    page.goto(origin + "/?desktop=1")
    expect(page.locator("#prompt")).to_be_focused()
    chat_id = page.locator("#mobile-chat").input_value()
    assert chat_id
    page.locator("#chat-navigation").click()
    page.locator('#workspace-menu [data-view="castle"]').click()
    audience = page.locator("#royal-permissions")
    visit = page.locator("#castle-permissions")
    confirm = page.locator("#royal-confirm")
    visit.click()
    expect(audience).to_be_visible()
    expect(page.locator("#royal-chat")).to_have_value(chat_id)
    expect(page.locator("#royal-back")).to_be_focused()
    assert audience.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    assert page.locator("#royal-chat").evaluate("el => el.clientWidth >= el.parentElement.clientWidth - 4")
    page.screenshot(path=output / "request.png")
    page.keyboard.press("Escape")
    expect(audience).to_be_hidden()
    assert "castle/permit" not in requests and "conversation-mode" not in requests

    visit.click()
    confirm.click()
    expect(audience).to_be_hidden()
    visit.click()
    expect(confirm).to_have_class(re.compile("destructive"))
    page.screenshot(path=output / "granted.png")
    confirm.click()
    expect(audience).to_be_hidden()
    visit.click()
    expect(confirm).not_to_have_class(re.compile("destructive"))
    audience.locator('[data-tool="terminal"]').click()
    expect(page.locator("#royal-terminal")).to_be_visible()
    page.screenshot(path=output / "terminal.png")
    page.locator("#royal-back").click()
    assert requests.count("castle/permit") == 1 and requests.count("conversation-mode") == 2
    assert not set(requests).intersection({"send", "local/send", "terminal/start", "connect"})


def check_fixture(browser, root, output, seed, test, *, width=1024, height=646, locale="ja-JP", preload=None):
    with server(root, prepare=seed, preload=preload) as (origin, token), browser.new_context(
        viewport={"width": width, "height": height}, locale=locale
    ) as context:
        context.add_cookies([{"name": "chat_ui_session", "value": token, "url": origin}])
        context.add_init_script(BRIDGE)
        test(context.new_page(), origin, output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    results = []
    with sync_playwright() as pw:
        chromium = os.environ.get("CHROMIUM_PATH") or shutil.which("chromium")
        with pw.chromium.launch(executable_path=chromium) as browser:
            for width, height, locale in [(1024, 646, "ja-JP"), (1280, 800, "en-US")]:
                results.append(exercise(browser, args.root.resolve(), args.output / locale,
                                        width, height, locale))
            if args.check:
                for width, locale in [(390, "ja-JP"), (1024, "en-US")]:
                    check_fixture(browser, args.root.resolve(), args.output / ("castle-" + locale),
                                  None, check_castle_permissions, width=width, height=844, locale=locale)
                for width, locale in [(390, "ja-JP"), (1024, "ja-JP"), (390, "en-US"), (1024, "en-US")]:
                    check_fixture(browser, args.root.resolve(), args.output / f"reply-{locale}-{width}",
                                  None, check_reply_controls, width=width, height=844, locale=locale)
                for width, locale in [(390, "ja-JP"), (1024, "en-US")]:
                    trial = WorkVillageCheck()
                    check_fixture(browser, args.root.resolve(), args.output / f"work-village-{locale}",
                                  trial.prepare, trial.check, width=width, height=844, locale=locale)
                check_fixture(browser, args.root.resolve(), args.output / "work-village-restored",
                              partial(restored_village, work_fixture), check_restored_village,
                              width=1024, height=646)
                for seed, test, name in [(switch_fixture, check_resident_switch, "resident-switch"),
                                          (history_fixture, check_conversation_history, "conversation-history"),
                                          (work_fixture, check_village_work, "village-work"),
                                          (handoff_refresh_fixture, check_handoff_refresh, "village-handoff-refresh"),
                                          (project_pr_fixture, check_project_pr, "project-pr"),
                                          (project_cloud_fixture, check_project_cloud, "project-cloud")]:
                    check_fixture(browser, args.root.resolve(), args.output / name, seed, test)
                check_fixture(browser, args.root.resolve(), args.output / "api-residents",
                              api_world_fixture, check_api_providers_share_village, width=390, height=844,
                              locale="en-US", preload="test/fixtures/api-provider-transport.mjs")
                check_fixture(browser, args.root.resolve(), args.output / "resident-birth",
                              birth_fixture, check_resident_birth, width=390, height=844, locale="ja-JP")
                check_fixture(browser, args.root.resolve(), args.output / "resident-switch-en-narrow",
                              switch_fixture, check_resident_switch, width=390, height=844, locale="en-US")
                check_fixture(browser, args.root.resolve(), args.output / "large-text",
                              large_text_fixture, check_large_text, width=390, height=844, locale="ja-JP")
                check_fixture(browser, args.root.resolve(), args.output / "dialogue-settings",
                              dialogue_fixture, check_dialogue_settings, width=640, height=480, locale="en-US")
                check_fixture(browser, args.root.resolve(), args.output / "parallel-workspace",
                              *parallel_workspace_fixture(), width=390, height=844, locale="ja-JP")
                check_fixture(browser, args.root.resolve(), args.output / "village-agent-exchanges",
                              *village_agent_exchange_fixture(args.root.resolve()), width=390, height=844, locale="ja-JP")
                for width, locale in [(390, "ja-JP"), (1024, "en-US")]:
                    check_fixture(browser, args.root.resolve(), args.output / ("nearby-conversations-" + locale),
                                  density_fixture, check_density, width=width, height=844, locale=locale)
                check_fixture(browser, args.root.resolve(), args.output / "village-construction-road",
                              road_fixture, check_road, width=1024, height=844, locale="en-US")
                check_fixture(browser, args.root.resolve(), args.output / "village-construction-bridge",
                              None, check_bridge, width=1024, height=844, locale="ja-JP")
                for mode, seed, width, locale in [("empty", None, 1024, "ja-JP"),
                                                  ("saved", village_life_fixture, 390, "en-US"),
                                                  ("sample", None, 390, "ja-JP")]:
                    check_fixture(browser, args.root.resolve(), args.output / f"village-life-{mode}",
                                  seed, partial(check_village_life, mode=mode), width=width, height=844, locale=locale)
                for width, locale in [(390, "ja-JP"), (1280, "en-US"), (320, "fr-CA")]:
                    check_fixture(browser, args.root.resolve(), args.output / f"workspace-language-{locale}",
                                  None, check_workspace_language, width=width, height=844, locale=locale)
    output = json.dumps(results, ensure_ascii=False, indent=2) + "\n"
    (args.output / "metrics.json").write_text(output, encoding="utf-8")
    print(output)
    if args.check:
        for result in results:
            # Keep a margin for system fonts and subpixel layout in Chrome CI.
            assert len(result["chat"]["visible_actions"]) <= 13, result["chat"]
            assert result["center_distance_px"] <= result["viewport"][1] * 0.43, result["targets"]
            assert all(min(target["size"]) >= 44 for target in result["targets"]), result["targets"]
            assert result["keyboard"]["shift_tabs_from_prompt_to_sample"] <= 2, result["keyboard"]
            assert result["keyboard"]["tabs_from_village_title_to_return"] <= 1, result["keyboard"]
        subprocess.run([sys.executable, str(args.root / "site/try/test_nearby.py"),
                        "--output", str(args.output / "nearby-public")], check=True)
