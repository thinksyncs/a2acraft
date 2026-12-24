"""Play the diary with two synthetic chats and the local fake Codex backend.

From a checkout with npm dependencies and Python Playwright, run
python3 scripts/family_diary_check.py. CHROMIUM_PATH overrides the browser.
"""
import json
import os
from pathlib import Path
import runpy
import shutil

from playwright.sync_api import expect, sync_playwright

ux = runpy.run_path(str(Path(__file__).with_name("measure-desktop-ux.py")))
expect.set_options(timeout=15000)


def fixture(folder):
    chats = [
        {"id": "a", "characterName": "Yui", "title": "Books",
         "messages": [{"id": "aa", "role": "user", "text": "I work late. The library is closed."}]},
        {"id": "b", "characterName": "Ren", "title": "At the station",
         "messages": [{"id": "bb", "role": "user", "text": "There are unused lockers."}]}
    ]
    (folder / "conversations.json").write_text(json.dumps(chats))
    settings = folder / "control.json"
    settings.write_text(json.dumps({"autoComplete": True}))
    return {"A2ACRAFT_FIXTURE_CONTROL": str(settings)}


def run(page, origin, locale):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.emulate_media(reduced_motion="reduce")
    page.set_default_timeout(15000)

    def post(path, data):
        response = page.request.post(origin + "/api/" + path, headers={"X-Chat-UI": "1"}, data=data)
        assert response.ok, response.text()

    post("resident-twin/configure", {"enabled": False, "sourceIds": []})
    post("connect", {"allowCloud": True})
    page.goto(origin + "/?view=village", wait_until="domcontentloaded")
    page.locator("#village-resident-twin").click()
    area = page.locator("#resident-family")
    summary = area.locator("summary")
    expect(summary).to_have_text("交換日記と家族" if locale == "ja" else "Exchange diary & family")
    summary.press("Enter")
    field = lambda name: area.locator(f'[name="{name}"]')
    button = lambda action: area.locator(f'[data-family-action="{action}"]')

    def stage(expected):
        expect(area.locator("#family-page")).to_have_attribute("data-stage", expected)
        assert area.evaluate("e=>e.scrollWidth <= e.clientWidth + 1")
        assert not errors, errors

    def propose():
        field("parentA").select_option("a")
        expect(field("parentB").locator('[value="a"]')).to_have_js_property("disabled", True)
        field("parentB").select_option("b")
        field("promise").fill("Open a <b>library</b> after dark.")
        button("propose").press("Enter")
        stage("proposed")
        expect(area.locator("b")).to_have_count(0)
        expect(area.locator("article")).to_contain_text("<b>library</b>")

    stage("new")
    propose()
    button("decline").click()
    stage("new")
    propose()
    button("accept").click()
    stage("married")
    for word, strength, index in [("library", "research", 1), ("lockers", "design", 0)]:
        field("messageId").select_option(index=index)
        expect(area.locator("blockquote")).to_contain_text(word)
        field("focus").fill(word)
        field("skill").select_option(strength)
        button("write").click()
        expect(area.locator(".family-entry").last).to_contain_text(word)
    button("birth").click()
    stage("infant")
    expect(area.locator(".family-ink")).to_be_in_viewport(ratio=1)
    for word in ["library", "lockers"]:
        expect(area.locator(".family-ink")).to_contain_text(word)
    expect(area.locator(".family-swatch")).to_have_count(2)
    expect(button("grow")).to_have_count(0)
    expect(page.locator("#history-village")).to_have_attribute("data-family-homes", "1")
    child = next(chat for chat in page.request.get(origin + "/api/state").json()["conversations"]
                 if chat.get("familyOriginId"))

    def answer(text, action, **opts):
        post("send", {"id": child["id"], "text": text, "model": "fixture-model", **opts})
        page.wait_for_function("""async id => {
            const state=await (await fetch('/api/state')).json();
            return state.conversations.find(c=>c.id===id).status==='completed';
        }""", arg=child["id"])
        area.locator("#family-refresh").click()
        expect(button(action)).to_be_visible()

    answer("How would you design it?", "grow", allowImportedContext=True,
           importedContextVersion=child["migration"]["sourceDigest"])
    button("grow").click()
    stage("child")
    field("mentorId").select_option("b")
    field("lesson").fill("Shared a design.")
    button("learn").click()
    stage("youth")
    expect(button("complete")).to_have_count(0)
    answer("Try one on your own.", "complete")
    field("result").fill("Designed my own shelf.")
    button("complete").click()
    stage("adult")
    button("leave").press("Enter")
    stage("independent")
    expect(area.locator(".family-picture")).to_have_count(3)
    expect(area.locator(".family-record")).to_contain_text("Designed my own shelf.")
    expect(page.locator("#history-village")).to_have_attribute("data-family-homes", "2")
    button("visit").click()
    expect(page.locator("#birth-visit-return")).to_be_visible()
    assert not errors, errors


if __name__ == "__main__":
    with sync_playwright() as playwright:
        chromium = os.environ.get("CHROMIUM_PATH") or shutil.which("chromium")
        browser = playwright.chromium.launch(executable_path=chromium)
        for language, width in [("ja", 380), ("en", 1080)]:
            with ux["server"](ux["ROOT"], fixture) as (url, token), browser.new_context(
                locale=language, viewport={"width": width, "height": 800}
            ) as context:
                context.add_cookies([{"name": "chat_ui_session", "value": token, "url": url,
                                      "httpOnly": True, "sameSite": "Strict"}])
                context.add_init_script(ux["BRIDGE"])
                run(context.new_page(), url, language)
                print(f"Passed family diary in {language} at {width}px")
        browser.close()
