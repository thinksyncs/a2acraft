# Apple Silicon Mac向けの署名・公証済み配布版を作る

`Notarized macOS build` はTauri版のA2ACraftにDeveloper IDで署名し、Appleの公証を受けたアプリを配布用ZIPにまとめます。

## 初回の設定

リポジトリの **Settings → Environments** で `macos-distribution` を作ります。署名に使う環境なので、**Deployment branches and tags** で信頼する `main` ブランチとリリース用の `v*-tauri` タグに実行を限定し、リポジトリの運用に応じて **Required reviewers** を設定してください。リリースタグを作成できる人も制限してください。

証明書を管理する方が、このEnvironmentの **Environment secrets** に次の4項目を直接登録します。認証情報の受け渡しにはGitHubの設定画面だけを使い、チャットやリポジトリへの貼り付けは避けてください。

| Environment secret | 登録する値 |
| --- | --- |
| `MACOS_CERTIFICATE_P12_BASE64` | Developer ID Application証明書と対応する秘密鍵を含む、パスワードで保護された `.p12` のBase64 |
| `MACOS_CERTIFICATE_PASSWORD` | その `.p12` を書き出したときに設定したパスワード |
| `APPLE_ID` | Appleの公証に使用するApple Accountのメールアドレス |
| `APPLE_APP_SPECIFIC_PASSWORD` | そのApple Accountで公証用に発行したアプリ用パスワード |

同じEnvironmentの **Environment variables** には、`APPLE_TEAM_ID` という名前で、Developer ID Application証明書を発行したチームのTeam IDを登録します。

Macで `.p12` を用意するには、キーチェーンアクセスの「自分の証明書」で、秘密鍵を展開できるDeveloper ID Application証明書を選び、パスワード付きの `.p12` として書き出します。以下のパスを手元のファイルに置き換えて実行すると、Base64値を端末に表示せずコピーできます。

```sh
/usr/bin/base64 -i "/path/to/A2ACraft-Developer-ID.p12" | /usr/bin/tr -d '\n' | /usr/bin/pbcopy
```

`MACOS_CERTIFICATE_P12_BASE64` に貼り付けて保存し、`/usr/bin/pbcopy < /dev/null` でクリップボードを空にします。

## 手動でビルドする

1. GitHubの **Actions → Notarized macOS build → Run workflow** を開き、ブランチに `main` を選んで実行します。
2. 実行が成功したら、その実行ページの **Artifacts** から `notarized-macos-arm64` をダウンロードします。
3. ダウンロードしたGitHubの外側のZIPを展開します。中にある `A2ACraft-<version>-Tauri-mac-arm64-notarized.zip` が配布用ファイルです。利用者は配布用ZIPを展開し、`A2ACraft.app` を「アプリケーション」にドラッグして開きます。

## GitHub Releaseに添付する

ワークフローが入ったコミットに `v<version>-tauri` のタグを付け、GitHub Releaseを公開します。たとえば、アプリのバージョンが `0.4.27` ならタグは `v0.4.27-tauri` です。ワークフローが成功すると、そのReleaseの **Assets** に `A2ACraft-0.4.27-Tauri-mac-arm64-notarized.zip` が追加されます。

この自動添付は、GitHubの画面から公開し、公開後の添付を許可するRelease向けです。immutable releasesを使う場合は先に手動ビルドを行い、検証済みZIPをドラフトに添付してから公開してください。別のActionsの `GITHUB_TOKEN` で公開した場合は、手動ビルドを利用してください。

失敗した場合は **Actions** で該当の実行を開き、失敗したステップを確認します。証明書の有効期限、Team ID、Environmentの設定など、ログが示す原因に対応してから再実行してください。
