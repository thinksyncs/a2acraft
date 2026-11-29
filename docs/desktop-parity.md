# Electron版とTauri版の違い

どちらも同じ街・会話画面とNode.jsバックエンドを使用します。Apple Silicon Macで片方の版からもう片方に切り替えるときは、次の違いがあります。

| 項目 | Electron | Tauri |
| --- | --- | --- |
| 画面表示 | 同梱のChromium | macOSのWebKit |
| 通常の保存先（~/Library/Application Support/ 以下） | personal-chat-ui/ | com.thinksyncs.chatui.tauri/ |
| 読み上げ支援 | 表示メニューでChromiumの読み上げ支援を有効化 | WebKitとVoiceOverを使用。読み上げ支援が有効なとき、F6で会話履歴と入力欄を切り替え |
| 開発時の練習起動 | `npm run desktop -- --practice` | `npm run tauri:dev -- -- --practice` |

練習起動では、それぞれの通常の保存先の下にある `practice/` に会話と設定を保存します。初回は言語やCodex実行ファイルの設定を引き継ぎ、作業に使うフォルダは練習用に分けます。練習用の街からAIに依頼すると、実際のChatGPT利用枠を使います。架空のサンプル画面だけを試すには `npm run desktop:demo` または `npm run tauri:demo` を使います。

## プルリクエストでの検証

GitHub Actionsの「Desktop quality」がApple Silicon Mac上で共有UI・ホストのテスト、TauriのRustテスト、両版のパッケージ作成を実行します。最後に、両方のアプリに同梱したHTML・JavaScript・画像などのファイルをソースの `public/` と比較します。ファイルの欠落や内容の違いはこの比較で検出できます。描画エンジンによる表示の違いや、実際のVoiceOverの操作感は、各版を起動して確認します。
