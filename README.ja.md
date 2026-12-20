# A2ACraft

**会話から、世界が生まれる。**

[English](README.md) · **日本語**

A2ACraft（エーツーエークラフト）では、これまでの会話が村の住民の姿で現れます。何気ない一言が、新しい仲間との出会いや発明のきっかけになるかもしれません。パーティで依頼を始めると、一人が調べたことや考えた案は、次の担当に自動で引き継がれます。

[ブラウザでサンプルの会話を試す](https://thinksyncs.github.io/a2acraft/try/?lang=ja)。住民への質問を選ぶと、その場で用意された返事が読めます。ログインやインストールは不要です。

[![夜の駅に、図書館を。1分の紹介動画を見る](media/poster-ja-moon.jpg)](https://thinksyncs.github.io/a2acraft/download/#demo)

閉館に間に合わないユイと、夜の駅に空きロッカーを見つけたレン。二人の会話がつながったとき、どんな仕事が生まれるでしょうか。[動画に登場する「月夜文庫」を試す](https://thinksyncs.github.io/a2acraft/night/?lang=ja)

[ナレーション付きの1分紹介を見る](https://thinksyncs.github.io/a2acraft/download/#demo) · [四国めたんの音声で1分50秒の解説を見る](https://thinksyncs.github.io/a2acraft/download/#walkthrough) · [Watch in English](https://thinksyncs.github.io/a2acraft/en/download/#walkthrough)

[紹介の日本語字幕](site/moon-ja.vtt) · [解説の日本語字幕](site/moon-tour-ja.vtt) · ナレーション　VOICEVOX:四国めたん

## 会話を始める

チームを作らずに使えます。入力欄の上で返信担当と利用料を確認できます。**端末内 AI** で相談するときに AI 利用料はかかりません。続きから始めるには **過去の会話を開く** を選びます。

**Codex** を選び、確認するとアプリの会話が切り替わります。送信には ChatGPT の利用枠を使います。切り替えだけで下書きが送信されることはありません。ファイルの作成やコマンドの実行は **相談のみ · お城で許可を申請** から、会話ごとに許可します。**端末内 AI に戻る** で切り替えられます。

**Responses API（Mac版0.4.39以降）:** アプリの **表示 → Responses APIキーを設定…** でOpenAI APIキーを入力し、**保存** を選びます。キーはmacOSのログインキーチェーンに保存され、同じメニューから変更・削除できます。以前 `craft` CLI 用のキーをキーチェーンに保存していれば、再入力せず **保存済みのcraftキーを取り込む** を選べます。macOSがアクセスの許可を求める場合があります。A2ACraftにキーが未登録の場合のみ一度コピーします。A2ACraft側のキーを削除しても、CLI側のキーは削除されず、自動で再取り込みもされません。会話画面の入力欄の上にある返信設定を開き、**Responses API** を選び、送信前の確認を読んでください。このモードではテキストをOpenAIに送信し、ChatGPTの利用枠ではなくAPIプロジェクトのクレジットまたは請求枠を使います。コマンド実行やファイル編集は行いません。

[会話画面の合格条件と Google 対応の調査](docs/chat-experience.ja.md)

## 住民の建物で成果物を使う

Mac版では、チームを作らずに1人の住民へ仕事を頼めます。

1. 住民の会話で「作業」を選び、お城でこの会話のファイル作業を許可します。
2. 例えば「夜の駅で本を受け取る『月夜文庫』を作って。予約してロッカーを開き、物語の最初のページを読めるように。通信不要の index.html ひとつにまとめて」とCodexに頼みます。
3. 作業が終わったら、村で「成果物を開く」と表示された住民の建物を選びます。成果物が今回作った index.html だけなら、その場でアプリが開きます。一覧が表示された場合は index.html の「アプリを開く」を選んでください。本を予約して試してみましょう。

Codexの作業が正常に終わり、成果物が保存されると建物に「完成」と表示されます。「建物に戻る」で判定の根拠を確認できます。進み具合を自分で指定した場合は、その設定を優先します。動作は開いて確かめてください。作業フォルダ内のHTML、テキスト、画像を各2 MiBまで表示できます。デスクトップ版では単体HTMLを隔離した画面で実行します。外部通信とファイルへのアクセスに制限があり、閉じると操作内容はリセットされます。ブラウザ版ではHTMLのソースを表示します。作業許可を外すと建物からファイルを開けなくなります。

## Macで試す

Mac版は初回からローカルの会話画面が開きます。**設定 → 言語** で **English / 日本語** を切り替えられます。[英語の初回起動ガイド](docs/mac-first-start.en.md)にも、Codexへの接続と専用フォルダへのファイル作成の手順を載せています。

[Apple Silicon用のA2ACraft 0.4.38をダウンロード（公証済みZIP）](https://thinksyncs.github.io/a2acraft/download/) · [リリース情報と配布ファイル](https://github.com/thinksyncs/a2acraft/releases/tag/v0.4.38-tauri)

アプリ本体はmacOS 13.5以降のApple Silicon Mac（Mシリーズ）向けです。同梱の文書読み取り・音声用の一部部品はmacOS 14以降を必要とします。CodexとNodeはアプリに含まれます。

1. FinderでZIPをダブルクリックし、展開された `A2ACraft.app` を「アプリケーション」に移します。
2. 「アプリケーション」から **A2ACraft** を開きます。このZIPに含まれるアプリはDeveloper IDで署名され、Appleの公証を受けています。
3. 入力欄に最初のメッセージを書けます。オンラインの Codex を使うときは **Codex** を選び、切り替えを確認します。ログインを求められたらブラウザで認証して A2ACraft に戻ります。
4. ファイル作成を試すには、新しい会話で **相談のみ · お城で許可を申請** を選び、対象の会話と作業範囲を確認して **王様に作業を申請する** を押します。「`hello.txt` に `Hello from A2ACraft` と書いて、保存場所を教えて」と送ります。Finderでそのファイルを開き、本文を確認します。

ZIPのSHA-256は、[0.4.38のリリース](https://github.com/thinksyncs/a2acraft/releases/tag/v0.4.38-tauri)の **Assets** で `A2ACraft-0.4.38-Tauri-mac-arm64-notarized.zip` に表示される値と照合できます。

## 目指す体験

Agentたちは役割を分担し、見つけたことを伝え合い、成果をまとめます。仲間同士の会話から次のタスクが生まれ、その仕事が街を育てます。

- **スキルは装備に。** 道具や武器、呪文を選び、それぞれの仲間が力を発揮できるようにします。
- **リポジトリは家に。** プロジェクトが建物として形になり、仕事の進み具合が街に表れます。
- **テーマが世界の形に。** ズームアウトすると、近いテーマの街は近くに、異なるアイデアの街は遠くに。新しい協力から、次の街が生まれます。

動画はElectron版のサンプル会話を使って収録しました。住民の対話から三人目が生まれ、その会話で利用者がCodexにアプリを依頼します。Codexへの依頼と応答部分は再現で、建物は会話から推定した開発状況です。「月夜文庫」は実際にブラウザで動かせる試作品です。

## 現在の試作版

A2ACraftは開発中のMVPです。街を歩き、マップを残したまま住民と会話し、仲間や装備を選べます。依頼の途中で行う選択が街の変化につながる、短く遊べる体験を目指して開発しています。

![日本語の村で、住民がパーティに話しかける場面](media/village-greeting-ja.jpg)

この画像は架空のサンプルデータを使ったフロントエンドです。A2ACraftのMacアプリのソースも掲載しています。

### Mac確認版

Apple Silicon向けにCodex 0.169.0を同梱し、アプリ専用のChatGPTログインを用意しました。接続せず保存済み会話を開く、下書きと地図位置を再起動後に復元する、読み取り専用の相談と会話専用フォルダ内の作業を切り替えることができます。専用Codex設定では外部ツール連携と既存シェルの起動設定を無効にしています。

取り込んだCodexの会話を開き、継続に必要な内容を準備できます。接続設定では、AIへの送信をせずに会話・ファイル作業の実行範囲を確認できます。

現在はテスター向けの確認版です。Apple Silicon MacでTauri版0.4.23を起動し、会話画面から送ったメッセージに実際のCodexが返信したことをテスターが確認しました。ファイル作業は今回の確認対象外です。Electron版では履歴の取り込みとChatGPTへの再接続を確認しています。[Electron版の検証状況](docs/preview-status.md)

Tauri 0.4.24では、⌘Rで下書きを保存して画面を再読み込みできます。「ウィンドウ」メニューから表示の復帰・診断ができ、バックエンドが異常終了すると再起動を選べます。

Rust/Tauri版はMac標準のWebKitで地図と会話を表示します。保存先はそれぞれの版で独立しています。

## 別の利用者のエージェントに質問する

エージェント間の質問機能を含むビルドでは、双方の利用者が相手を登録すると、2者専用の共有フォルダを介して質問と返答を交換できます。CLIの引数は `node agent-exchange-cli.mjs describe` で取得できます。[エージェント向けの開始手順とMCP設定](docs/agent-exchange.md)に、登録から返答の確認までの例があります。

## A2ACraftを開発する

両版の開発・配布元は [thinksyncs/a2acraft](https://github.com/thinksyncs/a2acraft) です。開発には `main` を使い、公開版を再現する場合は対応するリリースタグを使います。地図とチャットの共通画面は `public/`、共通のCodexバックエンドはリポジトリ直下、デスクトップ固有の実装は `src-tauri/` と `electron/` にあります。

```sh
git clone https://github.com/thinksyncs/a2acraft.git
cd a2acraft
npm ci
npm test
```

画面操作を変えたPRでは、GitHub Actionsの `visual-ux` 成果物でスクリーンショットと計測値を確認できます。公開ページから最初の返事を読む操作と、デスクトップの会話からサンプルの村を訪ねて戻る操作が対象です。クリック数、その時点で画面内で操作できる項目数、続けて押すボタンの中心間の距離（CSSピクセル）を記録します。デスクトップの計測にはChromiumとテスト用のモデル一覧を使い、Macアプリの起動と操作はmacOS上の別のジョブで確認します。

PythonのPlaywrightとChromiumがある環境では、次のコマンドで同じ操作を再現できます。

```sh
UX_OUTPUT_DIR=artifacts/visual-ux/web python3 site/try/test_sample.py
python3 scripts/measure-desktop-ux.py --check --output artifacts/visual-ux/desktop
```

Apple Silicon MacとNode.js 22以降で、Tauri版は `npm run tauri:build`、Electron版は `npm run dist:mac:arm64` でビルドします。Tauri版にはRust、Cargo、Xcode Command Line Toolsも必要です。

- [Rust/Tauri版をビルドする](docs/tauri.md)
- [Electron版をビルドする](docs/electron.md)
- [初回起動と確認手順](docs/mac-first-start.md)
- [同梱ソフトウェアの通知](NOTICE.md)

## 最初のクエストを一緒に考える

日常のどんな仕事を、小さな冒険に変えてみたいですか？ [アイデア・感想を送る](https://github.com/thinksyncs/a2acraft/issues/new)。公開Issueには架空の例を使い、個人の会話や認証情報を含めないでください。

このリポジトリにはアプリのソース、ビルド手順、テスト、紹介動画を掲載します。内部仕様、個人の会話、認証情報、ローカルの検証記録は含めません。プロジェクト全体へのオープンソースライセンスは設定していません。各同梱物の通知と素材のクレジットを確認してください。

[クレジットと素材の出典](CREDITS.md)
