# Responses API in A2ACraft / Responses API で会話する

## macOS app / macOS 配布版

In A2ACraft 0.4.39 or later, choose **View → Set Responses API Key…** and save an OpenAI API project key. Then open a regular chat, open the reply provider settings above the input field, select **Responses API**, review the billing notice and send. The key is saved in the macOS login Keychain. The same menu replaces or removes it. If you saved a `craft` CLI key in Keychain, you can explicitly import a copy into A2ACraft while its own key is unset.

A2ACraft 0.4.39以降で **表示 → Responses APIキーを設定…** を開き、OpenAI APIのプロジェクトキーを保存します。通常のチャットの入力欄の上にある返信設定を開き、**Responses API** を選び、料金の確認を読んでから送信します。キーはmacOSのログインキーチェーンに保存され、同じメニューで変更・削除できます。A2ACraft側にキーが未登録の場合は、保存済みの `craft` CLIのキーを選んでコピーできます。

## Source or Electron development / ソース版・Electron開発版

From a source checkout with dependencies installed, start the backend with a key for the intended API project. On macOS with zsh, enter it at the hidden prompt below. Run this from the repository root. The subshell drops the variable when the app exits.

依存関係を導入済みのソース版で、APIクレジットの付与先組織に属するプロジェクトのキーを使います。macOS の zsh でリポジトリ直下から実行し、プロンプトでキーを入力してください。

```zsh
(
  read -rs 'A2ACRAFT_OPENAI_API_KEY?OpenAI API key: '
  echo
  export A2ACRAFT_OPENAI_API_KEY
  node server.mjs
)
```

Open the local server URL, open a regular chat, open the reply provider settings and choose **Responses API**. Confirm the billing notice, then send a message. Use the same menu to switch back to **On-device AI** or **Codex**. For Electron development replace the server command with npm run desktop. Quit any running copy first. Do not put the key in a message or commit it. Only use a trusted local machine.

通常のチャットの返信設定で Responses API を選択し、課金表示を確認します。切り替えだけで下書きは送信されません。同じメニューから「端末内 AI」「Codex」に戻せます。Electron 開発版では上の起動コマンドを npm run desktop に変更します。起動済みのアプリは先に終了してください。キーはチャットやリポジトリに書かず、信頼できる端末でのみ使ってください。

- The selection applies across regular chats. API sends use GPT-4.1, store=false, up to 3,000 output tokens, and up to six committed API exchanges (24,000 UTF-16 units) from the same chat since server startup. No local, imported or Codex transcript is sent as API context. Replies remain in the normal local transcript. Switching to another provider follows that provider's history rules.
- This is text chat. No API tools, work-folder permissions, attachments, scheduled jobs or project execution. The API key is read by the backend from A2ACRAFT_OPENAI_API_KEY, independently of Codex login. No automatic provider fallback. Verify API billing and available grants before use. A2ACraft does not set a dollar cap.
- 対象は通常チャット全体です。APIへ送るのは入力文と同じ会話でサーバー起動後に保存されたAPI履歴（最大6往復、計24,000 UTF-16単位）です。返信は通常の履歴に保存されます。切り替え後の履歴参照は各送信先の仕様に従います。APIモードはテキスト専用でファイル操作や自動実行はありません。送信はAPIプロジェクトの残高または請求枠を使います。A2ACraft側に金額上限はありません。

Run node --test test/responses-chat.test.mjs test/chat-reply.test.mjs test/send-delivery.test.mjs without a live key.
