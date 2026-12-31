# A2ACraft model checks

[Quint](https://quint.sh/) checks fourteen finite models. Each
model has a matching JavaScript test against application code. These checks
run on [relevant pull requests](../.github/workflows/quint.yml) to `main`
and on manual dispatch. They need no account, network service or signing
credentials after package installation.

| Model and implementation traces | Safety boundary | Scope of the fixture |
| --- | --- | --- |
| [Encounter](encounters.qnt) · [runner](conformance.mjs) | One agreement, at most one save and one launch. A write admitted before opt-out may finish, but the task cannot start after interruption. | One pair within a cooldown interval. The runner uses synthetic dialogue, storage and dispatch. See the [product rules](../docs/village-encounter-tasks.md). |
| [Team](team.qnt) · [form](team.mjs) | Recheck both squad and worker on submit. A stale card or blocked attempt keeps both drafts. | Two squads, two workers, one shared worker. The real submit handler uses minimal DOM controls and an in-memory delivery adapter. |
| [Growth](growth.qnt) · [service](growth.mjs) | Recheck the last slot, source signature and participation before saving. A consumed topic needs fresh material. | Population 98–100. Synthetic source candidates and delayed replies exercise the real service. A manual addition may take the last slot. The cap applies only to automatic growth in this mode. |
| [Family](family.qnt) · [runner](family.mjs) | Two voices, at most one child, fresh replies before adulthood, independent home only after adulthood. | One household. See [exchange diary requirements](../docs/exchange-diary-srs.ja.md) and [verification](../docs/exchange-diary-verification.ja.md). |
| [Voice](voice.qnt) · [runner](voice.mjs) | Independent lessons, reset and stale write rejection. | Two children, one prompt. [HimePiyo FRD](../docs/himepiyo-frd.ja.md). |
| [Ask a parent](parent.qnt) · [runner](parent.mjs) | Only the chosen parent's matching GPT turn can answer. Closing and reopening cannot reuse a reply. | One child, two parents. See [HimePiyo FRD](../docs/himepiyo-frd.ja.md). |
| [Sharing](sharing.qnt) · [store](sharing.mjs) | A quest and discovery ID pair earns one credit. Reject conflicting kinds and extra fields. Preserve previous progress on failure. | Two quests with the same discovery ID, serialized imports, a real temporary store and an injected rename failure. |
| [Permissions](permissions.qnt) · [scheduler](permissions.mjs) | Check scheduling, quota and effective read-only scope. A restart during dispatch makes the outcome uncertain. A confirmed retry gets a new generation. | One due chat and one explicit retry. Uses the scheduler store, the server's continuation guard and policy functions against synthetic account and named-profile responses. No turn is sent. |
| [Village](village.qnt) · [combined fixture](village.mjs) | A scheduled turn blocks map sends and encounter admission. Local growth and discovery imports can continue. Reconnect cannot replay an uncertain turn. | Composes the five models above with one scheduled attempt, one remaining population slot, a no-task encounter and one discovery. Local births and contacts finish between user events. |
| [Drafts](drafts.qnt) · [persistence](drafts.mjs) | Undo after a lost acknowledgement must still survive close. Refuse to close on an unsuccessful flush. | Two drafts with whitespace and line breaks. Writes can fail before or after replacing the host snapshot. |
| [History](history.qnt) · [import and send](history.mjs) | Keep continued copies, skip known versions, recheck consent after refresh and reject automatic use. | Two source IDs with the same title, two revisions and synthetic Codex JSONL. |
| [Parallel](parallel.qnt) · [turns](parallel.mjs) | Drafts do not count as residents. First messages do, retries cannot duplicate them and stopping one chat leaves the other running. | Two independently started chats. The [session fixture](session-fixture.mjs) executes selected server functions with fake storage and turn callbacks. |
| [Twin questions](twins.qnt) · [sources](twins.mjs) | Four original residents yield two distinct questions and four source links. Reordering and restarts cannot duplicate a question. Edited statements cannot replace earlier quotations. | Two Japanese topics with one pair each. Uses automatic selection, local excerpts, in-memory conversation writes and the application's reference resolver. |
| [Draft transfer and work permission](handoff.qnt) · [timeouts](handoff.mjs) | Copy explicitly within five minutes for the original recipient only. A separate one-minute confirmation can enable file work once in one chat. Neither pending choice survives restart. | Both offers start together. Tests the draft offer, castle permits and chat workspaces with a controlled clock, temporary folders and in-memory settings. No terminal or model starts. |

## Run locally

Use Node 24 from the repository root. Dependencies stay inside `formal/`.

```sh
cd formal
npm ci --ignore-scripts --no-audit --no-fund
npm test --script-shell=/bin/sh
cd ..
node --test test/encounter-runner.test.mjs test/encounter-todo.test.mjs test/village-encounters.test.mjs \
  test/village-team-send.test.mjs test/village-party-control.test.mjs \
  test/discovery-code.test.mjs test/discovery-store.test.mjs test/resident-growth-provenance.test.mjs \
  test/policy.test.mjs test/project-codex-permissions.test.mjs \
  test/draft-persistence.test.mjs test/send-delivery.test.mjs test/chat-reply.test.mjs \
  test/project-delivery.test.mjs
node formal/release-check.mjs
```

## Interpret the results

For each model, [the runner](run.mjs) typechecks the specification, runs
deterministic Quint tests and [compares](check.mjs) named traces against
the application. The TypeScript evaluator runs locally without a JVM.

Each expansion keeps the previous states and adds every successor under
every event, including repeats and no-ops. `closureTest` checks that one more
expansion adds zero states. If that fails, inspect the new transitions before
increasing the budget. After closure, `safetyTest` checks all reachable states
and `edgesTest` checks every state/event pair. Witness tests require successful
paths too. CI prints the state and event counts for each model.

Exhaustiveness is limited to each finite abstraction. The village model
reuses five transition functions and checks a slice of their joint behavior.
The comparisons cover selected application paths. The UI, live Codex execution,
OS enforcement and eventual completion need separate acceptance tests.
Keep the model, implementation traces, regression tests and
workflow path filters aligned when changing a rule.

The download check compares both READMEs and Mac guides to the release
selected by Pages. CI also reads public release metadata to check that the
linked ZIP is uploaded with a size and SHA-256 digest. A new tag can appear
while a build is still running. This check does not download, sign or open the ZIP.
When a Pages or Mac verifier changes, review its checks before adding its exact
file or directory ID to the [delivery evidence rules](../project-delivery.mjs).
The regression tests also check that unknown scripts cannot attest to a successful launch or reply.

## Inspect a failure

From `formal/`, replace the module and trace with the failing case as needed.

```sh
./node_modules/.bin/quint repl -q --backend=typescript -r encounters.qnt::encounters \
  'after(["contact","propose","agree","write","off","on","commit","launch"])' \
  'reachable.filter(s => not(safe(s)))' \
  'reachable.filter(s => events.exists(e => not(legal(s, e, advance(s, e)))))'
```

The example ends interrupted with one save and zero starts.
Both filters should be empty.
