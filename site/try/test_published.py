"""Run the same first-reply journey on the two pages served after deployment."""
import argparse
import os
import shutil
import time
from urllib.parse import urljoin

from playwright.sync_api import sync_playwright
from test_sample import RevisionPending, first_reply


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
