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
PUBLISHED_MAC_VERSION = "0.4.35"
RELEASE_URL = f"{REPO}/releases/tag/v{PUBLISHED_MAC_VERSION}-tauri"
MAC_DOWNLOAD = f"{REPO}/releases/download/v{PUBLISHED_MAC_VERSION}-tauri/A2ACraft-{PUBLISHED_MAC_VERSION}-Tauri-mac-arm64-notarized.zip"
COPY = {
    "ja": {
        "title": "A2ACraft | Mac版ダウンロード",
        "headline": "会話を、村で見渡す。",
        "summary": "Codexの会話が村人になり、仕事の進み具合が村に現れます。気になる村人を選ぶと、その場で会話を読めます。",
        "navigation": "ナビゲーション", "video_label": "Codexに売上集計を依頼し、村で進捗を確認する様子",
        "language_choice": "表示言語",
        "film_downloads": "動画・字幕を保存", "download": "動画を保存（MP4）",
        "try_sample": "ブラウザでルカと話す", "sample_hint": "ログイン不要",
        "download_mac": "Mac版をダウンロード", "release_notes": "リリース情報・SHA-256",
        "requirements": "Apple Silicon搭載Mac · macOS 13.5以降",
        "film_choice": "紹介動画を選択", "short_label": "1分の紹介", "full_label": "3分24秒の解説",
        "trailer_title": "Codexの仕事を、村で見渡す。",
        "trailer_description": "4店舗の売上を集計して、会議資料を1枚に。架空のCSVを使って実際にCodexに依頼し、作業中から返信が届くまでを村の画面で再現しました。",
        "caption_language": "日本語", "ja_track_label": "日本語", "caption_label": "日本語字幕",
        "japanese_captions": "日本語字幕", "english_captions": "英語字幕",
        "trailer_info": "日本語ナレーション・字幕", "trailer_scenes": "見たい場面から再生",
        "request_scene": "Codexに依頼", "status_scene": "村で進捗を確認", "report_scene": "会議資料",
        "market_scene": "朝市の二人", "local_scene": "端末内AI", "castle_scene": "王様の許可",
        "demo_link": "デモ動画", "film_title": "売上会議の準備から、村でつながる会話まで",
        "film_description": "架空の売上データを使ったCodexへの依頼を再現。村で進捗を確認し、返信と会議資料を開きます。続いて、朝市と灯台の会話からフィンとルナが生まれる様子を紹介します。",
        "film_info": "3分24秒 · 日本語音声 · 日英字幕", "voice_credit": "VOICEVOX:四国めたん",
        "other_audio": "英語音声で見る", "scenes": "見たい場面から再生",
        "market_birth": "朝市の会話からフィンが誕生", "light_birth": "灯台の会話からルナが誕生",
        "install_title": "Macにインストール",
        "unzip": "ダウンロードしたZIPファイルをダブルクリックして展開します。",
        "move": "A2ACraft.app を「アプリケーション」フォルダにドラッグします。",
        "launch": "「アプリケーション」から A2ACraft を開きます。",
        "compatibility": "一部の文書読み取り・音声機能にはmacOS 14以降が必要です。",
        "verified": "Apple公証済み。macOS 15・26で初回起動を確認しています。",
    },
    "en": {
        "title": "A2ACraft | Download for Mac",
        "headline": "Meet your chats in the village.",
        "summary": "Each Codex conversation becomes a resident. Watch work progress across the village, then pick a resident to read their conversation on the map.",
        "navigation": "Navigation", "video_label": "Watch a Codex sales task progress in the village",
        "language_choice": "Display language",
        "film_downloads": "Save video or captions", "download": "Save video (MP4)",
        "try_sample": "Talk to Luca in your browser", "sample_hint": "No sign-in needed",
        "download_mac": "Download for Mac", "release_notes": "Release notes and SHA-256",
        "requirements": "Apple Silicon Mac · macOS 13.5 or later",
        "film_choice": "Choose a video", "short_label": "1 min trailer", "full_label": "3:24 tour",
        "trailer_title": "Track Codex work in the village.",
        "trailer_description": "Which stores missed their targets? We asked Codex to turn sample sales data from four stores into a one-page brief. Watch a replay of the task in the village, then open the report.",
        "caption_language": "English", "ja_track_label": "Japanese", "caption_label": "English captions",
        "japanese_captions": "Japanese captions", "english_captions": "English captions",
        "trailer_info": "English narration and captions", "trailer_scenes": "Jump to a scene",
        "request_scene": "Ask Codex", "status_scene": "Track progress", "report_scene": "Sales brief",
        "market_scene": "The market", "local_scene": "On-device AI", "castle_scene": "The king’s permission",
        "demo_link": "Demo", "film_title": "From a sales brief to a growing village",
        "film_description": "Watch a replay of a real Codex task using sample sales data. Follow Luca’s progress and open the brief. Then see how chats about the market and lighthouse bring Finn and Luna to the village.",
        "film_info": "3:24 · English audio · Japanese and English captions", "voice_credit": "Kokoro · af_heart",
        "other_audio": "Watch in Japanese", "scenes": "Jump to a scene",
        "market_birth": "Finn’s market conversation", "light_birth": "Luna’s lighthouse conversation",
        "install_title": "Install on your Mac",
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
    for name in ("film.css", "film.js"):
        shutil.copyfile(SITE / name, output / name)
    shutil.copyfile(ROOT / "assets/mac/A2ACraft.iconset/icon_128x128.png", media / "icon.png")
    for name in ("poster-demo.jpg", "poster-en-harbor.jpg", "poster-ja-village.jpg", "poster-en-village.jpg"):
        shutil.copyfile(ROOT / "media" / name, media / name)
    for lang, strings in COPY.items():
        # Keep shared video and caption URLs working across editions.
        tour_file = "a2acraft-demo-en.mp4" if lang == "en" else "a2acraft-demo.mp4"
        poster = f"poster-{lang}-sales.jpg"
        shutil.copyfile(ROOT / "media" / poster, media / poster)
        shutil.copyfile(ROOT / "media" / f"a2acraft-{lang}-sales.mp4", media / f"a2acraft-{lang}-village.mp4")
        shutil.copyfile(ROOT / "media" / f"a2acraft-{lang}-sales-tour.mp4", media / tour_file)
        shutil.copyfile(SITE / f"work-{lang}.vtt", media / f"story-{lang}.vtt")
        shutil.copyfile(SITE / f"tour-{lang}.vtt", media / f"demo-{lang}.vtt")
        # Use the default caption position for the English tour's framing.
        captions = (SITE / f"tour-{lang}.vtt").read_text(encoding="utf-8")
        (media / f"harbor-{lang}.vtt").write_text(re.sub(r" line:\d+%$", "", captions, flags=re.M), encoding="utf-8")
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
            html = template.substitute(
                lang=lang, version=PUBLISHED_MAC_VERSION, release_url=RELEASE_URL, mac_download=MAC_DOWNLOAD,
                prefix=prefix, language_links=" ".join(language_links), language_dir=language_dir,
                film_file=f"{tour_file}?v=sales-1", tour_poster=poster,
                caption_set="harbor" if lang == "en" else "demo",
                other_trailer=f"{prefix}{'en/' if lang == 'ja' else ''}{route}#demo",
                other_film=f"{prefix}{'en/' if lang == 'ja' else ''}{route}#walkthrough",
                en_default=" default" if lang == "en" else "", ja_default=" default" if lang == "ja" else "",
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
