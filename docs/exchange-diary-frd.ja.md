# 交換日記と家族のライフサイクル　FRD

[SRS](exchange-diary-srs.ja.md) を要求の原本とする。村の「住民の対話」から「交換日記」を開く。例ではユイが夜の図書館について書き、レンが駅のロッカーについて書く。ページを開くと、別の筆跡で「ねえ、図書館とロッカーを組み合わせたら、何ができるかな？」という問いが現れる。三人目を訪ねると、その問いから会話を続けられる。

## 操作と判定

| ID | 事前条件と操作 | 受け入れ条件 |
| --- | --- | --- |
| ED-01,02 | 通常の発言のある会話か独立済みの子を選択。取り込み、通常の対話由来の住民、作業中の候補、同じ会話・同一スレッド、既に求婚中か既婚、血縁の重なる候補は除外。 | 相手の承諾前は求婚中。相手役の承諾で結婚を祝い、二人の家に約束と表札を表示。辞退で二人とも再選択可。家族を選ぶ操作は自動対話への参加設定を変えない。 |
| ED-03 | 結婚後、求婚者から順に、直近の表示可能な発言のうち一節を選ぶ。その一節にある関心語と得意分野を指定。 | 両者の記録に出典と書き手を付ける。本文を直接 API に送っても出典として受け付けない。誕生前のリセットで二人とも書き直せる。誕生時も出典と内容の一致を再確認。 |
| ED-04,05 | 二つの異なる一節と異なる関心語が揃ったら次のページを開く。 | 子は関心語を両方使い、固有の視点に応じた質問をする。各親から一つの得意分野と、片方から髪色、他方から瞳の色を得る。視点と色はIDから決め、日記の肖像と文字で示す。技術的なスキルのインストールは行わない。 |
| ED-06 | 幼児の問いに利用者が返事をし、子の会話で回答が完了した後に成長を記録。次は親一人と取り組んだ内容を日記に記入。その後、子の会話で新規の依頼と回答を完了し、一人で達成したことを記入。 | 会話は子の会話IDに結び付いた利用者発言と、それに続く完了した回答が必要。共同作業時点までの発言は単独の成果に再利用できない。共同作業と単独成果の内容はプレイヤーの申告。共同作業をした親の技を習得したと表示。 |
| ED-07 | 成人になってから独立を選ぶ。 | 自分の表札のある家、親子の往来、次の求婚が可能。仕事の建物、元の家族、親の会話を保持。 |
| ED-08,09 | 新規会話は既存の住民の対話と同じ共有確認を通す。家族操作は現在の版だけを受け付け、保存が成功してから通知。 | 失敗したら以前の状態で再試行可能。同じ版で二重に送った場合の成功は一回まで。再起動で既存の家族・特性と進行を復元。 |
| ED-10 | 日記を再度開くか更新すると、現在の段階、進める操作、親と子へのリンクが分かる。 | 日本語と英語で操作名と進行を読める。入力はプレーンテキストとして扱う。通常の対話画面は単独でも使用可能。 |

## ローカル API

GET と POST のパスは共に `/api/resident-family`。成功時は最新の `{families,candidates}` を返す。候補は `{id,name}`。家族には次の項目がある。

- `id,revision,parentIds:[A,B],names:[nameA,nameB],promise,locale,stage,entries,createdAt`。段階は `proposed → married → infant → child → youth → adult → independent`。結婚後は `marriedAt` を記録。
- 表示用の `options:[{messageId,digest,excerpt}]` は次の書き手が選べる一節。子の会話に新しい完了済み応答がある場合は `canGrow:true`。これらは保存しない。
- `entries:[{id,messageId,digest,excerpt,focus,skill}]` の id は親の会話ID。skill は `research,build,design,review` のいずれか。
- 誕生後は `childId,question,bornAt,traits:{interests:[a,b],skills:[a,b],hair,eyes,outlook}`。色は #rrggbb、outlook は `inventor,explorer,helper`。共同作業後は `mentorId,lesson`、成人後は `result`、独立後は `independentAt` を含む。

| POST の action | 追加フィールド | 制約 |
| --- | --- | --- |
| propose | parentIds, promise, locale | 求婚者が先頭。約束は1〜120文字。新しい id を採番、revision は1から開始。 |
| accept / decline | actorId | B のみ。decline は記録を取り消す。 |
| write | actorId, messageId, digest, focus, skill | 順に A、B。関心語は一節の連続した1〜32文字。 |
| reset | なし | married、記入済み、誕生前のみ。 |
| birth | なし | 二人分の記録と現在の出典が必要。 |
| grow | なし | infant かつ canGrow。 |
| learn | mentorId, lesson | child かつ親の一人を指定。共同作業の記録は1〜200文字。 |
| complete | result | youth かつ canGrow。単独の成果は1〜200文字。 |
| leave | なし | adult のみ。 |

propose 以外はすべて `id,revision` が必要。actorId はプレイヤーが操作する役で、本人認証を表さない。拒否時は変更せず理由を返す。クライアントは再読込してから次の操作を選ぶ。出典の変更時は reset で再選択できる。家族本体を A の会話の family に保存し、子の会話には familyOriginId と familyTraits、residentTwin の出典参照と問いを保存する。独立した子が別の家族の A になる場合も出自が保たれる。
