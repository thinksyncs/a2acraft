"""Exercise the production party and shared context boards in isolation with fictional projects only."""
import os
import re
from pathlib import Path

from playwright.sync_api import expect


PUBLIC = Path(__file__).resolve().parents[2] / "public"
ORIGIN = "https://board.test/"
ART = "assets/notice-board.svg"


def check_boards(browser):
    # Keep the packaged CSS order. The terminal vendor sheet is not part of public/.
    index = (PUBLIC / "index.html").read_text(encoding="utf-8")
    styles = re.findall(r'<link rel="stylesheet" href="/(?!vendor/)((?:plugins/)?[\w-]+\.css)">', index)
    html = '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">' + ''.join(
        f'<link rel="stylesheet" href="/{name}">' for name in styles) + '<body>'
    # Only the two board controls and the DOM hooks used by context-sharing.js.
    toggle = re.search(r'<button [^>]*id="context-board-toggle".*?</button>', index, re.S)[0]
    panel = re.search(r'<section id="context-board-panel".*?</section>', index, re.S)[0]
    html += ('<section id="chat-view" style="position:relative;height:100dvh" hidden><details id="chat-actions" open><summary>⋯</summary>'
             f'{toggle}</details>{panel}<div id="grid"></div></section>'
             '<svg id="context-arrows" hidden></svg><div id="context-transfer-status" hidden></div>'
             '<dialog id="context-share-dialog"><button id="context-share-confirm"></button></dialog>')
    for lang in ("ja", "en"):
        for width, height in ((390, 844), (1280, 860)):
            with browser.new_context(viewport={"width": width, "height": height},
                                     locale=lang, service_workers="block") as context:
                _exercise(context, html, styles, lang, width)


def _check_painted_title(panel):
    # Visible DOM text can still render blank when no installed font has the glyphs.
    title = panel.locator("header h2")
    expect(title).to_be_visible()
    title.evaluate("() => document.fonts.ready")
    painted = title.screenshot(animations="disabled")
    blank = title.screenshot(animations="disabled", style="""
        header h2, header h2 * { color:transparent!important; text-shadow:none!important; }
    """)
    assert painted != blank, "Board heading is blank"


def _exercise(context, html, styles, lang, width):
    errors, served = [], set()

    def fulfill(route):
        request = route.request
        if request.method == "GET" and request.url.startswith(ORIGIN):
            name = request.url[len(ORIGIN):]
            if not name:
                return route.fulfill(content_type="text/html", body=html)
            # village.css loads the shared card styles through @import.
            if name in styles or name == "map-conversation-card.css" or re.fullmatch(
                r"(?!app\.js$)[\w-]+\.js|(?:assets|fonts)/[\w.-]+\.(?:woff2?|ttf|svg|png|webp|jpe?g)", name
            ):
                file = PUBLIC / name
                if (not file.parent.is_symlink() and not file.is_symlink()
                        and file.is_file() and file.resolve().is_relative_to(PUBLIC)):
                    served.add(name)
                    return route.fulfill(path=file)
        errors.append(f"Unexpected request: {request.method} {request.url}")
        route.abort()

    context.route("**/*", fulfill)
    context.route_web_socket("**/*", lambda socket: socket.close())
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(ORIGIN)
    page.evaluate("""async lang => {
        const {setLocale} = await import('/i18n.js');
        await setLocale(lang);
        const {createAgentBoard} = await import('/agent-board.js');
        const projects = [];
        const board = createAgentBoard({
            demo: true, getState: () => ({}), getProjects: () => projects,
            onChat: id => { window.openedChat = id; }
        });
        board.open();
        window.addProjects = () => {
            projects.push(
                {id:'port', name:'HarborEditorialAndAccessibilityReviewTeam2026', jobs:[{conversationId:'map'}]},
                {id:'mill', name:'Mill', jobs:[{conversationId:'route'}]}
            );
            board.open();
        };
    }""", lang)
    board = page.locator("#agent-board")
    notes = board.locator(".agent-board-note")
    expect(board).to_be_visible()
    expect(notes).to_have_count(0)
    status = board.locator(".agent-board-status")
    expect(status).to_have_attribute("data-state", "empty")
    expect(status).not_to_be_empty()
    page.evaluate("window.addProjects()")
    expect(notes).to_have_count(2)
    expect(status).to_have_attribute("data-state", "ready")
    expect(board.locator("article[data-kind=handoff]")).to_contain_text("HarborEditorial")
    assert "app.js" not in served
    assert ("隊の掲示板" in board.inner_text()) == (lang == "ja")
    if lang == "en":
        assert not re.search(r"[ぁ-ヿ一-鿿]", board.inner_text())
    page.evaluate("document.fonts.ready")
    page.wait_for_function("url => performance.getEntriesByName(url).length > 0", arg=ORIGIN + ART)
    assert ART in served
    _check_painted_title(board)
    assert board.locator("header").evaluate("""(el, art) => {
        const css = getComputedStyle(el, '::before');
        return css.backgroundImage.includes(art) && parseFloat(css.width) > 0 && css.display !== 'none';
    }""", ART)
    assert board.evaluate("""el => {
        const r = el.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight &&
            el.scrollWidth <= el.clientWidth + 1 &&
            [...el.querySelectorAll('article, h2, h3, article p')].every(n =>
                n.scrollWidth <= n.clientWidth + 1 && parseFloat(getComputedStyle(n).fontSize) >= 14) &&
            [...el.querySelectorAll('article button')].every(n => n.getBoundingClientRect().height >= 44);
    }"""), (lang, width)
    if output := os.environ.get("UX_OUTPUT_DIR"):
        Path(output).mkdir(exist_ok=True, parents=True)
        page.screenshot(path=Path(output) / f"board-{lang}-{width}.png", animations="disabled")
    board.locator("select").select_option("shared")
    expect(notes).to_have_count(1)
    expect(notes).to_have_attribute("data-kind", "finding")
    board.locator("select").select_option("all")
    expect(notes).to_have_count(2)
    board.locator("article[data-kind=handoff] button").click()
    expect(board).to_be_hidden()
    assert page.evaluate("window.openedChat") == "map"
    _shared_notes(page, lang, width)
    assert not errors, errors
    print(f"Passed boards {lang} at {width}px")


def _shared_notes(page, lang, width):
    page.evaluate("""async () => {
        document.getElementById('chat-view').hidden = false;
        await import('/i18n-shell.js');
        const {initContextSharing} = await import('/context-sharing.js');
        const en = document.documentElement.lang === 'en';
        const titles = ['RiverCrossingAccessibilityAndWayfindingReview2026', en ? 'Field notes' : '現地メモ'];
        let entries = ['attached','pending'].map((status, i) => ({
            id:status, status, sourceTitle:titles[i], targetTitle:titles[1-i],
            preview:'Sample-'.repeat(40), characters:280
        }));
        window.apiCalls = [];
        const sharing = initContextSharing({
            demo:true, available:()=>true, getChats:()=>[], getBoard:()=>entries,
            onBoard:next=>{entries = next; sharing.render();},
            api:path=>window.apiCalls.push(path), notify:message=>{throw Error(message);}
        });
        sharing.render();
    }""")
    panel = page.locator("#context-board-panel")
    toggle = page.locator("#context-board-toggle")
    expect(panel).to_be_hidden()
    expect(page.locator("#context-pending")).to_have_text("1")
    toggle.click()
    expect(panel.locator("#context-board-close")).to_be_focused()
    expect(toggle).to_have_attribute("aria-expanded", "true")
    expect(panel).to_be_visible()
    _check_painted_title(panel)
    pending = panel.locator('.context-record[data-state="pending"]')
    attached = panel.locator('.context-record[data-state="attached"]')
    expect(pending).to_be_visible()
    expect(pending.locator("pre")).to_be_hidden()
    expect(attached).to_be_visible()
    expect(attached.locator("[data-context-cancel]")).to_have_count(0)
    expect(panel.locator("details[open]")).to_have_count(0)
    if lang == "en":
        assert not re.search(r"[ぁ-ヿ一-鿿]", panel.inner_text())
    pending.locator("summary").click()
    expect(pending.locator("pre")).to_be_visible()
    expect(pending.locator("pre")).to_have_text("Sample-" * 40)
    assert panel.evaluate("""panel => [panel, ...panel.querySelectorAll('article, pre')].every(
        el => el.scrollWidth <= el.clientWidth + 1)"""), (lang, width)
    if output := os.environ.get("UX_OUTPUT_DIR"):
        panel.screenshot(path=Path(output) / f"shared-notes-{lang}-{width}.png", animations="disabled")
    pending.locator("[data-context-cancel]").click()
    expect(pending).to_have_count(0)
    expect(attached).to_be_visible()
    expect(page.locator("#context-pending")).to_have_text("0")
    panel.locator("#context-board-close").click()
    expect(panel).to_be_hidden()
    expect(toggle).to_have_attribute("aria-expanded", "false")
    expect(page.locator("#chat-actions > summary")).to_be_focused()
    assert page.evaluate("window.apiCalls") == []


if __name__ == "__main__":
    import shutil
    from playwright.sync_api import sync_playwright

    with sync_playwright() as playwright:
        chrome = os.environ.get("CHROMIUM_PATH") or shutil.which("google-chrome") or shutil.which("chromium")
        with playwright.chromium.launch(executable_path=chrome) as browser:
            check_boards(browser)
