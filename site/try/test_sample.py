"""Run with python site/try/test_sample.py, Playwright and Chromium installed."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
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
    def log_message(self, format, *args):
        pass


def exercise(browser, origin, lang, width):
    mobile = width == 390
    context = browser.new_context(viewport={"width": width, "height": 844},
                                  locale="en-US" if lang == "ja" else "ja-JP", has_touch=mobile)
    page = context.new_page()
    failures, requests = [], []
    page.on("pageerror", lambda error: failures.append(str(error)))
    page.on("response", lambda res: failures.append(f"HTTP {res.status}") if res.status >= 400 else None)
    page.on("request", lambda request: requests.append((request.method, request.url)))
    try:
        landing = f"{origin}/a2acraft/" + ("en/" if lang == "en" else "")
        page.goto(landing)
        page.locator("a.cta").click()
        expect(page).to_have_url(f"{origin}/a2acraft/try/?lang={lang}")
        ask = page.locator("button.ask")
        expect(ask).to_be_visible()
        assert ask.bounding_box()["y"] + ask.bounding_box()["height"] < 844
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
                assert scene["x"] + scene["width"] <= page.locator(".conversation").bounding_box()["x"] + 1
            expect(messages.last).to_have_text("うん、また道で会おうね。" if lang == "ja" else "See you on the trail!")
            activate(page.locator(".next"))
            expect(page.locator(".pin").nth((index + 1) % len(expected))).to_have_attribute("aria-pressed", "true")
        activate(page.locator(".reply"))
        expect(ask).to_be_visible()
        expect(page.locator("#dialogue .line")).to_have_count(0)
        assert page.locator("#own-chat").get_attribute("href") == ("../#install" if lang == "ja" else "../en/#install")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert all(method == "GET" and url.startswith(origin + "/a2acraft/") and
                   "/api/" not in urlsplit(url).path for method, url in requests), requests
        activate(page.locator("#own-chat"))
        expect(page).to_have_url(landing + "#install")
        expect(page.locator(".install a").first).to_have_attribute("href", re.compile(r"/releases/download/.+-notarized\.zip$"))
        assert not failures, failures
        print(f"Passed {lang} at {width}px")
    finally:
        context.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        project = Path(tmp) / "a2acraft"
        if len(sys.argv) == 2:
            project.symlink_to(Path(sys.argv[1]).resolve(strict=True), target_is_directory=True)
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
                                exercise(browser, f"http://127.0.0.1:{server.server_port}", lang, width)
            finally:
                server.shutdown()
