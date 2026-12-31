"""Seven turns in one chat. Only the provider and its file write are synthetic."""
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
        readers = page.locator("#royal-readers")
        expect(readers).not_to_be_checked()
        readers.check()
        page.screenshot(path=output / "permission.png")
        page.locator("#royal-confirm").click()
        expect(scope).to_have_attribute("data-work", "true")
        expect(prompt).to_have_value(draft)
        assert "send" not in posts
        start = page.url
        strip = page.locator("#work-results-open")

        def start_turn():
            # "Working" includes startup. Simulate the provider's write only
            # after the server has recorded the baseline and started the turn.
            with page.expect_response(lambda r: r.url.endswith("/api/send")) as sent:
                page.locator("#send-btn").click()
            assert sent.value.ok
            expect(strip).to_contain_text("作業中" if ja else "Working")

        start_turn()
        page.screenshot(path=output / "working.png")
        (self.folder / "workspace" / "chats" / chat_id / "birds.txt").write_text("White wagtail")
        self.configure(False)
        expect(strip).to_contain_text("工房に成果物" if ja else "Work saved")
        assert page.url == start and page.locator("#chat-view").is_visible()
        assert "resident-work/list" not in posts
        direct = page.locator("#work-results-current")
        expect(direct).to_be_in_viewport(ratio=1)
        expect(page.locator("#toast")).to_be_hidden()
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
        # Compare rasterized pixels as well as the visible counts, not the scene ID.
        def pixels():
            return strip.locator("canvas").evaluate("el => el.toDataURL()")

        scenes = {pixels()}
        self.configure(True)
        prompt.fill("図鑑の続きも保存して。" if ja else "Update the field guide.")
        start_turn()
        doc = ("# 湖畔\n- [ ] 地図を描く\n朝の六時、東岸から出発。\n水面にカモが三羽。\n"
               "アオサギは浅瀬で魚を待つ。\n杭の上にカワセミ。\n木道を北へ進む。\n"
               "## 森\n- [ ] 写真を選ぶ\n七時、森の入口に到着。\n林道で小さな群れを発見。\n"
               "枝先にシジュウカラ。\n幹を登るコゲラを撮影。\n次は夕方に訪ねたい。" if ja
               else "# Lake\n- [ ] Draw a map\n" + "Sightings\n"*5 + "## Woods\n- [ ] Pick photos\n" + "Finches\n"*5)
        guide = self.folder / "workspace" / "chats" / chat_id / "birds.txt"
        guide.write_text(doc, encoding="utf-8")
        self.configure(False)
        expect(strip).to_contain_text("住民から二つの案" if ja else "Two suggestions")
        scenes.add(pixels())
        prompt.fill("Draft 3")
        before = clicks()
        strip.click()
        expect(gallery.locator(".harvest-report")).to_contain_text("意見" if ja else "Two proposals")
        page.screenshot(path=output / "proposals.png")
        gallery.locator(".harvest-note").click()
        desk = viewer.locator(".reading-desk")
        expect(desk).to_have_attribute("data-mode", "none")
        assert clicks() - before == 2
        assert viewer.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        if ja:
            # A text assertion alone cannot distinguish two identical missing-glyph boxes.
            assert viewer.locator("pre").evaluate("""async el => {
                await document.fonts.ready;
                const canvas = document.createElement("canvas");
                canvas.width = canvas.height = 40;
                const ctx = canvas.getContext("2d");
                ctx.font = "500 24px " + getComputedStyle(el).fontFamily;
                function glyph(c) {
                    ctx.clearRect(0, 0, 40, 40);
                    ctx.fillText(c, 3, 28);
                    return canvas.toDataURL();
                }
                return new Set(["", "森", "鳥", "湖"].map(glyph)).size === 4;
            }"""), "Japanese document body needs distinct, visible glyphs"
        page.screenshot(path=output / "readers.png")
        desk.get_by_role("button", name="章ごとに見る" if ja else "By section").click()
        expect(desk.locator(".reading-links button")).to_have_count(2)
        expect(desk.locator(".reading-links button").last).to_contain_text("森" if ja else "Woods")
        desk.get_by_role("button", name="未完了をまとめる" if ja else "Open tasks").click()
        desk.locator(".reading-links button").last.click()
        expect(viewer.locator("mark")).to_contain_text("写真" if ja else "photos")
        page.locator("#resident-work-close").click()
        gallery.locator(".harvest-note").click()
        expect(desk).to_have_attribute("data-mode", "pending")
        page.screenshot(path=output / "selected.png")
        page.locator("#resident-work-close").click()
        gallery.locator("header button").click()
        expect(prompt).to_have_value("Draft 3")

        # Finishing the tasks settles the disagreement. Continue without a new
        # conversation or another permission prompt, using the same file.
        for delivery in range(3, 8):
            self.configure(True)
            prompt.fill(f"観察記録を更新して。第{delivery}版" if ja else f"Update the log, revision {delivery}.")
            start_turn()
            updated = doc.replace("[ ]", "[x]") + f"\n{delivery}"
            guide.write_text(updated, encoding="utf-8")
            self.configure(False)
            expect(strip).to_contain_text(f"納品{delivery}回" if ja else f"Village results · {delivery}")
            scenes.add(pixels())
        assert len(scenes) == 7
        expect(page.locator("#mobile-chat")).to_have_value(chat_id)
        strip.click()
        expect(gallery.locator("article")).to_have_count(1)
        expect(gallery.locator(".harvest-report")).to_contain_text("目次" if ja else "indexed")
        page.screenshot(path=output / "seventh.png")
        gallery.locator(".harvest-note").click()
        expect(desk).to_have_attribute("data-mode", "none")
        expect(desk.get_by_role("button", name="未完了をまとめる" if ja else "Open tasks")).to_have_count(0)
        expect(viewer.locator("pre")).to_have_text(updated)
        page.locator("#resident-work-close").click()
        gallery.locator("header button").click()
        page.locator("#workspace-map-tab").click()
        page.locator("#village-results-open").click()
        expect(gallery.locator("article")).to_have_count(1)
        assert posts.count("send") == 7 and posts.count("castle/permit") == 1
        assert not errors, errors


def restored_village(seed_projects, folder):
    """Restore synthetic saved work alongside the existing PR regression fixture."""
    seed_projects(folder)
    roster = folder / "conversations.json"
    chats = json.loads(roster.read_text(encoding="utf-8"))
    items = []
    for i, (name, title) in enumerate([("リン", "水鳥図鑑 · 湖の地図"), ("カイ", "水鳥図鑑 · 写真帳")]):
        actor = f"birds-{i}"
        chats.append(dict(id=actor, title=title, characterName=name, messages=[], status="completed",
                          workMode="work", workPermitFor=actor, workRevisions=[str(i+1)*64],
                          workshop=dict(owner=actor, total=[4, 3][i], turn="step-"+actor)))
        steps = [dict(id=f"s{j}", conversationId=f"birds-{j}", status="completed") for j in range(i+1)]
        run = dict(id=f"run-{i}", status="completed", completedAt=1700000000000, steps=steps)
        items.append(dict(id=f"job-{i}", title=["湖畔で見つけた鳥を記録", "二人で図鑑を編集"][i],
                          description="", status="done", assignee=dict(type="party" if i else "chat",
                                                                      conversationId=actor), runs=[run]))
    roster.write_text(json.dumps(chats), encoding="utf-8")
    (folder/"todos.json").write_text(json.dumps(dict(version=1, revision=2, items=items)), encoding="utf-8")
    return {}


def check_restored_village(page, origin, output):
    output.mkdir(parents=True, exist_ok=True)
    requests = []
    page.on("request", lambda r: requests.append(r.url.split("/api/")[-1])
            if r.method == "POST" and "/api/" in r.url else None)
    page.goto(origin + "/?desktop=1")
    page.locator("#workspace-map-tab").click()
    page.locator("#village-results-open").click()
    view = page.locator("#work-results")
    expect(view.locator("[data-built=true]")).to_have_count(4)
    expect(view.locator("article")).to_have_count(5)
    expect(view.locator("aside")).to_contain_text("水鳥図鑑")
    page.screenshot(path=output/"landmarks.png")
    view.locator("input").fill("写真帳")
    expect(view.locator("article")).to_have_count(1)
    expect(view.locator("article")).to_contain_text("カイ")
    view.locator("input").fill("灯台")
    expect(view.locator("article")).to_have_count(1)
    expect(view.locator("article")).to_contain_text("Mac版を配布")
    view.locator("header button").click()
    fit = page.locator("#village-fit")
    expect(fit).to_be_visible()
    assert fit.evaluate("""el => {
        const r=el.getBoundingClientRect(), box=document.querySelector('#village-context').getBoundingClientRect();
        return (box.right<=r.left || box.left>=r.right || box.bottom<=r.top || box.top>=r.bottom);
    }""")
    assert not set(requests).intersection({"send", "resident-work/list", "resident-work/open", "castle/permit"})
