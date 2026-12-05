"""Exercise map possession against an isolated desktop server and its fake Codex."""

import json

from playwright.sync_api import expect


LEADER = "switch-leader"
SOLO = "switch-gardener"


def switch_fixture(folder):
    residents = [(LEADER, "道案内", "The trail has three bridges."),
                 ("switch-companion", "旅の記録", "We left the station at noon."),
                 (SOLO, "庭の手入れ", "The herb garden needs water.")]
    conversations = [
        {"id": chat_id, "title": title, "status": "completed", "messages": [
            {"id": chat_id + "-request", "role": "user", "text": title},
            {"id": chat_id + "-reply", "role": "assistant", "text": history}]}
        for chat_id, title, history in residents
    ]
    party = {"name": "旅の隊", "leaderId": LEADER, "members": [
        {"conversationId": LEADER, "role": "案内"},
        {"conversationId": "switch-companion", "role": "記録"}]}
    (folder / "conversations.json").write_text(json.dumps(conversations), encoding="utf-8")
    (folder / "party.json").write_text(json.dumps({"version": 1, "revision": 0, "party": party, "quest": None}),
                                      encoding="utf-8")
    config = folder / "fixture-control.json"
    config.write_text(json.dumps({"autoComplete": True}), encoding="utf-8")
    return {"A2ACRAFT_FIXTURE_CONTROL": str(config)}


def check_resident_switch(page, origin, output):
    # The server launches test/fake-codex.mjs, which answers locally with a fixed result.
    connected = page.request.post(origin + "/api/connect", headers={"X-Chat-UI": "1"},
                                  data={"allowCloud": True})
    assert connected.ok, connected.status
    state = page.request.get(origin + "/api/state").json()
    original_chats = {chat["id"]: chat["messages"] for chat in state["conversations"]}
    original_party = state["party"]
    page.goto(origin + "/?view=chat", wait_until="domcontentloaded")
    prompt = page.locator("#prompt")
    active_chat = page.locator("#mobile-chat")
    expect(active_chat).to_have_value(LEADER)
    expect(prompt).to_be_focused()
    page.keyboard.type("Draft for the guide")
    output.mkdir(parents=True, exist_ok=True)

    def switch(source, target, first=False):
        page.locator("#workspace-map-tab").click()
        expect(page.locator("#history-village")).to_have_attribute("data-controlled-leader", source)
        page.locator("#village-find").click()
        button = page.locator(f'[data-village-switch="{target}"]')
        expect(button).to_be_enabled()
        if first:
            page.screenshot(path=output / "choose-resident.png")
        if target == LEADER:
            button.press("Enter")
        else:
            button.click()
        expect(active_chat).to_have_value(target)
        expect(prompt).to_be_focused()
        transcript = page.locator(f'.chat-panel.selected .messages[data-chat="{target}"]')
        expect(transcript).to_contain_text(original_chats[target][-1]["text"])
        expect(transcript).not_to_contain_text(original_chats[source][-1]["text"])
        return transcript

    transcript = switch(LEADER, SOLO, first=True)
    expect(prompt).to_have_value("")
    page.keyboard.type("Water the rosemary")
    page.locator("#send-btn").click()
    expect(transcript).to_contain_text("Fixture result 1")
    page.screenshot(path=output / "switched-chat.png")
    expect(prompt).to_have_value("")
    prompt.click()
    page.keyboard.type("Another garden note")
    expect(prompt).to_have_value("Another garden note")

    switch(SOLO, LEADER)
    expect(prompt).to_have_value("Draft for the guide")
    transcript = switch(LEADER, SOLO)
    expect(prompt).to_have_value("Another garden note")
    expect(transcript).to_contain_text("Water the rosemary")

    final = page.request.get(origin + "/api/state").json()
    chats = {chat["id"]: chat["messages"] for chat in final["conversations"]}
    assert final["party"] == original_party
    assert chats.keys() == original_chats.keys()
    for chat_id, messages in original_chats.items():
        if chat_id == SOLO:
            assert chats[chat_id][:len(messages)] == messages
            assert [m["text"] for m in chats[chat_id][len(messages):]] == ["Water the rosemary", "Fixture result 1"]
        else:
            assert chats[chat_id] == messages
    print("Passed resident switching: leader and solo, destination-only send, separate drafts and saved party")
