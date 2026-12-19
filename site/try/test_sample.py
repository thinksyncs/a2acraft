"""Run with python site/try/test_sample.py. Set UX_OUTPUT_DIR for screenshots and JSON.

To measure a previous site build with the same journey, pass its output directory
and --measure-only. Requires Playwright and Chromium.
"""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from math import dist
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


class StaticFiles(SimpleHTTPRequestHandler):
    def do_GET(self):
        # Match Pages' byte-range support when Chromium seeks in an MP4.
        match = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
        path = Path(self.translate_path(self.path))
        if not match or path.suffix != ".mp4" or not path.is_file():
            return super().do_GET()
        size = path.stat().st_size
        start = int(match[1])
        end = min(int(match[2] or size - 1), size - 1)
        if start > end:
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{size}")
            self.end_headers()
            return
        self.send_response(206)
        self.send_header("Content-Type", "video/mp4")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(end - start + 1))
        self.end_headers()
        with path.open("rb") as stream:
            stream.seek(start)
            try:
                while stream.tell() <= end:
                    block = stream.read(min(65536, end - stream.tell() + 1))
                    if not block:
                        break
                    self.wfile.write(block)
            except (BrokenPipeError, ConnectionResetError):
                # The player may cancel a buffered range when the next scene is selected.
                pass

    def log_message(self, format, *args):
        pass


def visible_choices(page):
    # Count authored controls whose center can actually receive a click.
    # Count a video player once. Its platform-specific controls are browser UI.
    controls = "a[href], button, input, select, textarea, summary, video[controls], [role=button], [role=link]"
    return page.locator(controls).evaluate_all("""elements =>
        elements.filter(el => {
            if (el.matches(':disabled') || el.closest('[inert], [aria-disabled=true]')) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 &&
                el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }).map(el => el.getAttribute('aria-label') || el.textContent.trim())""")


class RevisionPending(Exception):
    pass


def verify_revision(page, revision):
    if revision and page.locator('meta[name="a2acraft-revision"]').evaluate_all("nodes => nodes.map(n => n.content)") != [revision]:
        raise RevisionPending(f"{page.url} is not serving {revision} yet")


def first_reply(page, landing, lang, width, height, revision=None):
    output = os.environ.get("UX_OUTPUT_DIR")
    prefix = None
    if output:
        Path(output).mkdir(parents=True, exist_ok=True)
        prefix = Path(output) / f"web-{lang}-{width}x{height}"
    steps = []

    def activate(target, step):
        rect = target.bounding_box()
        assert 0 <= rect["x"] <= rect["x"] + rect["width"] <= width
        assert 0 <= rect["y"] <= rect["y"] + rect["height"] <= height
        choices = visible_choices(page)
        steps.append({"screen": step, "visible_choices": choices,
                      "center_css_px": [rect["x"] + rect["width"] / 2, rect["y"] + rect["height"] / 2]})
        if prefix:
            page.screenshot(path=f"{prefix}-{step}.png")
        if width == 390:
            target.tap()
        else:
            target.click()

    page.goto(landing)
    verify_revision(page, revision)
    activate(page.locator("a.cta"), "landing")
    page.locator("#village").wait_for()
    verify_revision(page, revision)
    if page.locator("button.ask").count():  # The previous version needed a second click.
        activate(page.locator("button.ask"), "question")
    answer = page.locator("#dialogue .line p").nth(1)
    expect(answer).to_contain_text("横ポケット" if lang == "ja" else "water")
    rect = answer.bounding_box()
    assert 0 <= rect["y"] <= rect["y"] + rect["height"] <= height
    assert page.evaluate("scrollY === 0")
    # Inter-target distance excludes the unknown initial cursor position.
    travel = sum(dist(a["center_css_px"], b["center_css_px"]) for a, b in zip(steps, steps[1:]))
    metrics = {"language": lang, "viewport": [width, height], "activations": len(steps), "steps": steps,
               "inter_target_css_px": round(travel), "reply_visible_choices": visible_choices(page)}
    if prefix:
        page.screenshot(path=f"{prefix}-reply.png")
        Path(f"{prefix}.json").write_text(json.dumps(metrics, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{lang} {width}×{height}: {len(steps)} activation(s), {len(steps[0]['visible_choices'])} landing choices, "
          f"{round(travel)} CSS px between targets")
    return metrics


def watch_village(page, lang):
    names = ("ルカ", "エマ", "シオン") if lang == "ja" else ("Luca", "Emma", "Shion")
    caption = page.locator("#activity-caption")
    toggle = page.locator("#activity-toggle")
    expect(caption).to_have_attribute("aria-live", "off")
    pin_positions = [pin.bounding_box() for pin in page.locator(".pin").all()]
    seen = set()
    for step in range(6):
        actor = step % len(names)
        expect(caption).to_contain_text(names[actor])
        expect(page.locator(".pin").nth(actor).locator(".activity-marker")).to_be_visible()
        expect(page.locator(".pin").first).to_have_attribute("aria-pressed", "true")
        expect(page.locator("#dialogue .line")).to_have_count(0)
        assert page.evaluate("document.activeElement === document.body")
        for before, pin in zip(pin_positions, page.locator(".pin").all()):
            assert pin.bounding_box() == before
            assert pin.evaluate("el => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)); }")
        seen.add(caption.inner_text())
        page.clock.run_for(6500)
    assert len(seen) == 6
    expect(caption).to_contain_text(names[0])
    toggle.click()
    frozen = caption.inner_text()
    page.clock.fast_forward(20000)
    expect(caption).to_have_text(frozen)
    expect(toggle).to_be_focused()
    play = "再生" if lang == "ja" else "Play"
    page.reload()
    expect(toggle).to_have_text(play)
    toggle.click()
    page.clock.run_for(6500)
    expect(caption).to_contain_text(names[1])
    page.emulate_media(reduced_motion="reduce")
    expect(toggle).to_have_text(play)
    page.reload()
    expect(toggle).to_have_text(play)
    page.clock.fast_forward(20000)
    expect(caption).to_contain_text(names[0])


def watch_roadwork(page, lang):
    details = page.locator("#roadwork")
    summary = details.locator("summary")
    button = details.locator("button")
    caption = details.locator("p")
    canvas = details.locator("canvas")
    expect(summary).to_have_text("道路工事を見る" if lang == "ja" else "Watch roadwork")
    expect(canvas).to_be_hidden()
    assert not page.evaluate("performance.getEntriesByType('resource').some(r => r.name.endsWith('/roadwork.js'))")
    page.emulate_media(reduced_motion="reduce")
    summary.click()
    expect(button).to_have_text("次の工程" if lang == "ja" else "Next stage")
    stages = (["西岸に道", "橋脚", "床板", "欄干", "東岸の小道", "両岸の小道"] if lang == "ja" else
              ["west bank", "supports", "Deck boards", "railings", "east bank", "two paths"])
    def patches():
        # Sample the rendered western road, middle of the river, and eastern road.
        return canvas.evaluate("""el => [[.28,.69], [.55,.62], [.80,.54]].map(([x,y]) =>
            Array.from(el.getContext('2d').getImageData(x*el.width,y*el.height,5,5).data).join(','))""")
    before = patches()
    for index, stage in enumerate(stages):
        if index:
            button.click()
        expect(caption).to_contain_text(stage)
        if index == 0:
            page.clock.fast_forward(30000)
            assert patches() == before
        if index == 1:
            west, channel, east = patches()
            assert west != before[0] and channel == before[1] and east == before[2]
        if index == 4:
            assert patches()[1] != before[1] and patches()[2] == before[2]
    assert all(a != b for a, b in zip(before, patches()))
    button.click()  # Replay, then watch the same route advance without stepping.
    page.emulate_media(reduced_motion="no-preference")
    expect(button).to_have_text("一時停止" if lang == "ja" else "Pause")
    button.click()
    page.clock.fast_forward(30000)
    expect(caption).to_contain_text(stages[0])
    button.click()
    summary.click()
    page.clock.fast_forward(30000)
    summary.click()
    expect(caption).to_contain_text(stages[0])
    # Opening a native details dispatches its toggle event asynchronously. Wait for
    # the visible crew to reach the bridge before advancing its running clock.
    expect(caption).not_to_have_text(caption.inner_text(), timeout=10000)
    page.clock.run_for(18000)
    expect(caption).to_contain_text(stages[-1])
    expect(summary).to_be_focused()
    summary.click()


def exercise(browser, origin, lang, width, measure_only):
    mobile = width == 390
    height = 844 if mobile else 800
    context = browser.new_context(viewport={"width": width, "height": height},
                                  locale="en-US" if lang == "ja" else "ja-JP", has_touch=mobile)
    page = context.new_page()
    failures, requests = [], []
    page.on("pageerror", lambda error: failures.append(str(error)))
    page.on("response", lambda res: failures.append(f"HTTP {res.status}") if res.status >= 400 else None)
    page.on("request", lambda request: requests.append((request.method, request.url)))
    try:
        landing = f"{origin}/a2acraft/" + ("en/" if lang == "en" else "")
        metrics = first_reply(page, landing, lang, width, height)
        if measure_only:
            return
        assert metrics["activations"] == 1
        assert len(metrics["steps"][0]["visible_choices"]) <= (7 if mobile else 9)
        expect(page.locator("#conversation")).to_be_focused()
        other = "en" if lang == "ja" else "ja"
        page.locator(f".languages a[lang={other}]").click()
        expect(page.locator("#dialogue .line p").last).to_contain_text("water" if other == "en" else "横ポケット")
        page.locator(".next").click()
        expect(page.locator(f".languages a[lang={lang}]")).to_have_attribute("href", f"?lang={lang}")
        if not mobile:
            page.goto(landing)
            # A fresh keyboard user reaches the sample after the brand and language links.
            for _ in range(4):
                page.keyboard.press("Tab")
                if page.locator("a.cta").evaluate("el => el === document.activeElement"):
                    break
            expect(page.locator("a.cta")).to_be_focused()
            page.keyboard.press("Enter")
            expect(page.locator("#conversation")).to_be_focused()
            page.keyboard.press("Tab")
            expect(page.locator(".reply")).to_be_focused()
            page.keyboard.press("Enter")
            expect(page.locator("#dialogue .line")).to_have_count(4)
        page.goto(landing)
        trailer, tour = page.locator("#trailer-player"), page.locator("#demo-player")
        expect(trailer).to_be_visible()
        expect(tour).to_be_hidden()
        revision = page.locator('meta[name="a2acraft-revision"]')
        cache_key = revision.get_attribute("content")[:12] if revision.count() else "live-1"
        for player, edition in ((trailer, "live"), (tour, "live-tour")):
            assert player.locator("source").get_attribute("src").endswith(f"/a2acraft-{lang}-{edition}.mp4?v={cache_key}")
            # Each locale filmed a different job. Only its own subtitles match the footage.
            expect(player.locator("track")).to_have_count(1)
            track = player.locator(f"track[srclang={lang}]")
            assert track.get_attribute("src").endswith(f"/{edition}-{lang}.vtt?v={cache_key}")
            assert player.get_attribute("poster").endswith(f"/poster-{lang}-live.jpg?v={cache_key}")
            expect(player.locator("track[default]")).to_have_count(0)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        scenes = page.locator('[data-film="demo"] a[data-start]')
        assert scenes.evaluate_all("links => links.map(a => +a.dataset.start)") == [4, 10, 15, 20, 24, 31]
        if trailer.evaluate("""v => v.canPlayType('video/mp4; codecs="avc1.64001f, mp4a.40.2"')"""):
            trailer.evaluate("v => v.muted = true")
            scenes.nth(1).click()
            page.wait_for_function("""() => {
                const v = document.querySelector('#trailer-player');
                return !v.paused && !v.seeking && v.readyState >= 2 && v.currentTime >= 10 && v.currentTime < 13 && Math.abs(v.duration - 40) < .1;
            }""", timeout=15000)
            scenes.last.click()
            page.wait_for_function("""() => {
                const v = document.querySelector('#trailer-player');
                return !v.paused && !v.seeking && v.readyState >= 2 && v.currentTime >= 31 && v.currentTime < 34;
            }""", timeout=15000)
        page.locator('.film-switch a[href="#walkthrough"]').click()
        expect(tour).to_be_visible()
        expect(trailer).to_be_hidden()
        assert trailer.evaluate("v => v.paused")
        expect(tour.locator("track[default]")).to_have_count(0)  # the film carries its own visible subtitles
        expect(page.locator(".read-next a")).to_have_attribute("href", re.compile(f"night/[?]lang={lang}$"))
        chapters = page.locator('#walkthrough a[data-start]')
        starts = [10, 17, 26, 33] if lang == "ja" else [5, 10, 17, 33]
        assert chapters.evaluate_all("links => links.map(a => +a.dataset.start)") == starts + [40, 46, 56, 66]
        if tour.evaluate("""v => v.canPlayType('video/mp4; codecs="avc1.64001f, mp4a.40.2"')"""):
            tour.evaluate("v => v.muted = true")
            chapters.nth(starts.index(17)).click()
            page.wait_for_function("""() => {
                const v = document.querySelector('#demo-player');
                return !v.paused && !v.seeking && v.readyState >= 2 && v.currentTime >= 17 && v.currentTime < 20 && Math.abs(v.duration - 72) < .2;
            }""", timeout=20000)
            chapters.nth(5).click()
            page.wait_for_function("""() => {
                const v = document.querySelector('#demo-player');
                return !v.paused && !v.seeking && v.readyState >= 2 && v.currentTime >= 46 && v.currentTime < 49;
            }""", timeout=15000)
            print(f"Verified chapter playback in both videos for {lang} at {width}px")
        page.reload()
        expect(tour).to_be_visible()
        page.locator('.film-switch a[href="#demo"]').click()
        expect(trailer).to_be_visible()
        expect(tour).to_be_hidden()
        downloads = page.locator(".film-links a[download]")
        expect(downloads).to_have_count(6)
        for offset, player, edition in ((2, trailer, "live"), (4, tour, "live-tour")):
            for index, code in enumerate(("ja", "en")):
                href = downloads.nth(offset + index).get_attribute("href")
                assert href.endswith(f"/{edition}-{code}.vtt?v={cache_key}")
                if code == lang:
                    assert href == player.locator("track").get_attribute("src")
        assert downloads.first.get_attribute("href") == trailer.locator("source").get_attribute("src")
        assert downloads.nth(1).get_attribute("href") == tour.locator("source").get_attribute("src")
        expect(downloads.first).to_be_hidden()
        summary = page.locator(".film-links summary")
        summary.focus()
        page.keyboard.press("Enter")
        expect(downloads.first).to_be_visible()
        expect(downloads.nth(1)).to_be_visible()
        page.clock.install()
        page.goto(f"{origin}/a2acraft/try/?lang={lang}")
        watch_village(page, lang)
        ask = page.locator("button.ask")
        expect(ask).to_be_visible()
        assert ask.bounding_box()["y"] + ask.bounding_box()["height"] < height
        expect(page.locator("html")).to_have_attribute("lang", lang)
        expect(page.locator(".languages [aria-current]")).to_have_attribute("lang", lang)
        expected = {
            "ja": [("山歩きの準備", "横ポケット"), ("花壇の手入れ", "株元の土"), ("読書の感想", "手紙")],
            "en": [("Packing for a hike", "water"), ("Tending the flower bed", "soil"), ("Book club", "letter")],
        }[lang]
        def activate(target):
            if mobile:
                target.tap()
            else:
                target.click()
        for index, (title, answer) in enumerate(expected):
            pin = page.locator(".pin").nth(index)
            activate(pin)
            expect(page.locator("#topic")).to_have_text(title)
            expect(pin).to_have_attribute("aria-pressed", "true")
            question = ask.locator("span").inner_text()
            activate(ask)
            messages = page.locator("#dialogue .line p")
            expect(messages).to_have_count(2)
            expect(messages.first).to_have_text(question)
            expect(messages.last).to_contain_text(answer)
            activate(page.locator(".reply"))
            expect(messages).to_have_count(4)
            if not mobile:
                scene = page.locator(".scene").bounding_box()
                conversation = page.locator(".conversation").bounding_box()
                assert conversation["x"] + conversation["width"] <= scene["x"] + 1
            expect(messages.last).to_have_text("うん、また道で会おうね。" if lang == "ja" else "See you on the trail!")
            activate(page.locator(".next"))
            expect(page.locator(".pin").nth((index + 1) % len(expected))).to_have_attribute("aria-pressed", "true")
        activate(page.locator(".reply"))
        expect(ask).to_be_visible()
        expect(page.locator("#dialogue .line")).to_have_count(0)
        watch_roadwork(page, lang)
        assert page.locator("#own-chat").get_attribute("href") == ("../#install" if lang == "ja" else "../en/#install")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert all(method == "GET" and url.startswith(origin + "/a2acraft/") and
                   "/api/" not in urlsplit(url).path for method, url in requests), requests
        activate(page.locator("#own-chat"))
        expect(page).to_have_url(landing + "#install")
        expect(page.locator(".install a").first).to_have_attribute("href", re.compile(r"/releases/download/.+-notarized\.zip$"))
        page.goto(landing + "#demo")
        page.locator(".read-next a").click()
        expect(page.locator("html")).to_have_attribute("lang", lang)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        for index, number in enumerate(("03", "01", "02")):
            page.locator(".book").nth(index).click()
            page.locator("#reserve").click()
            expect(page.locator(".locker.ready .numeral")).to_have_text(number)
            page.locator(".locker:not(.ready)").first.click()
            expect(page.locator(".locker.ready")).to_be_visible()
            page.locator(".locker.ready").click()
            expected_books = ("星を運ぶ列車", "海をしまう瓶", "森の郵便屋") if lang == "ja" else (
                "The Star Train", "A Bottle of Sea", "Forest Post")
            expect(page.locator(".story h2")).to_have_text(expected_books[index])
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            if lang == "en":
                assert not re.search(r"[ぁ-ヿ一-鿿]", page.locator("body").inner_text())
            page.locator("#another").click()
        assert all(method == "GET" and url.startswith(origin + "/a2acraft/") for method, url in requests), requests
        assert not failures, failures
        print(f"Passed {lang} at {width}px")
    finally:
        context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("build", nargs="?", help="path to a built Pages site")
    parser.add_argument("--measure-only", action="store_true", help="record the journey without enforcing the current UX")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        project = Path(tmp) / "a2acraft"
        if args.build:
            project.symlink_to(Path(args.build).resolve(strict=True), target_is_directory=True)
        else:
            subprocess.run([sys.executable, str(Path(__file__).resolve().parents[1] / "build.py"),
                            str(project)], check=True)
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(StaticFiles, directory=tmp)) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                with sync_playwright() as playwright:
                    chromium = os.environ.get("CHROMIUM_PATH") or shutil.which("chromium")
                    with playwright.chromium.launch(executable_path=chromium) as browser:
                        for lang in ("ja", "en"):
                            for width in (390, 1280):
                                exercise(browser, f"http://127.0.0.1:{server.server_port}", lang, width, args.measure_only)
            finally:
                server.shutdown()
