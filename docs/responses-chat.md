# API chat in A2ACraft / A2ACraftのAPIチャット

## Mac version 0.4.40 / Mac版0.4.40

- For **OpenAI**, choose **View → Set Responses API Key…** and save your OpenAI API project key.
- For **Gemini**, choose **View → Set Gemini API Key…** and save your Gemini Developer API key from Google AI Studio.
- Open a regular chat, expand the reply settings above the composer, and choose **OpenAI · Responses API** or **Google · Gemini API**. Review the confirmation and send a message. The same menus let you change or remove each key in the macOS login Keychain. If you saved a craft CLI key before, the OpenAI menu can copy it when A2ACraft has no OpenAI key.

- **OpenAI** は **表示 → Responses APIキーを設定…** でOpenAI APIのプロジェクトキーを保存します。
- **Gemini** は **表示 → Gemini APIキーを設定…** でGoogle AI StudioのGemini APIキーを保存します。
- 通常の会話で入力欄の上にある返信設定を開き、**OpenAI · Responses API** または **Google · Gemini API** を選びます。確認を読んでから送信します。キーはmacOSのログインキーチェーンに保存され、各メニューから変更・削除できます。OpenAIキーが未登録の場合は、同じメニューから保存済みのcraft CLIキーをコピーできます。

Each regular chat saves its own API provider. Switch between an OpenAI chat and a Gemini chat to continue either one. Their residents appear in the same village as the rest of your conversations.

APIの接続先は通常の会話ごとに保存されます。OpenAIとGeminiの会話を切り替えて続けられ、ほかの会話と一緒に同じ村に住民として表示されます。

## Source and Electron development / ソース版とElectron開発版

Start the backend with `A2ACRAFT_OPENAI_API_KEY` and/or `A2ACRAFT_GEMINI_API_KEY` in its process environment. Run `node server.mjs` from the repository root, or `npm run desktop` for Electron. In the app, select the desired API per chat.

ソース版は `A2ACRAFT_OPENAI_API_KEY` と `A2ACRAFT_GEMINI_API_KEY` のうち使う接続先のキーを環境変数として渡し、リポジトリ直下で `node server.mjs` を実行します。Electron開発版の起動は `npm run desktop` です。

## Data and billing / データと料金

Changing providers saves the selection and leaves the draft in place. Each API send includes the submitted text and up to six completed exchanges with that API in the same chat since the backend started. Responses are saved in the local transcript. The API modes support text chat. API usage draws on the corresponding provider’s quota and billing. On-device AI runs locally.

接続先の変更は設定だけを保存し、下書きを保持します。APIへ送るのは、入力した本文と、バックエンド起動後に同じ会話・同じAPIで行った最大6往復です。返信は端末の履歴に保存されます。APIモードはテキスト会話に対応し、利用量は接続先のAPIプロジェクトに計上されます。端末内AIは端末上で実行されます。
