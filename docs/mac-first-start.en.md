# First launch on Mac

[日本語](mac-first-start.md)

Download the notarized Tauri 0.4.40 ZIP for Apple Silicon from the [Mac download page](https://thinksyncs.github.io/a2acraft/en/download/). The ZIP’s SHA-256 is listed under **Assets** in the [0.4.40 release](https://github.com/thinksyncs/a2acraft/releases/tag/v0.4.40-tauri). See the [README](../README.md#try-a2acraft-on-mac) for supported macOS versions. In Finder, double-click the ZIP, drag **A2ACraft.app** to **Applications**, and open it from there.

## Choose your language

The startup scene shows progress until your local chat is ready. If startup fails, choose **Restart and Retry** in the dialog. Choose **English** or **日本語** in **Settings → Language**. The choice is saved for the next launch. Your conversations, imported messages, project names, and unsent drafts keep their original text.

## Talk to Codex and create a file

1. In the first local chat, select **Codex** and confirm the app-wide switch. Enabled schedules and automatic tasks may resume. If prompted, sign in with ChatGPT in your browser and return to A2ACraft.
2. Send “Say hello in one sentence.” Check that a reply appears.
3. In the same chat, select **Read-only · Ask the king**. Review the chat and folder scope, then choose **Ask the king for work access**. Upgrading requires a fresh confirmation of earlier grants.
4. Send “Create `hello.txt` in this chat’s dedicated folder. Write just one line, `Hello from A2ACraft`, and tell me its absolute path.”
5. In Finder press **⇧⌘G** and paste the folder path from the reply. Open `hello.txt` and check its contents.

Revoke access from **Work enabled · Review access**. Switching to on-device AI leaves the grant in place for your next Codex session.

To see the village before installing, [watch the demo](https://thinksyncs.github.io/a2acraft/en/download/#demo). You can also [try a sample conversation in your browser](https://thinksyncs.github.io/a2acraft/try/?lang=en), or select **Visit the sample village →** in your first Mac chat or empty village. Live Codex replies and file creation require a connection. If the connection check reports a managed policy error, its diagnostic identifies the failed check. A dedicated workspace can be selected in Settings.

## Chat with Gemini or OpenAI

Choose **View → Set Gemini API Key…** or **View → Set Responses API Key…** to save the API key for that provider. Open the reply settings above the chat input, choose **Google · Gemini API** or **OpenAI · Responses API**, and review the billing notice before sending. A2ACraft remembers your choice for each chat. Both providers’ chats appear as residents in the same village. Use the respective View menu items to update or remove keys. [API setup](responses-chat.md)

## Use a resident’s work in their building

1. Open a new individual chat, choose Codex and grant work access for that chat at the castle.
2. Ask “Create Moonlit Library in this chat’s folder as one offline index.html. Let me reserve a book, open a station locker, read the first page and return the book. No external dependencies.”
3. After the work finishes, go to **Village** and select the resident’s building marked **Open work**. If the new index.html is the only file listed, the app opens immediately. If you see a list, choose **Open app** next to index.html.
4. Reserve a book. Check its title at pickup and on the first page, then return it. Choose **Back to files** to inspect the source or **Back to building** to see the original conversation and task details.

The viewer runs self-contained HTML in an isolated frame with restricted network access. Closing it resets the session. Text and images are also supported. The limit is 2 MiB per file.

## Record a sample walk

With the notarized app installed in **Applications**, download and unzip the [original 0.4.26 ZIP](https://github.com/thinksyncs/a2acraft/releases/download/v0.4.26-tauri/A2ACraft-0.4.26-Tauri-mac-arm64.zip). Copy only `村の散策と会話を録画.command` into a new empty folder, then open that copy in Finder. The recorder will use the app in Applications. Keep the village window visible until Terminal shows the path to the recording.
