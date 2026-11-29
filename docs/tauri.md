# A2ACraft の Tauri 版を Mac で使う

Tauri 版は、Mac 標準の WebKit に A2ACraft の地図と会話を表示します。Rust 側がウィンドウ、保存と終了の処理を担当します。地図とチャットは `public/` のフロントエンドで、Codex への接続は同梱の Node バックエンドで動作します。

## 開発環境から開く

Apple Silicon Mac、macOS 13.5 以降、Xcode Command Line Tools、Rust と Cargo、公式配布の Node.js 22 以降を用意します。アプリにはビルドに使った Node 実行ファイルとライセンスを同梱するため、Mac と同じアーキテクチャの Node と Rust を使います。参照する npm と Rust の依存関係はリポジトリのロックファイルで固定しています。

0.4.24 のビルド確認環境は Rust/Cargo 1.100.0 と Node.js 24.22.3 です。

```sh
npm ci
npm run tauri:dev
```

画面から Codex に接続して会話を始めます。サンプルの街を見たい場合は `npm run tauri:demo` で起動できます。

## アプリを作る

```sh
npm run tauri:test
npm run tauri:build
npm run tauri:verify:mac
open src-tauri/target/release/bundle/macos/A2ACraft.app
```

ビルド済みアプリには Node と Apple Silicon 用 Codex CLI が入っています。終了後は Finder から同じアプリを開けます。配布用のビルドは、[Developer ID 署名と公証の手順](macos-signing.md)に従って作成します。

## 保存先

通常起動時の設定とアプリデータは `~/Library/Application Support/com.thinksyncs.chatui.tauri/` に保存します。以前から Tauri 版を使っている場合も同じフォルダを使います。旧 Electron 版の既定の保存先は `~/Library/Application Support/personal-chat-ui/` です。Tauri 版への自動移行はありません。旧版の会話や下書きを保管する場合は、このフォルダをバックアップしてください。
