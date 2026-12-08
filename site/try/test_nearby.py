"""Exercise inline conversation cards on a local build or a deployed Pages URL."""
import argparse
from contextlib import contextmanager
from functools import partial
from http.server import ThreadingHTTPServer
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from threading import Thread
from urllib.parse import urljoin

from playwright.sync_api import expect, sync_playwright

from test_sample import StaticFiles, verify_revision


def read_nearby_conversations(page, lang, output):
    nearby = page.locator("#nearby")
    cards = nearby.locator(".village-context-stop")
    expect(cards.first).to_be_hidden()
    summary = nearby.locator("summary")
    summary.focus()
    summary.press("Enter")
    expect(cards).to_have_count(2)
    toggles = cards.locator("button.village-context-row")
    bodies = cards.locator(".village-context-body")
    expect(nearby.locator(".village-context-title")).to_have_count(1)
    first, second = toggles.all()
    assert [card.get_attribute("data-conversation-id") for card in cards.all()] == ["village-demo-18", "village-demo-30"]
    assert first.inner_text() != second.inner_text()
    assert all(toggle.bounding_box()["height"] >= 44 for toggle in (first, second))
    if output:
        prefix = Path(output) / f"nearby-{lang}-{page.viewport_size['width']}"
        nearby.screenshot(path=f"{prefix}-preview.png")
    first.focus()
    first.press("Enter")
    expect(bodies.first).to_contain_text("写真一覧の画面実装" if lang == "ja" else "photo gallery")
    second.click()
    expect(bodies.last).to_contain_text("画像表示のレビュー" if lang == "ja" else "image display")
    expect(first).to_have_attribute("aria-expanded", "true")
    expect(second).to_be_focused()
    if output:
        nearby.screenshot(path=f"{prefix}-expanded.png")
    second.press("Escape")
    expect(second).to_have_attribute("aria-expanded", "false")
    expect(first).to_have_attribute("aria-expanded", "true")
    expect(second).to_be_focused()
    assert not page.locator("dialog[open]").count()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    size = nearby.locator("select")
    preview = cards.last.locator(".village-context-preview")
    message = cards.first.locator(".village-context-message").first
    size.select_option("large")
    expect(preview).to_have_css("font-size", "18px")
    expect(message).to_have_css("font-size", "18px")
    page.goto(page.url.split("#")[0] + "#nearby")
    page.reload()
    expect(nearby).to_have_attribute("open", "")
    expect(size).to_have_value("large")
    expect(preview).to_have_css("font-size", "18px")
    size.select_option("small")
    expect(preview).to_have_css("font-size", "13px")
    size.select_option("standard")
    expect(preview).to_have_css("font-size", "14px")
    summary.click()


@contextmanager
def sample_site(public_url, revision):
    if public_url:
        yield public_url.rstrip("/") + "/"
        return
    with tempfile.TemporaryDirectory() as temp:
        project = Path(temp) / "a2acraft"
        build = Path(__file__).resolve().parents[1] / "build.py"
        command = [sys.executable, str(build), str(project)]
        if revision:
            command.extend(["--revision", revision])
        subprocess.run(command, check=True)
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(StaticFiles, directory=temp)) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                yield f"http://127.0.0.1:{server.server_port}/a2acraft/"
            finally:
                server.shutdown()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--public-url", help="Published site root, for example https://thinksyncs.github.io/a2acraft/")
    parser.add_argument("--revision", help="Require the published Git revision on both visits")
    parser.add_argument("--output", type=Path, help="Save preview and expanded card screenshots")
    args = parser.parse_args()
    if args.output:
        args.output.mkdir(parents=True, exist_ok=True)
    executable = os.environ.get("CHROMIUM_PATH") or shutil.which("chromium")
    with sample_site(args.public_url, args.revision) as base, sync_playwright() as pw:
        with pw.chromium.launch(executable_path=executable) as browser:
            for lang in ("ja", "en"):
                for width, height in ((390, 844), (1280, 800)):
                    with browser.new_context(viewport={"width": width, "height": height}, locale=lang,
                                             has_touch=width == 390) as context:
                        page = context.new_page()
                        errors = []
                        page.on("pageerror", lambda error: errors.append(str(error)))
                        page.goto(urljoin(base, f"try/?lang={lang}"))
                        verify_revision(page, args.revision)
                        read_nearby_conversations(page, lang, args.output)
                        verify_revision(page, args.revision)
                        assert not errors, errors
                        print(f"Nearby conversations passed in {lang} at {width}px")


if __name__ == "__main__":
    main()
