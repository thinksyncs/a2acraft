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
PUBLISHED_MAC_VERSION = "0.4.37"
PUBLISHED_MAC_SHA256 = "a44b9d2e3f5aa8189997a8df976e17607ac26fce54f5414910940a1334e53d13"
RELEASE_URL = f"{REPO}/releases/tag/v{PUBLISHED_MAC_VERSION}-tauri"
MAC_DOWNLOAD = f"{REPO}/releases/download/v{PUBLISHED_MAC_VERSION}-tauri/A2ACraft-{PUBLISHED_MAC_VERSION}-Tauri-mac-arm64-notarized.zip"
COPY = {
    "ja": {
        "title": "A2ACraft | Mac版ダウンロード",
        "headline": "会話が出会うと、村が変わる。",
        "summary": "一つの会話が、一人の住民に。Codexに仕事を頼んで、村で進み具合を見守りましょう。完成したHTMLアプリは、住民の建物から開いて使えます。",
        "navigation": "ナビゲーション", "video_label": "二人の会話から「月夜文庫」を作るまでの操作を見る",
        "language_choice": "表示言語",
        "film_downloads": "動画・字幕を保存", "download": "動画を保存（MP4）",
        "try_sample": "ブラウザでルカと話す", "sample_hint": "ログイン不要",
        "download_mac": "Mac版をダウンロード", "release_notes": "リリース情報・SHA-256",
        "requirements": "Apple Silicon搭載Mac · macOS 13.5以降",
        "film_choice": "紹介動画を選択", "short_label": "1分の紹介", "full_label": "1分50秒の操作編",
        "trailer_title": "夜の駅に、図書館を。",
        "trailer_description": "仕事帰りのユイは、いつも閉館に間に合わない。別の会話でレンが見つけたのは、夜の駅の空きロッカー。二人が出会うと、村に何が生まれる？",
        "caption_language": "日本語", "ja_track_label": "日本語", "caption_label": "日本語字幕",
        "japanese_captions": "日本語字幕", "english_captions": "英語字幕",
        "trailer_info": "日本語ナレーション・字幕", "trailer_scenes": "見たい場面から再生",
        "first_chats": "ユイとレン", "third_resident": "三人目が誕生", "idea_scene": "駅を図書館に",
        "request_scene": "Codexに依頼", "new_building": "村に一棟", "locker_scene": "3番の扉",
        "demo_link": "デモ動画", "film_title": "二つの会話から「月夜文庫」を作るまで",
        "film_description": "住民の対話を始め、二人の発言をたどり、新しい住民の会話でCodexに試作を依頼します。最後は完成した試作品で本を選んで、最初のページまで。",
        "film_info": "1分50秒 · 日本語ナレーション・字幕", "voice_credit": "VOICEVOX:四国めたん",
        "other_audio": "英語音声で見る", "scenes": "見たい場面から再生",
        "work_permission": "作業を許可", "sample_scene": "試作品を動かす",
        "prototype": "月夜文庫を試す",
        "prototype_note": "好きな本を選んで、駅の扉を開けてみよう。ログイン不要。",
        "source_note": "A2ACraft 0.4.35のElectron版をサンプル会話で収録。住民の誕生はアプリの動作です。Codexへの依頼と応答は再現で、建物は会話から推定した開発状況を示します。「月夜文庫」はブラウザで動く試作品です。",
        "install_title": "Macにインストール",
        "unzip": "ダウンロードしたZIPファイルをダブルクリックして展開します。",
        "move": "A2ACraft.app を「アプリケーション」フォルダにドラッグします。",
        "launch": "「アプリケーション」から A2ACraft を開きます。",
        "compatibility": "一部の文書読み取り・音声機能にはmacOS 14以降が必要です。",
        "verified": "Apple公証済み。macOS 15・26で初回起動を確認しています。",
    },
    "en": {
        "title": "A2ACraft | Download for Mac",
        "headline": "What happens when your chats meet?",
        "summary": "Each chat becomes a villager. Give Codex a job, follow its progress on the map, then open the finished HTML app right from that villager’s building.",
        "navigation": "Navigation", "video_label": "Follow two conversations through to a working Moonlit Library prototype",
        "language_choice": "Display language",
        "film_downloads": "Save video or captions", "download": "Save video (MP4)",
        "try_sample": "Talk to Luca in your browser", "sample_hint": "No sign-in needed",
        "download_mac": "Download for Mac", "release_notes": "Release notes and SHA-256",
        "requirements": "Apple Silicon Mac · macOS 13.5 or later",
        "film_choice": "Choose a video", "short_label": "1 min trailer", "full_label": "1:50 walkthrough",
        "trailer_title": "A library at the station, after dark.",
        "trailer_description": "Yui gets home too late for the library. In another chat, Ren notices empty lockers at the station. What happens when their conversations meet?",
        "caption_language": "English", "ja_track_label": "Japanese", "caption_label": "English captions",
        "japanese_captions": "Japanese captions", "english_captions": "English captions",
        "trailer_info": "English narration and captions", "trailer_scenes": "Jump to a scene",
        "first_chats": "Yui and Ren", "third_resident": "A third villager", "idea_scene": "The idea",
        "request_scene": "Ask Codex", "new_building": "A new building", "locker_scene": "Locker three",
        "demo_link": "Demo", "film_title": "How two chats became Moonlit Library",
        "film_description": "Let two villagers talk, trace their original remarks and ask Codex for a prototype in the new chat. Then choose a book and open it at the station.",
        "film_info": "1:50 · English narration and captions", "voice_credit": "Kokoro · af_heart",
        "other_audio": "Watch in Japanese", "scenes": "Jump to a scene",
        "work_permission": "Grant work access", "sample_scene": "Try the prototype",
        "prototype": "Try Moonlit Library",
        "prototype_note": "Choose a book and open your locker. No sign-in needed.",
        "source_note": "Recorded in A2ACraft 0.4.35 for Electron with sample chats. The app created the new villager. The Codex exchange is simulated. Buildings show progress inferred from chat messages. Moonlit Library is a working browser prototype.",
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

    night = output / "night"
    night.mkdir(exist_ok=True)
    write_page(night / "index.html", (SITE / "moonlight.html").read_text(encoding="utf-8"))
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
        poster = f"poster-{lang}-moon.jpg"
        shutil.copyfile(ROOT / "media" / poster, media / poster)
        shutil.copyfile(ROOT / "media" / f"a2acraft-{lang}-moon.mp4", media / f"a2acraft-{lang}-village.mp4")
        shutil.copyfile(ROOT / "media" / f"a2acraft-{lang}-moon-tour.mp4", media / tour_file)
        shutil.copyfile(SITE / f"moon-{lang}.vtt", media / f"story-{lang}.vtt")
        shutil.copyfile(SITE / f"moon-tour-{lang}.vtt", media / f"demo-{lang}.vtt")
        shutil.copyfile(SITE / f"moon-tour-{lang}.vtt", media / f"harbor-{lang}.vtt")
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
                film_file=f"{tour_file}?v=moon-1", tour_poster=poster,
                caption_set="harbor" if lang == "en" else "demo",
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
