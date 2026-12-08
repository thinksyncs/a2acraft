"""Build the bilingual landing pages and interactive conversation sample."""
import argparse
import re
import shutil
from html import escape
from pathlib import Path
from string import Template


SITE = Path(__file__).resolve().parent
ROOT = SITE.parent
REPO = "https://github.com/thinksyncs/a2acraft"
PUBLISHED_MAC_VERSION = "0.4.31"
RELEASE_URL = f"{REPO}/releases/tag/v{PUBLISHED_MAC_VERSION}-tauri"
MAC_DOWNLOAD = f"{REPO}/releases/download/v{PUBLISHED_MAC_VERSION}-tauri/A2ACraft-{PUBLISHED_MAC_VERSION}-Tauri-mac-arm64-notarized.zip"
COPY = {
    "ja": {
        "title": "A2ACraft",
        "summary": "Codexの会話や作業の進み具合を、住人が暮らす街で見渡せるMacアプリです。",
        "language": "日本語", "navigation": "ナビゲーション", "video_label": "A2ACraftの紹介動画（日本語、45秒）",
        "language_choice": "表示言語",
        "film_downloads": "動画・字幕を保存", "download": "動画を保存（MP4）", "captions": "字幕を保存（VTT）",
        "try_sample": "ルカに山歩きの荷造りを聞く", "sample_hint": "ブラウザで試せるサンプル会話です。ログイン・インストール不要。",
        "download_mac": "Mac版をダウンロード", "release_notes": "リリース詳細",
        "requirements": "Apple Silicon搭載Mac · macOS 13.5以降",
        "film_title": "街の様子を見る", "film_duration": "45秒",
        "install_title": "インストール方法",
        "unzip": "ダウンロードしたZIPファイルをダブルクリックして展開します。",
        "move": "A2ACraft.app を「アプリケーション」フォルダにドラッグします。",
        "launch": "「アプリケーション」から A2ACraft を開きます。",
        "compatibility": "一部の文書読み取り・音声機能にはmacOS 14以降が必要です。",
        "verified": "Apple公証済み。macOS 15・26で初回起動を確認しています。",
    },
    "en": {
        "title": "A2ACraft",
        "summary": "See your Codex conversations and work progress in a town where each resident brings a conversation to life.",
        "language": "English", "navigation": "Navigation", "video_label": "A2ACraft introduction in English (45 seconds)",
        "language_choice": "Display language",
        "film_downloads": "Save film or captions", "download": "Save film (MP4)", "captions": "Save captions (VTT)",
        "try_sample": "Ask Luca how to pack for a hike", "sample_hint": "Try a sample conversation in your browser. No sign-in or installation needed.",
        "download_mac": "Download for Mac", "release_notes": "Release details",
        "requirements": "Apple Silicon Mac · macOS 13.5 or later",
        "film_title": "Explore the town", "film_duration": "45 seconds",
        "install_title": "How to install",
        "unzip": "Double-click the downloaded ZIP file to extract the app.",
        "move": "Drag A2ACraft.app into your Applications folder.",
        "launch": "Open A2ACraft from Applications.",
        "compatibility": "Some document-reading and audio features require macOS 14 or later.",
        "verified": "Notarized by Apple. First launch tested on macOS 15 and 26.",
    },
}


def build(output, revision=None):
    if revision is not None and not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("Expected a full Git revision")
    media = output / "media"
    media.mkdir(parents=True, exist_ok=True)
    sample = output / "try"
    for folder in (sample / "shared", sample / "assets"):
        folder.mkdir(parents=True, exist_ok=True)
    for name in ("try.js", "try.css", "roadwork.js"):
        shutil.copyfile(SITE / "try" / name, sample / name)
    def write_page(path, html):
        if revision:
            html = html.replace("<head>", f'<head>\n  <meta name="a2acraft-revision" content="{revision}">', 1)
        path.write_text(html, encoding="utf-8")

    write_page(sample / "index.html", (SITE / "try/index.html").read_text(encoding="utf-8"))
    for name in ("village-demo.js", "resident-demo.js", "map-conversation-card.js", "map-conversation-card.css",
                 "conversation-text-size.js", "conversation-text-size.css", "i18n.js", "i18n-world.js",
                 "village-construction.js", "village-road-routing.js", "village-construction-art.js",
                 "village-world.js", "village-art.js", "village-delegates.js", "world-terrain.js",
                 "world-island.js", "world-island-travel.js", "world-coast.js", "world-travel.js",
                 "world-road-art.js", "world-road-shape.js", "road-material.js", "world-map-models.js",
                 "world-model-descriptors.js", "world-model-primitives.js", "world-building-model.js",
                 "world-character-model.js", "character-appearance.js", "world-scenery-model.js",
                 "world-3d-math.js", "world-biomes.js", "world-biome-blend.js", "world-hydrology-art.js"):
        shutil.copyfile(ROOT / "public" / name, sample / "shared" / name)
    for name in ("arrival-landscape.png", "resident-portraits.png"):
        shutil.copyfile(ROOT / "public/assets" / name, sample / "assets" / name)
    template = Template((SITE / "film.html").read_text(encoding="utf-8"))
    shutil.copyfile(SITE / "film.css", output / "film.css")
    shutil.copyfile(ROOT / "assets/mac/A2ACraft.iconset/icon_128x128.png", media / "icon.png")
    for lang, strings in COPY.items():
        page = output if lang == "ja" else output / lang
        page.mkdir(exist_ok=True)
        html = template.substitute(lang=lang, version=PUBLISHED_MAC_VERSION, release_url=RELEASE_URL,
                                   mac_download=MAC_DOWNLOAD, prefix="./" if lang == "ja" else "../",
                                   en_current=' aria-current="page"' if lang == "en" else "",
                                   ja_current=' aria-current="page"' if lang == "ja" else "",
                                   **{key: escape(value) for key, value in strings.items()})
        write_page(page / "index.html", html)
        for name in (f"a2acraft-{lang}-45s.mp4", f"poster-{lang}.jpg"):
            shutil.copyfile(ROOT / "media" / name, media / name)
        srt = (ROOT / "subtitles" / f"{lang}.srt").read_text(encoding="utf-8-sig")
        timings = r"^(\d{2}:\d{2}:\d{2}),(\d{3}) --> (\d{2}:\d{2}:\d{2}),(\d{3})$"
        vtt, cues = re.subn(timings, r"\1.\2 --> \3.\4", srt, flags=re.MULTILINE)
        if not cues or vtt.count("-->") != cues:
            raise ValueError(f"Invalid caption timings in {lang}.srt")
        (media / f"{lang}.vtt").write_text("WEBVTT\n\n" + vtt, encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--revision")
    args = parser.parse_args()
    build(args.output, args.revision)
