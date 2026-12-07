"""Check the owner's read-only village view against two isolated agent profiles."""
import json
from pathlib import Path
import subprocess

from playwright.sync_api import expect


def village_agent_exchange_fixture(root):
    def command(profile, operation, **args):
        result = subprocess.run(
            ["node", str(root / "agent-exchange-cli.mjs"), "--profile", str(profile)],
            input=json.dumps({"command": operation, "args": args}), text=True, capture_output=True, timeout=15,
        )
        assert result.returncode == 0, f"{operation}: {result.stdout or result.stderr}"
        return json.loads(result.stdout)["result"]

    def prepare(folder):
        nonlocal alice, bob, alice_id, bob_id, shared
        alice, bob = folder / "agent-exchange", folder / "other-profile"
        shared = folder / "shared-question-folder"
        shared.mkdir(mode=0o700)
        alice_card = command(alice, "init", name="Alice")["card"]
        bob_card = command(bob, "init", name="Bob")["card"]
        alice_id, bob_id = alice_card["id"], bob_card["id"]
        command(alice, "pair", card=bob_card, folder=str(shared))
        command(bob, "pair", card=alice_card, folder=str(shared))
        return {}

    alice = bob = alice_id = bob_id = shared = None

    def check(page, origin, output):
        output = Path(output)
        output.mkdir(parents=True, exist_ok=True)
        endpoint = origin + "/api/agent-exchange"
        hits = []
        page.on("request", lambda req: hits.append(req.method) if req.url == endpoint else None)
        page.goto(origin + "/?demo=1&village=sample")
        expect(page.locator("#history-village")).to_be_visible()
        assert not hits, "The sample village fetched private exchange records"

        offline = shared.with_name("suspended-question-folder")
        shared.rename(offline)
        page.goto(origin + "/?desktop=1")
        with page.expect_response(endpoint):
            page.locator("#workspace-map-tab").click()
        entry = page.locator("#village-exchanges")
        expect(entry).to_contain_text("他の村との質問（0件）")
        expect(entry).to_contain_text("同期できない村があります")
        entry.click()
        dialog = page.locator("#village-exchange-dialog")
        expect(dialog.get_by_role("status")).to_have_text("同期できない村があります。自動で再試行します。")
        expect(dialog.get_by_role("button", name="閉じる")).to_be_focused()
        offline.rename(shared)
        question = "Who checked <script>the gate</script>?"
        command(bob, "ask", peer=alice_id, id="gate", text=question)
        expect(entry).to_contain_text("Bob", timeout=20_000)
        expect(dialog.get_by_text(question, exact=True)).to_be_visible()
        expect(dialog.get_by_role("button", name="閉じる")).to_be_focused()
        expect(dialog.get_by_text("他の村から自分の村へ", exact=True)).to_be_visible()
        expect(dialog.get_by_role("status").filter(has_text="この村のエージェントの受領待ち")).to_be_visible()
        assert command(bob, "status", peer=alice_id, id="gate")["request"]["receivedAt"] is None
        ids = dialog.locator("details")
        ids.locator("summary").click()
        expect(ids.get_by_text("gate", exact=True)).to_be_visible()
        expect(ids.locator("summary")).to_be_focused()

        command(alice, "inbox")
        expect(dialog.get_by_text("回答待ち", exact=True)).to_be_visible(timeout=20_000)
        expect(dialog.get_by_text("エージェントの受領日時", exact=True)).to_be_visible()
        answer = "Confirmed by Casey."
        # The opposite direction may use the same caller-supplied request ID.
        command(alice, "ask", peer=bob_id, id="gate", text="Who checked the roof?")
        command(bob, "decline", peer=alice_id, id="gate", text="Unavailable today.")
        expect(entry).to_contain_text("辞退", timeout=20_000)
        expect(ids).to_have_js_property("open", True)
        expect(ids.locator("summary")).to_be_focused()
        expect(dialog.get_by_text(question, exact=True)).to_be_visible()
        options = dialog.get_by_role("combobox")
        options.select_option(label="Bob · 辞退 · Who checked the roof?")
        expect(dialog.get_by_text("自分の村から他の村へ", exact=True)).to_be_visible()
        expect(dialog.get_by_text("Unavailable today.", exact=True)).to_be_visible()
        # A reply to the older question leads the village summary without replacing
        # the question the observer is reading or moving keyboard focus.
        options.focus()
        command(alice, "answer", peer=bob_id, id="gate", text=answer)
        expect(entry).to_contain_text("回答済み", timeout=20_000)
        expect(options.locator("option").first).to_contain_text(question)
        expect(dialog.get_by_text("Unavailable today.", exact=True)).to_be_visible()
        expect(options).to_be_focused()
        expect(dialog.locator("script")).to_have_count(0)
        page.screenshot(path=output / "declined-ja.png")
        page.keyboard.press("Escape")
        expect(entry).to_be_focused()
        assert set(hits) == {"GET"}

        with page.context.browser.new_context(locale="en-US", viewport={"width": 390,"height": 844}) as english:
            english.add_cookies(page.context.cookies(origin))
            village = english.new_page()
            village.goto(origin + "/?view=village")
            village.locator("#village-exchanges").click()
            detail = village.locator("#village-exchange-dialog")
            expect(detail.get_by_role("heading", name="Questions with other villages")).to_be_visible()
            expect(detail.get_by_text(answer, exact=True)).to_be_visible()
            detail.get_by_role("combobox").select_option(label="Bob · Declined · Who checked the roof?")
            expect(detail.get_by_text("Declined", exact=True)).to_be_visible()
            expect(detail.get_by_text("Unavailable today.", exact=True)).to_be_visible()
            assert village.evaluate("document.documentElement.scrollWidth <= innerWidth")
            village.screenshot(path=output / "declined-en.png")

        # Hold one exchange poll open to exercise the actual browser timeout.
        # Polling must resume automatically without leaving and reopening the village.
        entry.click()
        options.select_option(label="Bob · 辞退 · Who checked the roof?")
        options.focus()
        shared.rename(offline)
        held_polls = []
        page.route(endpoint, lambda route: held_polls.append(route), times=1)
        expect(dialog.get_by_text("更新できません。最後に取得した記録を表示しています。", exact=True)).to_be_visible(timeout=25_000)
        held_polls.pop().abort()
        expect(dialog.get_by_text("Unavailable today.", exact=True)).to_be_visible()
        expect(options).to_be_focused()
        cached_notice = dialog.get_by_text("相手の村と同期できません。最後に確認した記録です。", exact=True)
        expect(cached_notice).to_be_visible(timeout=20_000)
        expect(dialog.get_by_text("Unavailable today.", exact=True)).to_be_visible()
        page.screenshot(path=output / "cached-ja.png")
        offline.rename(shared)
        expect(cached_notice).to_be_hidden(timeout=20_000)
        expect(dialog.get_by_text("Unavailable today.", exact=True)).to_be_visible()
        expect(options).to_be_focused()
        print("Passed village exchange delivery, read-only receipt, focus, English/Japanese details and automatic polling recovery")

    return prepare, check
