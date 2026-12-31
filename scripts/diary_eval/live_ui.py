"""Exercise the diary through the composer, reloads, village map and a letter home.

Run python3 scripts/diary_eval/live_ui.py with Playwright and Chromium.
Use --fixture to exercise the same local UI without a model download.
Use --locale en to repeat the Japanese story in the English interface.
"""

import argparse
import os
import shutil
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch

import diary_effect as d
from playwright.sync_api import expect, sync_playwright

PARENTS = [
    {
        "id": ident,
        "title": name,
        "characterName": name,
        "status": "completed",
        "messages": [{"id": ident + "0", "role": "user", "text": text + "非共有のメモ。"}],
    }
    for ident, name, text in [
        ("a", "ユイ", "今夜も残業。図書館には間に合わない。"),
        ("b", "レン", "駅のロッカーは夜になると空っぽ。"),
    ]
]


def run(page, locale, fixture=False):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.emulate_media(reduced_motion="reduce")
    page.set_default_timeout(15000)
    url = d.origin + "/?view=village"
    area = page.locator("#resident-family")
    messages = page.locator(".messages:visible").first
    field = lambda name: area.locator(f'[name="{name}"]')
    button = lambda action: area.locator(f'[data-family-action="{action}"]')

    def family():
        (book,) = d.call("resident-family")["families"]
        return book

    def stage(key):
        expect(area.locator("#family-page")).to_have_attribute("data-stage", key)
        assert area.evaluate("section => section.scrollWidth <= section.clientWidth + 1")
        assert not errors, errors

    def inspect_card(name, card):
        stage("independent")
        assert card.evaluate("""c => c.scrollWidth <= c.clientWidth + 1 &&
            [...c.querySelectorAll("p, strong, button, blockquote")].every(e =>
                parseFloat(getComputedStyle(e).fontSize) >= (e.matches("blockquote") ? 18 : 16))""")
        folder = os.environ.get("DIARY_SCREEN_DIR")
        if fixture and folder:
            # Only the isolated synthetic story may produce screenshots.
            size = page.viewport_size
            try:
                page.set_viewport_size({**size, "height": 1500})
                card.evaluate('e => e.scrollIntoView({block:"center", behavior:"instant"})')
                card.screenshot(path=Path(folder) / f"himepiyo-{name}-{locale}.png")
            finally:
                page.set_viewport_size(size)

    def open_book():
        page.locator("#village-resident-twin").click()
        if area.get_attribute("open") is None:
            area.locator(":scope > summary").press("Enter")

    page.goto(url, wait_until="domcontentloaded")
    open_book()
    expect(area.locator(":scope > summary")).to_have_text(
        "交換日記と家族" if locale == "ja" else "Exchange diary & family"
    )
    stage("new")
    field("parentA").select_option("a")
    field("parentB").select_option("b")
    field("promise").fill("遅く帰る人が本を読めるようにしよう。")
    button("propose").click()
    stage("proposed")
    button("accept").click()
    stage("married")
    for word, skill in [("図書館", "research"), ("ロッカー", "build")]:
        pick = field("messageId")
        pick.select_option(value=pick.locator("option", has_text=word).get_attribute("value"))
        expect(area.locator("blockquote")).to_contain_text(word)
        field("focus").fill(word)
        field("skill").select_option(skill)
        button("write").click()
        expect(area.locator(".family-entry").last).to_contain_text(word)
    button("birth").click()
    stage("infant")
    initial = family()
    child_id = initial["childId"]
    assert d.peer.calls == 0
    assert all(word in initial["question"] for word in ("図書館", "ロッカー"))
    print("Birth question", initial["question"])

    def reopen(phase):
        before = family()
        page.goto(url, wait_until="domcontentloaded")
        page.reload(wait_until="domcontentloaded")
        open_book()
        stage(phase)
        after = family()
        assert before == after
        assert len(d.state()) == 3
        assert after["traits"] == initial["traits"] and after["childId"] == child_id
        expect(area.locator(".family-ink")).to_contain_text(initial["question"])
        print("Reloaded family and traits", phase)

    def talk(text, n):
        button("talk").click()
        expect(page.locator("#resident-twin-dialog")).to_be_hidden()
        expect(messages).to_contain_text(initial["question"])
        page.locator("#prompt").fill(text)
        with page.expect_response(d.origin + "/api/local/send", timeout=200000) as response:
            page.locator("#send-btn").click()
        assert response.value.ok, response.value.text()
        assert d.peer.calls == n
        assert all("非共有" not in m["content"] for m in d.peer.last)
        chat = next(c for c in d.state() if c["id"] == child_id)
        assert chat["status"] == "completed" and len(chat["messages"]) == 1 + 2 * n
        assert chat["messages"][-2]["text"] == text
        answer = chat["messages"][-1]
        assert answer["origin"] == "local-ai" and answer["model"] == d.MODEL and answer["text"]
        expect(messages).to_contain_text(answer["text"][:24])
        assert family()["canGrow"]
        print("Local reply", n, answer["text"])
        page.locator("#workspace-map-tab").click()
        open_book()
        return answer["text"]

    reopen("infant")
    talk(d.TASK, 1)
    button("grow").click()
    stage("child")
    field("mentorId").select_option("b")
    field("lesson").fill("本棚を設計した")
    button("learn").click()
    stage("youth")
    reopen("youth")
    expect(button("complete")).to_have_count(0)
    solo = talk(d.SOLO, 2)
    # The player records a result. This checks progression, not model quality.
    field("result").fill(solo.splitlines()[0][:150])
    button("complete").click()
    stage("adult")
    expect(button("letter")).to_have_count(0)
    button("leave").click()
    stage("independent")
    reopen("independent")
    village = page.locator("#history-village")
    expect(village).to_have_attribute("data-family-homes", "2")
    button("visit").click()
    expect(village).to_have_attribute("data-visit-resident", child_id)
    expect(page.locator("#village-visit-marker")).to_have_text(initial["childName"])
    page.locator("#birth-visit-return").click()
    expect(page.locator("#birth-visit-return")).to_be_hidden()
    open_book()
    button("talk").click()
    expect(messages).to_contain_text(d.SOLO)
    assert not errors, errors
    print("Passed independent home visit and return to the child's chat")

    def back_to_diary():
        page.locator("#workspace-map-tab").click()
        open_book()
        stage("independent")

    # ED-11: the player chooses an actual reply from the child's solo turn.
    back_to_diary()
    before = family()
    chosen = next(o for o in before["letterOptions"] if o["messageId"] == before["soloTurn"]["answerId"])
    note = "本当に鍵がいるのかな？" if locale == "ja" else "Do we still need a key?"
    field("parentId").select_option("b")
    field("source").select_option(value=chosen["digest"])
    field("stance").select_option("question")
    field("note").fill(note)

    # Teach the local model while the letter is still a draft in the same diary.
    voice = area.locator(".family-voice")
    voice.locator("summary").click()
    field("prompt").fill("合言葉は？")
    field("answer").fill("つきのたね！")
    button("teachVoice").click()
    expect(voice.locator("summary")).to_contain_text("(1/12)", timeout=20000)
    expect(field("note")).to_have_value(note)
    expect(field("source")).to_have_value(chosen["digest"])
    expect(field("parentId")).to_have_value("b")
    expect(field("stance")).to_have_value("question")
    assert family()["revision"] == before["revision"] + 1
    before = family()
    field("prompt").fill("合言葉は？")
    button("letter").press("Enter")
    text = area.locator(".family-letter-text")
    expect(text).to_be_visible()
    sealed = family()
    letter = sealed["letter"]
    assert sealed["revision"] == before["revision"] + 1
    assert letter["parentId"] == "b" and letter["stance"] == "question" and letter["quote"] == chosen
    assert letter["text"].startswith("巣立ちの手紙" if locale == "ja" else "A letter home")
    assert text.text_content() == letter["text"]
    for fragment in [note, chosen["excerpt"], "ロッカー"]:
        assert fragment in letter["text"]
    assert "非共有" not in letter["text"] and not sealed["replyOptions"]
    assert "つきのたね" not in letter["text"]
    expect(field("prompt")).to_have_value("合言葉は？")
    reopen("independent")
    expect(button("letter")).to_have_count(0)
    expect(button("answerLetter")).to_have_count(0)

    # ED-12: an occupied draft must survive. Only an explicit click on Send
    # may add a turn to the selected parent's chat or invoke the model.
    prompt = page.locator("#prompt")
    existing = "書きかけのメモ"
    button("parent").nth(1).click()
    expect(messages).to_contain_text("駅のロッカー")
    prompt.fill(existing)
    back_to_diary()
    button("draftLetter").click()
    expect(prompt).to_have_value(existing)
    prompt.fill("")
    back_to_diary()
    button("talk").click()
    expect(messages).to_contain_text(d.SOLO)
    back_to_diary()
    button("draftLetter").click()
    expect(messages).to_contain_text("駅のロッカー")
    expect(prompt).to_have_value(letter["text"])
    assert d.peer.calls == 2
    assert {c["id"]: len(c["messages"]) for c in d.state()} == {"a": 1, "b": 1, child_id: 5}
    with page.expect_response(d.origin + "/api/local/send", timeout=200000) as response:
        page.locator("#send-btn").click()
    assert response.value.ok, response.value.text()
    assert d.peer.calls == 3 and d.peer.last[-1]["content"] == letter["text"]
    assert all("今夜も残業" not in m["content"] for m in d.peer.last)
    parent = next(c for c in d.state() if c["id"] == "b")
    assert parent["status"] == "completed" and parent["messages"][-2]["text"] == letter["text"]
    answer = parent["messages"][-1]
    assert answer["origin"] == "local-ai" and answer["role"] == "assistant"

    # ED-13: reading the reply is distinct from saving a passage in the book.
    back_to_diary()
    expect(button("answerLetter")).to_be_visible()
    answered = family()
    assert answered["letter"] == letter
    passage = answered["replyOptions"][0]
    assert passage["messageId"] == answer["id"]
    field("replySource").select_option(value=passage["digest"])
    button("answerLetter").press("Enter")
    reply = area.locator(".family-letter-reply")
    expect(reply).to_contain_text(passage["excerpt"])
    reopen("independent")
    expect(reply).to_contain_text(passage["excerpt"])
    expect(button("answerLetter")).to_have_count(0)
    final = family()
    assert final["revision"] == sealed["revision"] + 1
    assert all(final["letter"]["reply"][key] == value for key, value in passage.items())
    voice.locator("summary").click()
    field("prompt").fill("合言葉は？")
    button("askVoice").click()
    expect(voice.locator('[role="status"]')).to_contain_text("「つきのたね！」", timeout=20000)
    assert family() == final
    if fixture:
        # HP-07–11. The parent can advise without consuming the child's
        # letter or adding a lesson. No real GPT transport is installed.
        expect(button("askParent")).to_have_count(0)
        question = "そらはなぜあおい？"
        field("prompt").fill(question)
        button("askVoice").click()
        expect(button("askParent")).to_have_count(2, timeout=20000)
        inspect_card("before", voice.locator(".family-spoken"))
        field("prompt").fill("ちがうしつもん")
        expect(button("askParent")).to_have_count(0)
        field("prompt").fill(question)
        button("askVoice").click()
        expect(button("askParent")).to_have_count(2, timeout=20000)
        button("askParent").first.click()
        expect(button("draftParent")).to_be_visible()
        consultation = family()["consultation"]
        assert consultation["parentId"] == "a" and consultation["prompt"] == question
        stage("independent")
        button("draftParent").click()
        expect(prompt).to_have_value(consultation["text"])
        assert len(next(c for c in d.state() if c["id"] == "a")["messages"]) == 1
        with page.expect_response(d.origin + "/api/responses/send") as sent:
            page.locator("#send-btn").click()
        assert sent.value.ok, sent.value.text()
        back_to_diary()
        learned = "あおいひかりがちらばるからだよ。"
        expect(area.locator(".family-advice")).to_have_text(learned)
        expect(button("learnParent")).to_have_text("姫ピヨに教える" if locale == "ja" else "Teach HimePiyo")
        assert family()["voiceLessons"] == final["voiceLessons"]
        inspect_card("parent", voice.locator(".family-consultation"))
        expect(field("prompt")).to_have_value(question)
        expect(button("draftParent")).to_have_count(0)
        # A failed request leaves the previous complete exchange as the last
        # pair in the parent transcript. It must not hide that exchange.
        advice = family()["parentAdvice"]
        try:
            d.call("responses/send", dict(id="a", model="gpt-4.1", text="unrelated failure",
                                          requestId="other-parent-turn", confirmed=True))
        except RuntimeError:
            assert next(c for c in d.state() if c["id"] == "a")["status"] == "failed"
        else:
            raise AssertionError("the injected service failure was ignored")
        assert family()["parentAdvice"] == advice
        # HP-12–14. Editing the local form must not change the lesson.
        field("prompt").fill("べつのしつもん")
        field("answer").fill("かきかけ")
        with page.expect_response(d.origin + "/api/resident-voice", timeout=20000) as recall:
            button("learnParent").click()
        assert recall.value.request.post_data_json["prompt"] == question
        assert recall.value.json() == {"answer": learned, "suggestParent": False, "source": "parent"}
        expect(area.locator(".family-consultation")).to_have_count(0)
        expect(voice.locator(".family-spoken .family-advice")).to_have_text("「" + learned + "」")
        expect(field("prompt")).to_have_value("べつのしつもん")
        expect(field("answer")).to_have_value("かきかけ")
        inspect_card("after", voice.locator(".family-spoken"))
        after = family()
        assert "consultation" not in after and "parentAdvice" not in after
        assert after["letter"] == final["letter"] and after["traits"] == final["traits"]
        assert after["voiceLessons"] == final["voiceLessons"] + [[question, learned]]
        reopen("independent")
        voice.locator("summary").click()
        field("prompt").fill(question)
        button("askVoice").click()
        expect(voice.locator(".family-spoken .family-advice")).to_have_text("「" + learned + "」", timeout=20000)
        expect(button("askParent")).to_have_count(0)
        assert after["revision"] == final["revision"] + 2
        assert len(next(c for c in d.state() if c["id"] == "a")["messages"]) == 3
        print("Passed HimePiyo parent consultation via simulated Responses", locale)

        # HP-15–18. A second explicit send checks a pair of questions.
        if page.viewport_size["width"] > 390:
            page.set_viewport_size({"width": 390, "height": 844})
            stage("independent")
        alias = "どうしてそらはあおいの？"
        field("prompt").fill(alias)
        button("askVoice").click()
        expect(button("compareParent")).to_be_visible(timeout=20000)
        field("compareDigest").select_option(value=after["voiceSources"][-1]["digest"])
        button("compareParent").click()
        expect(button("draftParent")).to_be_visible()
        check = family()["consultation"]
        assert check["compare"]["prompt"] == question and check["prompt"] == alias
        button("draftParent").click()
        expect(prompt).to_have_value(check["text"])
        assert len(next(c for c in d.state() if c["id"] == "a")["messages"]) == 3
        with page.expect_response(d.origin + "/api/responses/send") as sent:
            page.locator("#send-btn").click()
        assert sent.value.ok, sent.value.text()
        back_to_diary()
        expect(button("approveAlias")).to_be_visible()
        assert family()["voiceSources"] == after["voiceSources"]
        inspect_card("comparison", voice.locator(".family-consultation"))
        with page.expect_response(d.origin + "/api/resident-voice", timeout=20000) as recall:
            button("approveAlias").click()
        assert recall.value.request.post_data_json["prompt"] == alias
        assert recall.value.json() == {"answer": learned, "suggestParent": False, "source": "alias"}
        expect(voice.locator(".family-spoken .family-advice")).to_have_text("「" + learned + "」")
        inspect_card("alias", voice.locator(".family-spoken"))
        linked = family()
        assert linked["consultationCounts"] == dict(opened=2, replied=2, taught=1, linked=1)
        assert linked["voiceLessons"] == after["voiceLessons"]

        # HP-19–21. A real passage changes the next topic only.
        growth = area.locator(".family-growth")
        growth.locator("summary").click()
        option = next(o for o in linked["experienceOptions"] if "箱" in o["excerpt"])
        field("experienceSource").select_option(value=option["digest"])
        field("experienceFocus").fill("箱")
        field("experienceChoice").select_option("more")
        button("rememberExperience").click()
        expect(growth.locator(".family-topic")).to_have_text("箱")
        expect(growth.locator(".family-counts dd")).to_have_text(["2", "2", "1", "1"])
        inspect_card("growth", growth.locator(".family-next-topic"))
        grown = family()
        assert grown["currentTopics"][0] == dict(topic="箱", source="experience", score=1)
        for key in ("voiceLessons", "voiceSources", "traits", "letter", "consultationCounts"):
            assert grown[key] == linked[key]
        reopen("independent")
        voice.locator("summary").click()
        field("prompt").fill(alias)
        with page.expect_response(d.origin + "/api/resident-voice", timeout=20000) as recall:
            button("askVoice").click()
        assert recall.value.json() == {"answer": learned, "suggestParent": False, "source": "alias"}
        expect(button("askParent")).to_have_count(0)
        assert len(next(c for c in d.state() if c["id"] == "a")["messages"]) == 5
        assert family() == grown
        print("Passed approved paraphrase, experience and offline recall after reload", locale)
    assert d.peer.calls == 3 and not errors, errors
    print("Passed local HimePiyo lesson, draft retention and recall after reload", locale)
    print("Letter home", letter["text"])
    print("Selected reply", passage["excerpt"])
    print("Passed sealed letter, protected draft, explicit send and saved reply", locale)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture", action="store_true", help="Stub only the inference response")
    parser.add_argument("--locale", choices=("ja", "en"), default="ja")
    parser.add_argument("--executable", type=Path, default=d.exe)
    args = parser.parse_args()
    d.exe = args.executable.resolve()
    replies = ["図書館にロッカーを作ろう。", "箱を組み立てた。", "鍵のない棚も試そう。明日、一緒に。"]
    parents = [dict(PARENTS[0], apiProvider="responses"), PARENTS[1]] if args.fixture else PARENTS
    stub = patch.object(d, "complete", side_effect=replies) if args.fixture else nullcontext()
    chromium = os.environ.get("CHROMIUM_PATH") or shutil.which("chromium")
    with (
        stub,
        d.inference(fixture=args.fixture),
        d.server(parents, parent_fixture=args.fixture),
        sync_playwright() as pw,
        pw.chromium.launch(executable_path=chromium) as browser,
    ):
        ja = args.locale == "ja"
        context = browser.new_context(
            locale="ja-JP" if ja else "en-US", viewport={"width": 390 if ja else 1080, "height": 844},
            device_scale_factor=2 if ja else 1,
        )
        context.route(
            "**/*",
            lambda r: r.continue_() if r.request.url.startswith(d.origin + "/") else r.abort(),
        )
        print("Chromium", browser.version, "fixture" if args.fixture else "Qwen " + d.EXPECTED)
        run(context.new_page(), args.locale, args.fixture)


if __name__ == "__main__":
    main()
