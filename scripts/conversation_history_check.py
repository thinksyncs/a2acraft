"""Check scoped history and explicit quotation on an isolated desktop backend."""
import json
from playwright.sync_api import expect


def history_fixture(folder):
    projects = [{"id": key, "name": name, "goal": "Review", "paused": True,
                 "automatic": False, "jobs": [], "events": [], "repositories": []}
                for key, name in (("alpha", "Alpine"), ("beta", "Harbour"))]
    (folder / "projects.json").write_text(json.dumps({"version": 1, "revision": 1, "items": projects}))
    chats = [
        {"id": "recipient", "title": "Review", "projectContextId": "alpha", "status": "completed",
         "messages": [{"id": "first", "role": "user", "text": "Review the latest changes."}]},
        {"id": "source", "title": "Review", "projectContextId": "beta", "status": "completed",
         "messages": [{"id": "request", "role": "user", "text": "Private source request"},
                      {"id": "result", "role": "assistant", "text": "Only this passage.\nOmit the private rest."}]},
        {"id": "other", "title": "Source link", "status": "completed",
         "messages": [{"id": "missing", "role": "user", "text": "codex://threads/missing-thread"}]},
    ]
    (folder / "conversations.json").write_text(json.dumps(chats))
    config = folder / "fake-control.json"
    config.write_text(json.dumps({"autoComplete": True}))
    return {"A2ACRAFT_FIXTURE_CONTROL": str(config)}


def check_conversation_history(page, origin, output):
    connect = page.request.post(origin + "/api/connect", headers={"X-Chat-UI": "1"},
                                data={"allowCloud": True})
    assert connect.ok
    page.goto(origin + "/?view=chat", wait_until="domcontentloaded")
    active = page.locator("#mobile-chat")
    prompt = page.locator("#prompt")
    expect(active).to_have_value("recipient")
    prompt.fill("Existing draft")

    def history():
        page.locator("#chat-navigation").click()
        page.locator("#workspace-menu-open-history").click()
        expect(page.locator("#history-dialog")).to_be_visible()

    def chats():
        return {chat["id"]: chat for chat in page.request.get(origin + "/api/state").json()["conversations"]}

    before = chats()
    history()
    page.locator("#history-show-quote").click()
    page.locator("#history-project").select_option("beta")
    expect(page.locator("[data-history-id]")).to_have_count(1)
    page.locator('[data-history-id="source"]').click()
    field = page.locator("#history-quote-text")
    expect(field).to_have_value("Only this passage.\nOmit the private rest.")
    field.click()
    field.press("Control+Home")
    field.press("Shift+End")
    output.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=output / "selected-passage.png")
    page.locator("#history-quote-add").click()
    expect(page.locator("#history-dialog")).to_be_hidden()
    draft = prompt.input_value()
    assert draft.startswith("Existing draft\n\n") and "Only this passage." in draft
    assert "private" not in draft.lower() and "a2acraft://conversation/source?message=result" in draft
    assert chats()["recipient"]["messages"] == before["recipient"]["messages"]
    prompt.press("Enter")
    page.locator(".conversation-source-link").first.click()
    expect(active).to_have_value("source")
    expect(page.locator('[data-message="result"]')).to_be_focused()
    assert chats()["source"]["messages"] == before["source"]["messages"]

    history()
    page.locator("#history-project").select_option("")
    page.locator('[data-history-id="other"]').click()
    page.get_by_role("button", name="codex://threads/missing-thread").click()
    expect(page.locator("#history-status")).to_contain_text("取り込む")
    page.locator("#history-show-import").click()
    expect(page.locator("#history-migration")).to_be_visible()
    page.locator("#history-show-saved").click()
    page.locator("#history-search").fill("")
    page.locator("#history-project").select_option("alpha")
    page.locator("#history-create").click()
    expect(page.locator("#history-dialog")).to_be_hidden()
    new = active.input_value()
    assert chats()[new]["projectContextId"] == "alpha" and not chats()[new]["messages"]
    prompt.fill("District draft")
    page.reload(wait_until="domcontentloaded")
    expect(active).to_have_value(new)
    expect(prompt).to_have_value("District draft")
    history()
    page.locator("#history-project").select_option("alpha")
    expect(page.locator('[data-history-id="' + new + '"]')).to_be_visible()
    page.locator("#history-close").click()
    page.locator("#workspace-map-tab").click()
    page.locator("#project-world-access").click()
    page.locator(".project-directory summary").click()
    page.get_by_role("button", name="Harbour", exact=True).click()
    page.locator("#project-detail").get_by_role("button", name="この地区の会話").click()
    expect(page.locator("#history-project")).to_have_value("beta")
    expect(page.locator("[data-history-id]")).to_have_count(1)
    page.locator('[data-history-id="source"]').click()
    expect(active).to_have_value("source")
    expect(page.locator('[data-message="result"] .msg-text')).to_contain_text("Omit the private rest.")
    assert chats()["source"]["messages"] == before["source"]["messages"]
    print("Passed district and recent chat identity, draft restoration, selected quotation and unavailable link recovery")
