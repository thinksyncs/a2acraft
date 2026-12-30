"""One isolated work turn. Only the provider and its file write are synthetic."""
import json
from playwright.sync_api import expect


class WorkVillageCheck:
    def prepare(self, folder):
        self.folder = folder
        self.control = folder / "work-village.json"
        self.configure(True)
        return {"A2ACRAFT_FIXTURE_CONTROL": str(self.control)}

    def configure(self, hold):
        temp = self.control.with_suffix(".tmp")
        temp.write_text(json.dumps({"autoComplete": True, "localWork": True, "holdTurnCompletions": hold}))
        temp.replace(self.control)

    def check(self, page, origin, output):
        output.mkdir(parents=True, exist_ok=True)
        errors, posts = [], []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("request", lambda r: posts.append(r.url.split("/api/")[-1])
                if r.method == "POST" and "/api/" in r.url else None)
        page.route("**/api/local/models", lambda route: route.fulfill(json={
            "models": [{"name": "a2acraft-builtin:qwen2.5-0.5b", "label": "Qwen2.5 0.5B"}],
            "selectedModel": "a2acraft-builtin:qwen2.5-0.5b"
        }))
        page.goto(origin + "/?desktop=1")
        prompt = page.locator("#prompt")
        expect(prompt).to_be_focused()
        page.locator("#chat-chatgpt-login").click()
        page.locator("#inline-cloud-choice-accept").click()
        scope = page.locator("#chat-scope")
        expect(scope).to_have_attribute("data-work", "false")
        chat_id = page.locator("#mobile-chat").input_value()
        assert chat_id and "/" not in chat_id and ".." not in chat_id
        ja = page.locator("html").get_attribute("lang") == "ja"
        draft = "観察した野鳥を記録して。" if ja else "Save my bird sightings."
        prompt.fill(draft)
        scope.click()
        expect(page.locator("#royal-permissions .royal-tools")).to_be_hidden()
        page.screenshot(path=output / "permission.png")
        page.locator("#royal-confirm").click()
        expect(scope).to_have_attribute("data-work", "true")
        expect(prompt).to_have_value(draft)
        assert "send" not in posts
        start = page.url
        with page.expect_response(lambda r: r.url.endswith("/api/send")) as sent:
            page.locator("#send-btn").click()
        assert sent.value.ok
        strip = page.locator("#work-results-open")
        expect(strip).to_contain_text("作業中" if ja else "Working")
        page.screenshot(path=output / "working.png")
        (self.folder / "workspace" / "chats" / chat_id / "birds.txt").write_text("White wagtail")
        self.configure(False)
        expect(strip).to_contain_text("工房に成果物" if ja else "Work saved")
        assert page.url == start and page.locator("#chat-view").is_visible()
        assert "resident-work/list" not in posts
        direct = page.locator("#work-results-current")
        expect(direct).to_be_in_viewport(ratio=1)
        page.screenshot(path=output / "saved.png")
        direct.click()
        viewer = page.locator("#resident-work")
        expect(viewer.locator("[data-open-work]")).to_have_count(1)
        page.locator("#resident-work-close").click()
        prompt.fill("Draft 2")
        clicks = lambda: page.evaluate("JSON.parse(sessionStorage.getItem('ux-clicks') || '[]').length")
        before = clicks()
        strip.click()
        gallery = page.locator("#work-results")
        expect(gallery.locator("article")).to_have_count(1)
        assert gallery.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        page.screenshot(path=output / "gallery.png")
        gallery.locator("article .harvest-primary").click()
        viewer.locator("[data-open-work]").click()
        expect(viewer.locator("pre")).to_have_text("White wagtail")
        assert clicks() - before == 3
        page.screenshot(path=output / "opened.png")
        page.locator("#resident-work-close").click()
        gallery.locator("header button").click()
        expect(prompt).to_have_value("Draft 2")
        page.locator("#workspace-map-tab").click()
        page.locator("#village-results-open").click()
        expect(gallery.locator("article")).to_have_count(1)
        assert posts.count("send") == 1 and posts.count("castle/permit") == 1
        assert not errors, errors
