"""Run the same first-reply journey on the two pages served after deployment."""
import argparse
import os
import shutil
import time
from urllib.parse import urljoin

from playwright.sync_api import sync_playwright
from test_sample import RevisionPending, first_reply, verify_revision


def verify(browser, base, revision, lang, width, height):
    deadline = time.monotonic() + 150
    while True:
        with browser.new_context(viewport={"width": width, "height": height}, locale=lang,
                                 has_touch=width == 390) as context:
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            try:
                result = first_reply(page, urljoin(base, "en/" if lang == "en" else "./"),
                                     lang, width, height, revision=revision)
            except RevisionPending:
                if time.monotonic() >= deadline:
                    raise
            else:
                assert result["activations"] == 1 and not errors, (result, errors)
                return
        time.sleep(8)


def verify_downloads(browser, base, revision):
    """Follow the public Mac links independently of the browser conversation demo."""
    import hashlib
    import runpy
    import tempfile
    from pathlib import Path

    site = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'build.py'))
    expected = site['MAC_DOWNLOAD']
    with browser.new_context(accept_downloads=True) as context:
        page = context.new_page()
        for path in ('', 'en/', 'download/', 'en/download/'):
            url = urljoin(base, path)
            deadline = time.monotonic() + 150
            while True:
                response = page.goto(url, wait_until="domcontentloaded")
                if response and response.ok:
                    try:
                        verify_revision(page, revision)
                        break
                    except RevisionPending:
                        pass
                if time.monotonic() >= deadline:
                    raise AssertionError(f"New download page not served at {url}")
                time.sleep(8)
            hero = page.locator('.hero a.download-cta')
            assert hero.is_visible() and hero.get_attribute('href') == expected
            assert page.locator('.install .links a').first.get_attribute('href') == expected
            assert page.locator('.install .links a').last.get_attribute('href') == site['RELEASE_URL']
            assert site['PUBLISHED_MAC_VERSION'] in page.locator('.requirements').inner_text()
            print(f"Verified {url} -> {expected}", flush=True)
        # A public anchor must work without a GitHub login, redirect or API token supplied by the test.
        with tempfile.TemporaryDirectory() as folder:
            with page.expect_download(timeout=120000) as pending:
                page.locator('.hero a.download-cta').click(timeout=120000)
            download = pending.value
            assert download.suggested_filename == expected.rsplit('/', 1)[-1]
            archive = Path(folder, 'release.zip')
            download.save_as(archive)
            digest = hashlib.sha256()
            with archive.open('rb') as stream:
                assert stream.read(4) == b'PK\x03\x04'
                stream.seek(0)
                for chunk in iter(lambda: stream.read(1024 * 1024), b''):
                    digest.update(chunk)
            assert digest.hexdigest() == site['PUBLISHED_MAC_SHA256']
            print(f"Verified public ZIP {archive.stat().st_size} bytes, SHA-256 {digest.hexdigest()}", flush=True)
            download.delete()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base_url')
    parser.add_argument('revision')
    args = parser.parse_args()
    with sync_playwright() as pw:
        with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium')) as browser:
            for lang in ('ja', 'en'):
                for width, height in ((1280, 800), (390, 844)):
                    verify(browser, args.base_url.rstrip('/') + '/', args.revision, lang, width, height)
            verify_downloads(browser, args.base_url.rstrip('/') + '/', args.revision)
