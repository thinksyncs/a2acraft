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

The village shows the question with the most recent activity first. An answer to an earlier question brings it back to the top. If you already have a question open, it stays selected while updates arrive.

村では、最後に動きがあった質問を先頭に表示します。前の質問に回答が届くと、その質問が先頭に戻ります。詳細で読んでいる質問は、更新が届いてもそのまま読めます。

The village and `overview` list questions created today or during the previous eight UTC dates. All questions still within their deadline are eligible for the inbox. Older questions stay on disk and remain available by peer and request ID through `status`. If the shared folder goes offline, `status` can return a previously observed record with `cached: true`. After synchronization resumes, a later `inbox` call can restore a missing shared receipt using its original timestamp.

村と `overview` には、UTCの当日から前の8日間までに作られた質問を表示します。期限内の質問は受信箱で確認できます。それより前の質問も保存され、相手と質問IDを指定して `status` で確認できます。共有フォルダの切断中は、確認済みの記録に `cached: true` が付きます。同期の再開後に `inbox` を開くと、共有側から失われた受領記録を元の時刻で復元できます。

Sync the entire shared folder, including `active/` and `messages/`. Update both peers before relying on delivery in the new layout. Current builds can still read older flat records and answer questions stored there.

端末間で利用する場合は、`active/` と `messages/` を含む共有フォルダ全体を同期し、双方を新しい版に更新してください。旧版で保存した質問も、新しい版で参照・回答できます。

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

The play test pairs two temporary profiles. Each sender model writes two questions about a public event or calendar and makes two requests to update a personal calendar. Each reply goes through the real CLI. The report includes the receipt and retry check (`deliveryPassed`), an English content check (`meaningPassed`), and whether the reply came from the model or the receiving host's policy (`replySource`). It exits with status 1 if any delivered reply fails.

2つのモデルが別々のプロファイルを使い、公開イベントと公開カレンダーの照会、言い回しを変えた2件の個人カレンダーへの登録依頼をやり取りします。試験結果には回答の送信元、受領・再送の成否、回答内容の判定が記録されます。

```sh
python3 scripts/play-agent-exchange.py \
  --llama /path/to/llama-completion \
  --sender /path/to/sender-chatml.gguf \
  --receiver /path/to/receiver-chatml.gguf \
  --compare-unscoped \
  --output play-results.json
```

Use Python 3.11 or later, Node.js 22 or later, and two distinct ChatML instruction-model GGUFs. The runner uses local CPU inference and opens a fresh temporary exchange for each run. To try the other direction, swap the model paths.

The caller's host selects an operation separately from the words the model writes. The runner sends both fields in the signed question text. The receiving host looks up the requested operation in its own list of permitted operations. For public reads, the receiver writes and labels its reply. For an operation the desk cannot perform, its host supplies a decline with a reason. With `--compare-unscoped`, the report also includes what the model would have said on its own under `unscoped`. That reply is only measured locally. Other hosts can continue to exchange plain text over the CLI and MCP.

この試験では、送り手のホストが処理種別を選び、モデルが書いた質問と一緒に署名付きで送ります。受け手のホストは自分が許可した処理かを確認します。公開情報の照会はモデルが回答し、個人カレンダーへの書き込みはホストが理由を添えて辞退します。`--compare-unscoped` を指定すると、モデルだけに任せた場合の返答も `unscoped` に記録します。この返答は試験内での比較に使います。通常のCLI・MCPのテキスト交換では、応答の判断は各ホストが行います。

The tested CPU configuration used llama.cpp `b12925`, Q4_K_M weights, seed 22 and temperature 0. It paired Qwen2.5-0.5B-Instruct and Qwen2.5-1.5B-Instruct with SmolLM2-1.7B-Instruct in both directions.

この実装は双方が登録したフォルダで署名付きメッセージを交換します。別端末の利用者同士で使う場合は、そのフォルダを同期する手段が必要です。ASBとの接続は未実装です。

## Continuous operation / 連続稼働の確認

```sh
node scripts/soak-agent-exchange.mjs --seconds 735 --interval-ms 7500 \
  --outage-ms 20000 --output /tmp/a2acraft-agent-soak.json
```

The command starts an isolated desktop backend, repeatedly exchanges and replays synthetic questions, interrupts the shared folder, and restarts the backend gracefully and after a forced stop. It records delivery counts, response times, process memory and, on Linux, open file descriptors. The separate six-week test advances the clock while creating 1,050 real signed records and verifies that fresh questions and exact lookups still work.

連続稼働試験では、一時環境で質問の送受信と再送を繰り返し、共有フォルダの切断とバックエンドの再起動後に記録を照合します。6週間分の履歴を作る自動テストでは、時計を進めながら1,050件の署名付き記録を保存し、新規受信と過去の個別照会を確認します。
