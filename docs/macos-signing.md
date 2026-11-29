# GitHub ActionsでTauri版のMacアプリを署名する

Apple Silicon向けの `A2ACraft.app` をGitHubで配るときに使う証明書は **Developer ID Application** です。Appleが証明書を発行し、GitHub Actionsが同じ秘密鍵を使ってアプリを署名します。Apple Developer Programの個人チームで発行すると個人名義になります。ToppyMicrosの法人名義で配布する場合は、Appleで組織への変更が承認されてから法人チームを選んでください。[Appleの発行手順](https://developer.apple.com/jp/help/account/certificates/create-developer-id-certificates/)・[アカウントの変更](https://developer.apple.com/jp/help/account/membership/updating-your-account-information/)

## 1. 秘密鍵を一度だけ登録する

GitHubの **Settings → Environments** で `macos-signing` 環境を作成します。Deployment branches and tagsで許可するブランチを `main` のみに設定します。以下のSecretsとVariablesはすべてこの環境に登録します。手動ワークフローは、この変更が既定ブランチに入るとActionsタブに表示されます。

初めて鍵を用意する場合は、本人が管理する端末でOpenSSLと、この環境のSecretsを管理できるGitHub CLIを使います。下記を**新規の空のディレクトリ**で実行します。`gh secret list` に `MACOS_SIGNING_KEY_PEM` がある場合は既存の鍵を使って次の手順に進んでください。別の鍵に取り替えると、以前の鍵で作ったCSR・証明書は使えません。

```sh
gh secret list --repo thinksyncs/a2acraft --env macos-signing
set -o pipefail
umask 077
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -aes-256-cbc -out DeveloperID-encrypted.pem
openssl pkey -in DeveloperID-encrypted.pem | gh secret set MACOS_SIGNING_KEY_PEM --repo thinksyncs/a2acraft --env macos-signing
```

暗号化したバックアップとそのパスフレーズは自分で保管します。平文の秘密鍵はパイプでGitHub CLIに渡します。

## 2. GitHubでCSRを作り、Appleで証明書を発行する

1. `macos-signing` のEnvironment variable `MACOS_CSR_EMAIL` に証明書申請用の連絡先を登録します。このメールアドレスはダウンロード可能なCSRに含まれます。[AppleのCSR作成手順](https://developer.apple.com/jp/help/account/certificates/create-a-certificate-signing-request/)
2. **Actions → Mac certificate and signed app → Run workflow** を開き、ブランチ `main`、操作 `request-certificate` で実行します。
3. 結果ページから `Apple-Developer-ID-CSR` をダウンロードし、ZIP内の `A2ACraft.certSigningRequest` を取り出します。これはAppleへ送る公開の署名要求です。
4. Apple Developerの **Certificates, Identifiers & Profiles → Certificates → ＋** を開き、配布名義のチームで **Developer ID Application** を選択します。Account HolderがCSRをアップロードし、発行された `.cer` をダウンロードします。Appleの証明書APIにはDeveloper ID証明書の発行制限があります。[証明書の管理](https://developer.apple.com/account/resources/certificates/list)・[AppleのAPI仕様](https://developer.apple.com/documentation/appstoreconnectapi/certificates/)
5. ダウンロードしたファイル名に合わせて、証明書を登録します。

```sh
openssl base64 -A -in developerID_application.cer | gh secret set MACOS_CERTIFICATE_BASE64 --repo thinksyncs/a2acraft --env macos-signing
```

## 3. 公証用の認証情報を登録する

このワークフローはApp Store Connectの**チームAPIキー**でAppleの公証サービスを呼び出します。証明書の署名鍵と、公証のためのAPIキーは用途が別です。[Appleの公証ガイド](https://developer.apple.com/documentation/technotes/tn3147-migrating-to-the-latest-notarization-tool)

| 種類 | 環境の設定名 | 内容 |
| --- | --- | --- |
| Variable | `MACOS_TEAM_ID` | Apple Developerのメンバーシップに表示される、署名チームの10文字のTeam ID |
| Variable | `MACOS_NOTARY_KEY_ID` | 公証に使うApp Store Connect APIキーのKey ID |
| Variable | `MACOS_NOTARY_ISSUER_ID` | そのチームキーのIssuer ID |
| Secret | `MACOS_NOTARY_API_KEY_BASE64` | Appleから一度だけダウンロードできる `.p8` ファイルをBase64にした値 |

```sh
openssl base64 -A -in AuthKey_YOUR_KEY_ID.p8 | gh secret set MACOS_NOTARY_API_KEY_BASE64 --repo thinksyncs/a2acraft --env macos-signing
```

## 4. 署名済みZIPを作る

同じワークフローをブランチ `main`、操作 `sign-and-notarize` で実行します。アプリをビルドした後、証明書・秘密鍵・Team IDの一致を検査して署名します。Appleの公証がAcceptedになったらチケットをアプリに添付し、Gatekeeperで検証した結果をZIPにまとめます。Actionsの成果物 `A2ACraft-notarized-mac-arm64` に配布用ZIPと `SHA256SUMS` が入ります。公開のGitHub Releaseに載せる際は、このZIPをそのまま使用します。

プルリクエスト用の **Tauri quality** は本番の署名情報を使わず、テスト・ビルド・パッケージの内容を確認します。
