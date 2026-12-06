"""Check the owner's read-only village view against two isolated agent profiles."""
import json
from pathlib import Path
import subprocess

from playwright.sync_api import expect


def village_agent_exchange_fixture(root):
    def command(profile, operation, **args):
        result = subprocess.run(
            ["node", str(root / "agent-exchange-cli.mjs"), "--profile", str(profile)],
            input=json.dumps({"command": operation, "args": args}), text=True, capture_output=True, check=True,
        )
        return json.loads(result.stdout)["result"]

    def prepare(folder):
        nonlocal alice, bob, alice_id, bob_id
        alice, bob = folder / "agent-exchange", folder / "other-profile"
        shared = folder / "shared-question-folder"
        shared.mkdir(mode=0o700)
        alice_card = command(alice, "init", name="Alice")["card"]
        bob_card = command(bob, "init", name="Bob")["card"]
        alice_id, bob_id = alice_card["id"], bob_card["id"]
        command(alice, "pair", card=bob_card, folder=str(shared))
        command(bob, "pair", card=alice_card, folder=str(shared))
        return {}

    alice = bob = alice_id = bob_id = None

    def check(page, origin, output):
        output = Path(output)
        output.mkdir(parents=True, exist_ok=True)
        endpoint = origin + "/api/agent-exchange"
        hits = []
        page.on("request", lambda req: hits.append(req.method) if req.url == endpoint else None)
        page.goto(origin + "/?demo=1&village=sample")
        expect(page.locator("#history-village")).to_be_visible()
        assert not hits, "The sample village fetched private exchange records"

        page.goto(origin + "/?desktop=1")
        with page.expect_response(endpoint):
            page.locator("#workspace-map-tab").click()
        entry = page.locator("#village-exchanges")
        expect(entry).to_be_hidden()
        question = "Who checked <script>the gate</script>?"
        command(bob, "ask", peer=alice_id, id="gate", text=question)
        expect(entry).to_contain_text("Bob", timeout=20_000)
        entry.click()
        dialog = page.locator("#village-exchange-dialog")
        expect(dialog.get_by_text(question, exact=True)).to_be_visible()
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
        command(alice, "answer", peer=bob_id, id="gate", text=answer)
        # The opposite direction may use the same caller-supplied request ID.
        command(alice, "ask", peer=bob_id, id="gate", text="Who checked the roof?")
        command(bob, "decline", peer=alice_id, id="gate", text="Unavailable today.")
        expect(dialog.get_by_text(answer, exact=True)).to_be_visible(timeout=20_000)
        expect(ids).to_have_js_property("open", True)
        expect(ids.locator("summary")).to_be_focused()
        expect(dialog.get_by_text(question, exact=True)).to_be_visible()
        options = dialog.get_by_role("combobox")
        options.select_option(label="Bob · 辞退 · Who checked the roof?")
        expect(dialog.get_by_text("自分の村から他の村へ", exact=True)).to_be_visible()
        expect(dialog.get_by_text("Unavailable today.", exact=True)).to_be_visible()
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
            expect(detail.get_by_text("Declined", exact=True)).to_be_visible()
            expect(detail.get_by_text("Unavailable today.", exact=True)).to_be_visible()
            assert village.evaluate("document.documentElement.scrollWidth <= innerWidth")
            village.screenshot(path=output / "declined-en.png")
        print("Passed village exchange delivery, read-only receipt, focus preservation and English/Japanese details")

    return prepare, check
