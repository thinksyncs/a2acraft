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
PUBLISHED_MAC_VERSION = "0.4.38"
PUBLISHED_MAC_SHA256 = "d6b9f20250ea76d2e1a4102616fd34f94fe086affc84c6efb2965fe08e4a81cd"
RELEASE_URL = f"{REPO}/releases/tag/v{PUBLISHED_MAC_VERSION}-tauri"
MAC_DOWNLOAD = f"{REPO}/releases/download/v{PUBLISHED_MAC_VERSION}-tauri/A2ACraft-{PUBLISHED_MAC_VERSION}-Tauri-mac-arm64-notarized.zip"
COPY = {
    "ja": {
        "title": "A2ACraft | Mac版ダウンロード",
        "headline": "Codexの仕事を、村でたどる。",
        "summary": "一つの会話が、一人の住民に。Codexに頼んだ仕事の進み具合は、村の地図でわかります。完成したHTMLアプリは、その住民の建物から開いて使えます。",
        "navigation": "ナビゲーション", "watch": "紹介動画を見る",
        "language_choice": "表示言語",
        "film_downloads": "動画・字幕を保存",
        "try_sample": "ブラウザでルカと話す", "sample_hint": "ログイン不要",
        "download_mac": "Mac版をダウンロード", "release_notes": "リリース情報・SHA-256",
        "release_highlights": "村の小道と家の屋根を描き直し、共有メモと掲示板で仕事の状況を追いやすくしました。",
        "requirements": "Apple Silicon搭載Mac · macOS 13.5以降",
        "film_choice": "動画を選択", "short_label": "紹介編 · 0:40", "full_label": "操作編 · 1:12",
        "demo_link": "動画", "trailer_title": "3冊のうち、何冊送った？",
        "trailer_description": "青葉駅から夜の図書館へ送る本は3冊。ルナの建物から「星空返却便」を開き、1冊ずつ発送を記録します。",
        "film_title": "Codexに頼んだ「星空返却便」が、ルナの建物に届くまで",
        "film_description": "村で仕事の進み具合を確認。最初は建物にファイルが見当たりません。Codexに保存先を直してもらい、ルナの建物を選びます。3冊分の発送を記録してから1冊分を取り消すと、残りは1冊です。",
        "film_info": "日本語の合成音声・字幕", "voice_credit": "VOICEVOX:四国めたん",
        "other_audio": "英語版の実演を見る", "scenes": "見たい場面から再生",
        "japanese_captions": "日本語版の字幕", "english_captions": "英語版の字幕",
        "request": "Codexに依頼", "progress": "村で進捗を確認", "missing": "ファイルが見つからない",
        "response": "保存先を修正", "complete": "建物が完成", "open": "ルナの建物を開く",
        "ship": "3冊を発送", "undo": "1冊分を取り消す",
        "source_note": "Mac版A2ACraft 0.4.37で、ログイン済みのCodexに依頼しました。サブフォルダのファイルが建物に表示されず、録画も一度中断。保存先を指定し直す場面から収録を再開しました。待ち時間を短縮し、画面を拡大しています。建物を選ぶ場面は、同じ成果物を再び開いたときの映像です。英語版は別の依頼です。",
        "night_link": "別の体験版で遊ぶ「夜の図書館」",
        "install_title": "Macにインストール",
        "unzip": "ダウンロードしたZIPファイルをダブルクリックして展開します。",
        "move": "A2ACraft.app を「アプリケーション」フォルダにドラッグします。",
        "launch": "「アプリケーション」から A2ACraft を開きます。",
        "compatibility": "一部の文書読み取り・音声機能にはmacOS 14以降が必要です。",
        "verified": "Apple公証済み。macOS 15・26で初回起動を確認しています。",
    },
    "en": {
        "title": "A2ACraft | Download for Mac",
        "headline": "See what Codex is building in your village.",
        "summary": "Each chat becomes a villager. Give Codex a job, follow its progress on the map, then open the finished HTML app right from that villager’s building.",
        "navigation": "Navigation", "watch": "Watch the film",
        "language_choice": "Display language",
        "film_downloads": "Save videos and captions",
        "try_sample": "Talk to Luca in your browser", "sample_hint": "No sign-in needed",
        "release_highlights": "Explore winding paths and restored rooftops. Follow work on the redesigned boards and see which shared notes are waiting to be sent.",
        "download_mac": "Download for Mac", "release_notes": "Release notes and SHA-256",
        "requirements": "Apple Silicon Mac · macOS 13.5 or later",
        "film_choice": "Choose a film", "short_label": "Overview · 0:40", "full_label": "Walkthrough · 1:12",
        "demo_link": "Videos", "trailer_title": "How many books are still at the station?",
        "trailer_description": "Three books are heading from Aoba Station to the library tonight. Open Toa’s building and use the Night Library Dispatch Board to count them as they leave.",
        "film_title": "From a Codex request to a working dispatch board",
        "film_description": "Grant access for Toa’s chat at the castle. Ask Codex to build a counter, follow the job on the map and select Toa’s building to open it. Count three books, undo the last one and see what’s left.",
        "film_info": "English synthetic narration and captions", "voice_credit": "Kokoro · af_heart",
        "other_audio": "Watch the Japanese session", "scenes": "Jump to a scene",
        "japanese_captions": "Captions for the Japanese session", "english_captions": "Captions for the English session",
        "permission": "Grant access", "request": "Ask Codex", "progress": "Check the map",
        "response": "Get the reply", "complete": "See the finished building", "open": "Open Toa’s building",
        "ship": "Send three books", "undo": "Undo a shipment",
        "source_note": "We recorded an actual request to Codex in A2ACraft 0.4.37 for Mac. We cropped the view and shortened the wait. The close-up shows us returning to the same building to open the app again. The Japanese film follows a separate request.",
        "night_link": "Try a different demo at the night library",
        "install_title": "Install on your Mac",
        "unzip": "Double-click the downloaded ZIP file to extract the app.",
        "move": "Drag A2ACraft.app into your Applications folder.",
        "launch": "Open A2ACraft from Applications.",
        "compatibility": "Some document-reading and audio features require macOS 14 or later.",
        "verified": "Notarized by Apple. First launch tested on macOS 15 and 26.",
    },
}


# Separate recordings. Luna corrects the save location, while Toa's job
# finishes on the first request.
OVERVIEW = ((4, "request"), (10, "progress"), (15, "response"),
            (20, "open"), (24, "ship"), (31, "undo"))
WALKTHROUGH = {
    "ja": ((10, "request"), (17, "progress"), (26, "missing"), (33, "response")),
    "en": ((5, "permission"), (10, "request"), (17, "progress"), (33, "response")),
}
OUTCOME = ((40, "complete"), (46, "open"), (56, "ship"), (66, "undo"))


def chapters(timeline, url, strings):
    links = []
    for start, key in timeline:
        minutes, seconds = divmod(start, 60)
        links.append(f'<a href="{url}#t={start}" data-start="{start}">'
                     f'<time datetime="PT{start}S">{minutes}:{seconds:02d}</time> '
                     f'{escape(strings[key])}</a>')
    return '\n            '.join(links)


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

    night = output / "night"
    night.mkdir(exist_ok=True)
    write_page(night / "index.html", (SITE / "moonlight.html").read_text(encoding="utf-8"))
    write_page(sample / "index.html", (SITE / "try/index.html").read_text(encoding="utf-8"))
    for name in ("village-demo.js", "resident-demo.js", "map-conversation-card.js", "map-conversation-card.css",
                 "conversation-text-size.js", "conversation-text-size.css", "i18n.js", "i18n-world.js",
                 "village-lanes.js", "village-meadow.js", "world-road-walk.js", "map-building-depth.js",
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
    for name in ("film.css", "film.js"):
        shutil.copyfile(SITE / name, output / name)
    shutil.copyfile(ROOT / "assets/mac/A2ACraft.iconset/icon_128x128.png", media / "icon.png")
    for name in ("poster-demo.jpg", "poster-en-harbor.jpg", "poster-ja-village.jpg", "poster-en-village.jpg"):
        shutil.copyfile(ROOT / "media" / name, media / name)
    cache_key = revision[:12] if revision else "live-1"
    for lang, strings in COPY.items():
        # Distinct URLs for new players. Keep shared links from older editions usable.
        trailer = f"a2acraft-{lang}-live.mp4"
        tour = f"a2acraft-{lang}-live-tour.mp4"
        poster = f"poster-{lang}-live.jpg"
        legacy_tour = "a2acraft-demo-en.mp4" if lang == "en" else "a2acraft-demo.mp4"
        for name in (trailer, tour, poster, f"poster-{lang}-moon.jpg", f"poster-{lang}-dispatch.jpg",
                     f"a2acraft-{lang}-dispatch.mp4", f"a2acraft-{lang}-dispatch-tour.mp4"):
            shutil.copyfile(ROOT / "media" / name, media / name)
        shutil.copyfile(ROOT / "media" / trailer, media / f"a2acraft-{lang}-village.mp4")
        shutil.copyfile(ROOT / "media" / tour, media / legacy_tour)
        for name in (f"dispatch-{lang}.vtt", f"dispatch-tour-{lang}.vtt"):
            shutil.copyfile(SITE / name, media / name)
        for source, aliases in (("live", ("story",)), ("live-tour", ("demo", "harbor"))):
            caption = SITE / f"{source}-{lang}.vtt"
            shutil.copyfile(caption, media / caption.name)
            for alias in aliases:
                shutil.copyfile(caption, media / f"{alias}-{lang}.vtt")
        # Both the original landing URL and the shareable download URL work under a Pages project path.
        language_dir = "en/" if lang == "en" else ""
        for route in ("", "download/"):
            page = output / language_dir / route
            page.mkdir(parents=True, exist_ok=True)
            depth = len(page.relative_to(output).parts)
            prefix = "../" * depth or "./"
            language_links = []
            for code, name, path in (("ja", "日本語", ""), ("en", "English", "en/")):
                if code == lang:
                    language_links.append(f'<span lang="{code}" aria-current="page">{name}</span>')
                else:
                    language_links.append(f'<a href="{prefix}{path}{route}" lang="{code}" hreflang="{code}">{name}</a>')
            media_url = f"{prefix}media/"
            short_url = f"{media_url}{trailer}?v={cache_key}"
            full_url = f"{media_url}{tour}?v={cache_key}"
            html = template.substitute(
                lang=lang, version=PUBLISHED_MAC_VERSION, mac_sha256=PUBLISHED_MAC_SHA256, release_url=RELEASE_URL, mac_download=MAC_DOWNLOAD,
                prefix=prefix, language_links=" ".join(language_links), language_dir=language_dir,
                cache_key=cache_key, poster=poster, short_url=short_url, full_url=full_url,
                short_chapters=chapters(OVERVIEW, short_url, strings),
                full_chapters=chapters(WALKTHROUGH[lang] + OUTCOME, full_url, strings),
                caption_label=escape(strings["japanese_captions" if lang == "ja" else "english_captions"]),
                other_trailer=f"{prefix}{'en/' if lang == 'ja' else ''}{route}#demo",
                other_film=f"{prefix}{'en/' if lang == 'ja' else ''}{route}#walkthrough",
                **{key: escape(value) for key, value in strings.items()},
            )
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
