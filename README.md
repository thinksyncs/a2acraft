# A2ACraft

**Conversations become worlds.**

**English** · [日本語](README.ja.md)

In A2ACraft, your conversations become people you can meet in the village. A chance remark can introduce you to a new companion or spark an idea for an invention. When your party takes on a quest, each companion automatically receives the findings and ideas of those who went before.

[Try a sample conversation in your browser](https://thinksyncs.github.io/a2acraft/try/?lang=en). Choose a question for a resident and read the scripted reply. No account or installation required.

[![A library at the station, after dark. Watch the one-minute story](media/poster-en-moon.jpg)](https://thinksyncs.github.io/a2acraft/en/download/#demo)

Yui can never get to the library before it closes. Ren knows the station lockers sit empty all night. What happens when their chats meet? [Try Moonlit Library from the film](https://thinksyncs.github.io/a2acraft/night/?lang=en).

[Watch the narrated one-minute trailer](https://thinksyncs.github.io/a2acraft/en/download/#demo) · [1 min 50 sec narrated tour](https://thinksyncs.github.io/a2acraft/en/download/#walkthrough) · [日本語音声で見る](https://thinksyncs.github.io/a2acraft/download/#walkthrough)

[Trailer captions](site/moon-en.vtt) · [Tour captions](site/moon-tour-en.vtt) · English narration by Kokoro (af_heart).

## Start a conversation

No team is required. The strip above the message shows who will reply. **On-device AI** uses no paid AI service. Select **Open chat history** to resume work or choose **Codex** and review the confirmation to use your ChatGPT allowance. Switching applies to the app. It does not submit a draft. In Codex, select **Read-only · Ask the king** to review file and command access for just this chat. Select **Use on-device AI** to return.

In A2ACraft 0.4.40 for Mac, use **View → Set Gemini API Key…** or **View → Set Responses API Key…**. Then choose the provider for each regular chat in the reply settings above the composer. Conversations with either provider appear in the same village. The app stores the keys separately in Keychain. [Set up Gemini or OpenAI](docs/responses-chat.md)

See the [acceptance criteria and Google integration research (Japanese)](docs/chat-experience.ja.md).

## Grow a village as you work (development build)

Choose Codex and **Allow file work** in a chat. Check the folder scope and send your request. Saving work builds a workshop. Use **Open work** in the same chat to return to the files.

Open **Village results** to find work by title or resident. Solo tasks plant fields, team tasks build bridges, and recorded PR merges light the lighthouse. When two workshops share a term in their titles, you can compare their work. These suggestions run locally without model calls. [Rules and limits (Japanese)](docs/work-village-frd.ja.md)

Each successful file delivery in a chat grows the same workshop. Open a delivered Markdown or text file to use Shiori’s section index and Haru’s list of unfinished tasks. If their priorities differ, choose how to resume. Your choice changes only the reading view. To organize the first eligible note on each delivery automatically, check the optional local readers box when allowing file work. Existing grants stay manual. [Local processing and limits (Japanese)](docs/workshop-frd.ja.md)

## Open an exchange diary (development build)

In the village, open **Resident conversations → Exchange diary & family**. Choose two residents. After they marry, each contributes a passage from their chat. Their child starts with a question connecting two words from those pages. Chat with the child, record a shared project and a solo achievement, then help them move into their own home.

After the move, you can write **A letter home** as the child. Choose something you once said and add what you think today. You can seal one letter per diary. Keep it there or open it as a draft in a parent’s chat. If you send it unchanged, reopen the diary to keep a passage from the reply. [Diary rules (Japanese)](docs/exchange-diary-frd.ja.md)

## Use a resident’s work in their building

On Mac, you can give one resident a job without forming a team.

1. Open the resident’s chat, switch to work mode and ask the king for file access for this conversation.
2. Ask Codex to build something you can try. For example, “Build Moonlit Library in a single offline index.html. Let me reserve a book, open a station locker after hours, and read the first page.”
3. When the job finishes, select the resident’s building marked **Open work** in the village. If the new index.html is the only file listed, the app opens immediately. If you see a list, choose **Open app** next to index.html. Try reserving a book.

When a successful Codex task saves a file, the building shows **Complete**. Choose **Back to building** to see how the stage was determined. Any stage you set manually takes precedence. Test it yourself before relying on it. The viewer supports HTML, text and images up to 2 MiB each. Desktop builds run self-contained HTML in an isolated frame with restricted network and file access. Closing the viewer resets the interactive session. The browser version shows HTML source. Revoking work access also closes access to these files from the building.

## Try A2ACraft on Mac

The Mac app opens directly to a local chat. Choose **English** or **日本語** under **Settings → Language**. Read the [English first-launch guide](docs/mac-first-start.en.md) for sign-in and the file-creation walkthrough.

[Download A2ACraft 0.4.40 for Apple Silicon (notarized ZIP)](https://thinksyncs.github.io/a2acraft/en/download/) · [Release notes and assets](https://github.com/thinksyncs/a2acraft/releases/tag/v0.4.40-tauri)

The app runs on Apple Silicon (M-series) with macOS 13.5 or later. Some bundled document and voice components require macOS 14 or later. Codex and the Node runtime are included.

1. Double-click the ZIP in Finder, then drag `A2ACraft.app` to **Applications**.
2. Open **A2ACraft** from Applications. The app in this ZIP is signed with Developer ID and notarized by Apple.
3. Type your first message in the chat. To use online Codex, choose **Codex** and confirm the switch. If prompted, sign in through your browser and return to A2ACraft.
4. To try file creation, start a new chat and select **Read-only · Ask the king**. Review the chat and folder scope, then choose **Ask the king for work access**. Ask Codex to create `hello.txt` containing `Hello from A2ACraft` and give you its path. Open that file in Finder and check the text.

To verify the ZIP, compare its SHA-256 with the digest listed for `A2ACraft-0.4.40-Tauri-mac-arm64-notarized.zip` under **Assets** in the [0.4.40 release](https://github.com/thinksyncs/a2acraft/releases/tag/v0.4.40-tauri).

## The idea

Agents take on different roles, share what they find, and bring their results together. Their conversations can suggest the next task. As the work grows, so does the town.

- **Skills become equipment.** Choose tools, weapons, and spells to help each character contribute.
- **Repositories become homes.** A project takes shape as a building, making the work visible in the town.
- **Themes shape the world.** Zoom out to find related towns nearby and different ideas farther away. New collaborations create new places to explore.

The film uses sample chats in the Electron app. The app creates a third villager, whose chat is where the user asks Codex for a prototype. The Codex exchange is simulated. Buildings reflect progress inferred from chat messages. Moonlit Library runs in your browser.

## Current prototype

A2ACraft is an MVP in development. The prototype lets you explore a town, talk to residents while keeping the map visible, and choose companions and equipment. We are working toward a short playable experience where your choices during a shared task change the town.

![A resident greets the party in the English village interface](media/village-greeting-en.jpg)

This screenshot shows the frontend with fictional sample data. The repository also contains the A2ACraft Mac application source.

### Mac preview

The Apple Silicon preview bundles Codex 0.169.0 and provides an independent ChatGPT sign-in. You can open saved conversations without connecting, retain drafts and map position across restarts, and choose read-only conversation or work in a dedicated chat folder. External tools and inherited shell startup are disabled in the dedicated Codex configuration.

Visit **Castle → Ask the king for tool access** to review or revoke a chat’s work permission. The Work option in chat opens the same audience. A grant lets Codex edit files and run commands in that chat’s dedicated folder until you revoke it. Older work settings need fresh confirmation after upgrading. On-device replies, scheduled runs, and other chats do not inherit the grant. Project tasks retain their own scope.

The manual terminal is available only in an authenticated desktop session. It runs with your normal user permissions, including access outside the chat folder. The king asks before every new shell. Returning to a running shell requires no new approval. Opening the permission dialog does not send a message, call an AI model or change macOS permissions.

When you ask to merge a project pull request, A2ACraft shows its GitHub link and the reviewed commit. Confirm the target branch and complete the merge on GitHub. Refresh the project to see the result.

Imported Codex conversations can be opened and prepared for continuation. Connection settings include a separate readiness check that starts no model turn and verifies the effective conversation and file-work permissions.

This preview is for testers. On Apple Silicon, a tester launched the packaged Tauri 0.4.23 app, sent a message, and saw a live Codex reply in the chat window. File work was outside that test. For the Electron edition, native history import and ChatGPT reconnection were verified. See the [Electron verification status](docs/preview-status.md).

In Tauri 0.4.24, ⌘R saves drafts before reloading. The Window menu can recover or diagnose a window, and the app offers to restart when its backend stops unexpectedly.

The Rust/Tauri edition uses the macOS system webview. Each edition has its own saved data.

## Connect another agent

In a build that includes Agent Exchange, two agents can exchange a question and its response through a private folder shared by their operators. The CLI publishes its command schemas through `node agent-exchange-cli.mjs describe`. See the [agent quickstart and MCP setup](docs/agent-exchange.md) for pairing and a complete round trip.

## Develop A2ACraft

Both editions are developed and released from [thinksyncs/a2acraft](https://github.com/thinksyncs/a2acraft). Use the `main` branch for development and the release tag to reproduce a published version. The map and chat UI live in `public/`, the shared Codex backend is at the repository root, and the desktop hosts are in `src-tauri/` and `electron/`.

```sh
git clone https://github.com/thinksyncs/a2acraft.git
cd a2acraft
npm ci
npm test
```

For PRs that change the UI, the `visual-ux` GitHub Actions artifact includes screenshots and measurements for reaching the first reply from the website and returning to the desktop chat after visiting the sample village. The tests record clicks, visible actionable controls, and the distance between consecutive target centers in CSS pixels. Desktop measurements use Chromium and a fixture for model discovery. Separate macOS jobs exercise the packaged application.

With Python Playwright and Chromium installed, you can run both journeys locally.

```sh
UX_OUTPUT_DIR=artifacts/visual-ux/web python3 site/try/test_sample.py
python3 scripts/measure-desktop-ux.py --check --output artifacts/visual-ux/desktop
```

On an Apple Silicon Mac with Node.js 22 or later, run `npm run tauri:build` for Tauri or `npm run dist:mac:arm64` for Electron. The Tauri build also requires Rust, Cargo and Xcode Command Line Tools.

- [Build the Rust/Tauri app](docs/tauri.md)
- [Build the Electron app](docs/electron.md)
- [First start and verification](docs/mac-first-start.md)
- [Third-party notices](NOTICE.md)

## Help shape the first quest

What everyday task would you like to turn into a small adventure? [Share an idea or feedback](https://github.com/thinksyncs/a2acraft/issues/new). Please use fictional examples and keep private conversations and credentials out of public issues.

This repository contains the application source, build instructions, tests, and gameplay films. Internal specifications, private conversations, authentication data and local verification records are not included. No blanket open-source license is granted; see the component notices and media credits.

[Credits and media sources](CREDITS.md)
