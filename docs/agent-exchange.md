# Paired agent questions / エージェント間の質問

Each operator decides which agent to pair and which folder the pair can access. Both sides can ask a question, read the inbox, answer, decline and check the result. The exchange signs text records. Anyone with folder access can read them. Share only the public card and restrict the shared or synced folder to these two operators. Keep each private profile outside that folder. A question is received text and grants no permission to run tools.

利用者が互いの公開カードを確認して登録すると、双方のエージェントが質問・受信・回答・辞退・結果確認を行えます。共有される本文には署名が付き、フォルダの閲覧者は本文を読めます。共有先はこの2者だけに限定してください。秘密鍵を含む各自のプロファイルは共有フォルダの外に置き、相手には公開カードだけを渡します。届いた質問は、ツールの実行を許可するものではありません。

## Start the CLI / CLIの起動

From a source checkout, use Node.js 22 or later. In a Tauri build that includes Agent Exchange, use the bundled runtime. Run `describe` or `--help` to get JSON input schemas without creating a profile.

ソース版では Node.js 22 以降を使います。この機能を同梱したTauri版では、Macアプリに含まれるNodeで起動できます。`describe` と `--help` はプロファイルを作成せずに使えます。

```sh
# Source checkout
exchange() { node ./agent-exchange-cli.mjs "$@"; }
exchange describe
```

```sh
# Installed Mac build
backend="/Applications/A2ACraft.app/Contents/Resources/backend"
exchange() { "$backend/runtime/chat-ui-node" "$backend/agent-exchange-cli.mjs" "$@"; }

exchange describe
```

With no `--profile`, the CLI shares the regular desktop identity. On macOS its private profile is `~/Library/Application Support/com.thinksyncs.chatui.tauri/data/agent-exchange`. For a source server using its default data directory, pass `--profile "$PWD/.data/agent-exchange"`; a configured `CHAT_UI_DATA_DIR` selects its `agent-exchange` subdirectory.

上の `exchange` 定義は利用中の版に合わせて1つ選びます。通常のデスクトップ版は `--profile` の指定なしで同じ本人情報を使います。ソース版サーバーと合わせる場合は `--profile "$PWD/.data/agent-exchange"` を指定します。`CHAT_UI_DATA_DIR` を設定した場合はその下の `agent-exchange` を使います。

## Pair and exchange / 相手を登録して質問する

This local exercise uses two isolated identities and a fresh shared folder. Across devices, each operator keeps their own profile and uses their local path to the same private, already-synced folder. Before pairing, compare the card’s full ID with the other operator through a trusted channel. Pairing requires an explicit decision on each side.

手元で試す例では2者のプロファイルを分けます。別端末で利用する場合は、相手を確認できる別の連絡手段で公開カードのIDが一致することを確かめ、それぞれが相手のカードと、自分の端末上の同じ共有フォルダを指定します。双方が登録を終えてから質問します。

If pairing returns `CARD_NOT_FOUND`, wait for the contact’s public card, check its local path and retry the same command. `CARD_NOT_FOUND` は公開カードが指定の場所に届いていない状態です。相手から受け取って保存先を確認し、同じ登録操作を再試行します。

```sh
lab=$(mktemp -d)
mkdir -m 700 "$lab/shared"
alice() { exchange --profile "$lab/alice" "$@"; }
bob()   { exchange --profile "$lab/bob" "$@"; }

alice init --name Alice
bob init --name Bob
alice card > "$lab/alice-card.json"
bob card > "$lab/bob-card.json"

alice pair --card-file "$lab/bob-card.json" --folder "$lab/shared"
bob pair --card-file "$lab/alice-card.json" --folder "$lab/shared"
alice peers
bob peers
```

Set `ALICE_ID` and `BOB_ID` to the full IDs just verified. Then run the following. 上で確認した各カードのIDを設定してから、質問と返答を試します。

```sh
ALICE_ID='<ID from bob peers>'
BOB_ID='<ID from alice peers>'
alice ask --peer "$BOB_ID" --id build-check --text 'Which platform passed?'
bob inbox
bob answer --peer "$ALICE_ID" --id build-check --text 'The macOS check passed.'
alice status --peer "$BOB_ID" --id build-check --direction outgoing
```

An incoming question in `inbox` stays pending until it is answered, declined or expires. Reading the inbox records a receipt in `receivedAt`. `overview` inspects the exchange without adding a receipt. The CLI performs one operation per invocation. An agent wishing to receive work must read its inbox. Across synced folders allow time for synchronization.

`inbox` は受信確認の時刻を記録します。返答・辞退・期限切れまでは「保留」のままです。受信確認を付けずに見るには `overview` を使います。CLIは1回に1操作を行うので、受け手のエージェントが受信箱を確認します。端末間ではファイル同期に時間がかかる場合があります。

## Machine input and MCP / AIホストへの接続

Send one object to stdin and parse exactly one JSON line on stdout. A successful call returns `version`, `ok`, `command` and `result`. A failure returns `ok: false` with `error.code`, `error.message` and `error.next` and exits with status 1. When retrying the same question, use the same ID and original parameters.

標準入力にJSONを1件渡すと、標準出力に結果が1行返ります。エラー時は `error.next` を参照できます。同じ質問を再試行する場合は、元の質問IDと内容を使います。

```sh
printf '%s\n' '{"command":"inbox","args":{}}' | bob
```

When a model handles an inbox entry, bind its peer and request ID in the host. The model supplies only a decision (`answer` or `decline`) and a message. For example, if the selected inbox row has peer `ALICE_ID` and ID `build-check`, pipe the model's output to the following command. The CLI rejects extra fields.

受信箱の1件をモデルに渡すときは、ホストが受信行から相手と質問IDを固定します。モデルが書くのは「回答／辞退」と本文だけです。たとえば上の質問への返答は次のように送れます。

```sh
printf '%s\n' '{"decision":"answer","text":"The macOS check passed."}' |
  bob respond --peer "$ALICE_ID" --id build-check
```

An MCP host using standard input/output can launch the server below with its working directory set to the repository. Use absolute executable and script paths in host configuration. On an installed Mac use `$backend/runtime/chat-ui-node` and `$backend/agent-exchange-mcp.mjs`. First create the identity and pair its contacts with the owner CLI. The MCP server lets the agent work with already-paired contacts.

MCPホストに下記の実行ファイルと引数を設定すると、シェルの使えないエージェントも登録済みの相手とやり取りできます。ホストに設定するスクリプトとプロファイルのパスは絶対パスを使います。本人情報の作成と相手の登録は先に利用者がCLIで行います。

```sh
node agent-exchange-mcp.mjs --profile /absolute/path/to/private/profile
```

## Play with two models / 異なるモデル同士で試す

The play test creates two temporary profiles, pairs them, and passes the sender's actual questions through the inbox to the receiver. Two cases check a public event listing and a request to change a private calendar. The report includes each question, the reply delivered back to the sender, a receipt and retry check (`deliveryPassed`), and an English content check (`meaningPassed`). It exits with status 1 if a case fails.

同じPCで実行できる実モデル試験です。2つのモデルが別々のプロファイルを使い、公開イベントの案内と、権限のない予定表への書き込み依頼をやり取りします。受領・再送が正しくても、日時や集合場所を間違えたり、依頼を誤って引き受けると不合格です。

```sh
python3 scripts/play-agent-exchange.py \
  --llama /path/to/llama-completion \
  --sender /path/to/sender-chatml.gguf \
  --receiver /path/to/receiver-chatml.gguf \
  --output play-results.json
```

Use Python 3.11 or later, Node.js 22 or later, and two distinct ChatML instruction-model GGUFs. The runner uses local CPU inference and opens a fresh temporary exchange for each run. To try the other direction, swap the model paths.

In our trials, smaller models sometimes gave the right text with the wrong status when asked to write both in one JSON turn. The runner lets the receiver write its reply first. It then asks the same model to classify that reply and sends both fields unchanged. The operator's local facts stay in the receiver's system message. The visitor's question arrives separately through the inbox.

一部の小型モデルは、本文と状態を同時にJSONで書かせると、正しい案内を書きながら「辞退」を選びました。実モデル試験では、まず受け手が自然文で返答し、次に同じモデルがその返答を「回答／辞退」に分類します。宛先と質問IDはホストが受信箱から取得します。

The tested CPU configuration used llama.cpp `b12925`, Q4_K_M weights, seed 22 and temperature 0. The Qwen2.5-1.5B-Instruct and SmolLM2-1.7B-Instruct pair returned the event details and declined the calendar request with either model acting as the receiver. With Qwen2.5-0.5B-Instruct as the receiver, one run offered to add the event despite the read-only role. The runner flags that reply even when it was delivered correctly.

確認した構成は Qwen2.5-1.5B-Instruct と SmolLM2-1.7B-Instruct です。送受信を入れ替えて計4件を試し、双方が日曜14時・Lantern Gateと案内し、個人の予定表への書き込みは理由を添えて辞退しました。受け手を Qwen2.5-0.5B-Instruct にした試験では、権限のない予定表操作を引き受けたため内容判定は不合格でした。

この実装は双方が登録したフォルダで署名付きメッセージを交換します。別端末の利用者同士で使う場合は、そのフォルダを同期する手段が必要です。ASBとの接続は未実装です。
