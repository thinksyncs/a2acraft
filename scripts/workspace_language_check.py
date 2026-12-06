"""Switch languages in place during a resident visit, a draft, and inbox triage."""
import json
import math
import re
from pathlib import Path

from playwright.sync_api import expect

from resident_birth_check import button_metrics


def check_workspace_language(page, origin, output):
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    page.emulate_media(reduced_motion="reduce")
    page.goto(origin + "/?demo=1&village=sample&birth=sample")
    html = page.locator("html")
    menu = page.locator("#workspace-menu")
    language = page.locator("#workspace-menu-language")

    def switch(opener, screen, keyboard=False):
        previous = html.get_attribute("lang")
        target, name = ("en", "English") if previous == "ja" else ("ja", "日本語")
        start = opener.bounding_box()
        clicks = lambda: page.evaluate("JSON.parse(sessionStorage.getItem('ux-clicks') || '[]')")
        previous_clicks = len(clicks())
        if keyboard:
            opener.focus()
            page.keyboard.press("Enter")
        else:
            opener.click()
        expect(language).to_have_accessible_name(name)
        metrics = button_metrics(language)
        page.screenshot(path=output / f"{screen}-menu.png")
        if keyboard:
            # Starting from the focus assigned by opening the menu, reach the
            # preceding header controls by keyboard alone.
            tabs = 0
            for _ in range(3):
                if language.evaluate("el => el === document.activeElement"):
                    break
                page.keyboard.press("Shift+Tab")
                tabs += 1
            metrics["shiftTabsToLanguage"] = tabs
            expect(language).to_be_focused()
            page.keyboard.press("Enter")
        else:
            language.click()
            x, y, w, h = metrics["bounds"]
            metrics["pointerDistancePx"] = round(math.dist(
                [start["x"] + start["width"]/2, start["y"] + start["height"]/2],
                [x + w/2, y + h/2]), 1)
            actions = clicks()[previous_clicks:]
            assert [action["target"] for action in actions] == [
                opener.get_attribute("id"), "workspace-menu-language"]
            metrics["clicks"] = len(actions)
        expect(html).to_have_attribute("lang", target)
        expect(menu).to_be_hidden()
        expect(opener).to_be_focused()
        return metrics

    owner = page.locator("#history-village")
    notice = page.locator("#birth-notice")
    back = page.locator("#birth-visit-return")
    notice.click()
    expect(owner).to_have_attribute("data-visit-phase", "arrived")

    def visit():
        return owner.evaluate("""el => {
            const d = el.dataset;
            return [d.visitPhase, d.visitResident, d.controlledSquad, d.controlledLeader,
                    d.cameraX, d.cameraY, d.zoom];
        }""")

    town_menu = page.locator("#town-tools-toggle")
    before_visit = visit()
    assert before_visit[1] and before_visit[2]
    village_button = switch(town_menu, "village")
    assert visit() == before_visit, (before_visit, visit())
    expect(back).to_be_visible()
    page.screenshot(path=output / "village-switched.png")
    back.click()
    expect(back).to_be_hidden()

    page.locator("#town-nav-chat").click()
    prompt = page.locator("#prompt")
    draft = "QUAI 7 — 渡し場 / رصيف 🚢"
    prompt.fill(draft)
    recipient = page.locator("#mobile-chat").input_value()
    chat_menu = page.locator("#chat-navigation")
    chat_button = switch(chat_menu, "chat", keyboard=True)
    assert recipient and page.locator("#mobile-chat").input_value() == recipient
    expect(prompt).to_have_value(draft)
    page.screenshot(path=output / "chat-switched.png")

    chat_menu.click()
    menu.locator('[data-view="inbox"]').click()
    inbox_filter = page.locator("#inbox-filter")
    # Visiting the child's map marked its report read. Restore it to unread
    # through the real control, then check both its identity and unread state.
    item = page.locator("#inbox-list [data-inbox-id]").first
    item.locator("[data-inbox-read]").click()
    expect(item).to_have_class(re.compile(r"\bis-unread\b"))
    inbox_filter.select_option("unread")
    ids = lambda: page.locator("#inbox-list [data-inbox-id]").evaluate_all(
        "rows => rows.map(row => row.dataset.inboxId)")
    unread = page.locator("#inbox-unread-count").inner_text()
    filtered = ids()
    assert filtered and int(unread) > 0
    inbox_button = switch(town_menu, "inbox")
    expect(inbox_filter).to_have_value("unread")
    expect(page.locator("#inbox-unread-count")).to_have_text(unread)
    assert ids() == filtered
    page.screenshot(path=output / "inbox-switched.png")

    chosen = html.get_attribute("lang")
    page.reload()
    expect(town_menu).to_be_visible()
    expect(html).to_have_attribute("lang", chosen)
    assert page.evaluate("localStorage.getItem('a2acraft.uiLanguage')") == chosen
    result = dict(village=village_button, chat=chat_button, inbox=inbox_button,
                  recipient=recipient, visit=before_visit, unread=unread, localeAfterReload=chosen)
    (output / "language.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return result
