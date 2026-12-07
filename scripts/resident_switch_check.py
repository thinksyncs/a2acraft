"""Exercise map possession against an isolated desktop server and its fake Codex."""

import json

from playwright.sync_api import expect


LEADER = "switch-leader"
COMPANION = "switch-companion"
SOLO = "switch-gardener"


def switch_fixture(folder):
    residents = [(LEADER, "アオイ", "道案内", "The trail has three bridges."),
                 (COMPANION, "セナ", "旅の記録", "We left the station at noon."),
                 (SOLO, "テオ", "庭の手入れ", "The herb garden needs water.")]
    conversations = [
        {"id": chat_id, "characterName": name, "title": title, "status": "completed", "messages": [
            {"id": chat_id + "-request", "role": "user", "text": title},
            {"id": chat_id + "-reply", "role": "assistant", "text": history}]}
        for chat_id, name, title, history in residents
    ]
    party = {"name": "旅の隊", "leaderId": LEADER, "members": [
        {"conversationId": LEADER, "role": "案内"},
        {"conversationId": COMPANION, "role": "記録"}]}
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
    names = {chat["id"]: chat["characterName"] for chat in state["conversations"]}
    original_party = state["party"]
    page.emulate_media(reduced_motion="reduce")
    page.goto(origin + "/?view=chat", wait_until="domcontentloaded")
    english = page.locator("html").get_attribute("lang") == "en"
    prompt = page.locator("#prompt")
    active_chat = page.locator("#mobile-chat")
    expect(active_chat).to_have_value(LEADER)
    expect(prompt).to_be_focused()
    page.keyboard.type("Draft for the guide")
    output.mkdir(parents=True, exist_ok=True)

    portraits = {}
    map_controller = page.locator("#village-controller")

    def check_map(source):
        expect(page.locator("#history-village")).to_have_attribute("data-controlled-leader", source)
        name = map_controller.locator("#village-controller-name")
        expect(name).to_have_text(names[source])
        expect(name).to_be_in_viewport(ratio=1)
        assert name.evaluate("el => el.scrollWidth <= el.clientWidth + 1"), "Controller name is clipped"
        portrait = map_controller.locator("[data-portrait]")
        expect(portrait).to_be_visible()
        if source in portraits:
            expect(portrait).to_have_attribute("data-portrait", portraits[source])

    def check_composer(controller, addressee):
        own = controller == addressee
        destination_label = ("Work chat" if english else "作業会話") if own else ("Talking to" if english else "話し相手")
        roles = [("#chat-controller", controller, "In control" if english else "操作中"),
                 ("#chat-addressee", addressee, destination_label)]
        for selector, resident, label in roles:
            entry = page.locator(selector)
            expect(entry.locator(".identity-label")).to_have_text(label)
            name = entry.locator(".identity-name")
            work_chat = own and selector == "#chat-addressee"
            full_name = names[resident] + ("’s work chat" if english else "の作業会話") if work_chat else names[resident]
            expect(name).to_have_text(full_name)
            expect(name).to_be_in_viewport()
            portrait = entry.locator("[data-portrait]")
            if work_chat:
                expect(portrait).to_be_hidden()
                continue
            expect(portrait).to_be_visible()
            if resident in portraits:
                expect(portrait).to_have_attribute("data-portrait", portraits[resident])
        expect(active_chat).to_have_value(addressee)
        expect(page.locator('#chat-reply-source')).to_contain_text('Codex')

    check_composer(LEADER, LEADER)
    page.locator("#workspace-map-tab").click()
    check_map(LEADER)
    draft_badge = page.locator("#town-chat-draft")
    draft_name = page.locator("#town-draft-name")
    expect(draft_badge).to_be_visible()
    expect(draft_badge.locator("small")).to_have_text("Draft" if english else "下書きあり")
    expect(draft_name).to_have_text(names[LEADER])
    page.locator("#village-find").click()
    for resident in names:
        portrait = page.locator(f'[data-village-talk="{resident}"] [data-portrait]')
        expect(portrait).to_be_visible()
        portraits[resident] = portrait.get_attribute("data-portrait")
    expect(map_controller.locator("[data-portrait]")).to_have_attribute("data-portrait", portraits[LEADER])
    page.locator(f'[data-village-talk="{COMPANION}"]').click()
    expect(page.locator("#village-speech-name")).to_have_text(names[COMPANION])
    expect(page.locator("#village-speech [data-portrait]")).to_have_attribute("data-portrait", portraits[COMPANION])
    speech_chat = page.locator("#village-speech-chat")
    for button in [speech_chat, page.locator("#village-speech-switch")]:
        expect(button).to_be_in_viewport(ratio=1)
        assert button.evaluate("""el => {
            const {left, top, width, height} = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
        }"""), f"{button} is covered before the user can choose it"
    page.screenshot(path=output / "talk-or-control.png")
    speech_chat.click()
    check_composer(LEADER, COMPANION)
    prompt.fill("Are we still meeting at noon?")
    page.locator("#send-btn").click()
    expect(page.locator(f'.chat-panel.selected .messages[data-chat="{COMPANION}"]')).to_contain_text("Fixture result 1")
    page.screenshot(path=output / "talk-without-switching.png")
    page.locator("#resident-conversation > button.outline").click()
    check_map(LEADER)
    expect(draft_badge).to_be_visible()
    expect(draft_name).to_have_text(names[LEADER])

    def switch(source, target, first=False):
        check_map(source)
        page.locator("#village-find").click()
        button = page.locator(f'[data-village-switch="{target}"]')
        expect(button).to_be_enabled()
        if first:
            page.screenshot(path=output / "choose-resident.png")
        if target == LEADER:
            button.press("Enter")
        else:
            button.click()
        check_composer(target, target)
        expect(prompt).to_be_focused()
        transcript = page.locator(f'.chat-panel.selected .messages[data-chat="{target}"]')
        expect(transcript).to_contain_text(original_chats[target][-1]["text"])
        expect(transcript).not_to_contain_text(original_chats[source][-1]["text"])
        return transcript

    transcript = switch(LEADER, SOLO, first=True)
    expect(prompt).to_have_value("")
    page.keyboard.type("Water the rosemary")
    # A direct chat startup must resolve the saved actor without visiting or
    # painting the map. A second reload also exercises saving the hidden view.
    for _ in range(2):
        page.reload(wait_until="domcontentloaded")
        check_composer(SOLO, SOLO)
        expect(prompt).to_have_value("Water the rosemary")
        expect(page.locator("#history-village")).to_be_hidden()
    page.screenshot(path=output / "direct-chat-restored-role-and-draft.png")
    page.locator("#send-btn").click()
    expect(transcript).to_contain_text("Fixture result 2")
    page.screenshot(path=output / "switched-chat.png")
    expect(prompt).to_have_value("")
    prompt.click()
    page.keyboard.type("Another garden note")
    expect(prompt).to_have_value("Another garden note")

    page.locator("#workspace-map-tab").click()
    expect(draft_badge).to_be_visible()
    expect(draft_name).to_contain_text("2")
    marker = page.locator(f'[data-village-quest="resident:{SOLO}"]')
    expect(marker).to_contain_text("In control · Resident" if english else "操作中 · 村人")
    expect(page.locator("#village-resume-drafts")).not_to_contain_text("Another garden note")
    page.locator("#town-nav-chat").press("Enter")
    draft_dialog = page.locator("#village-drafts-dialog")
    own = draft_dialog.get_by_role("button").filter(has_text="Another garden note")
    own_title = names[SOLO] + ("’s work chat" if english else "の作業会話")
    expect(own).to_contain_text(own_title)
    expect(own).not_to_contain_text("→")
    own.press("Enter")
    expect(page.locator("#village-drafts-list")).to_be_empty()
    check_composer(SOLO, SOLO)
    expect(prompt).to_have_value("Another garden note")
    page.locator("#workspace-map-tab").click()
    switch(SOLO, LEADER)
    expect(prompt).to_have_value("Draft for the guide")
    page.locator("#workspace-map-tab").click()
    transcript = switch(LEADER, SOLO)
    expect(prompt).to_have_value("Another garden note")
    expect(transcript).to_contain_text("Water the rosemary")

    # The same actor can also leave a separate draft addressed to someone else.
    page.locator("#workspace-map-tab").click()
    page.locator("#village-find").click()
    page.locator(f'[data-village-talk="{COMPANION}"]').click()
    page.locator("#village-speech-chat").click()
    check_composer(SOLO, COMPANION)
    cross_text = "Confirm the route with the recorder."
    prompt.fill(cross_text)
    page.locator("#resident-conversation > button.outline").click()
    page.locator("#town-nav-chat").press("Enter")
    cross = draft_dialog.get_by_role("button").filter(has_text=cross_text)
    expect(cross).to_contain_text(names[SOLO] + " → " + names[COMPANION])
    page.screenshot(path=output / "draft-picker.png")
    cross.press("Enter")
    expect(prompt).to_be_focused()
    expect(active_chat).to_have_value(COMPANION)
    expect(prompt).to_have_value(cross_text)

    final = page.request.get(origin + "/api/state").json()
    chats = {chat["id"]: chat["messages"] for chat in final["conversations"]}
    assert chats[COMPANION][-2]["sentAs"] == {"conversationId": LEADER, "name": names[LEADER]}
    assert chats[SOLO][-2]["sentAs"] == {"conversationId": SOLO, "name": names[SOLO]}
    assert final["party"] == original_party
    # A background dialogue can be born while switching roles. User-authored
    # sends still belong exclusively to their original destination threads.
    original_ids = set(original_chats)
    assert original_ids <= chats.keys()
    for extra in (c for c in final["conversations"] if c["id"] not in original_ids):
        assert set(extra["residentTwin"]["sourceIds"]) <= original_ids
        assert not any(message["role"] == "user" for message in extra["messages"])
    expected = {COMPANION: ["Are we still meeting at noon?", "Fixture result 1"],
                SOLO: ["Water the rosemary", "Fixture result 2"]}
    for chat_id, messages in original_chats.items():
        assert chats[chat_id][:len(messages)] == messages
        assert [m["text"] for m in chats[chat_id][len(messages):]] == expected.get(chat_id, [])
    print("Passed visible resident identities, talking and switching, destination-only sends, separate drafts and saved party")
