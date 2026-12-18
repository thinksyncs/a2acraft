# Village encounter checks

For one eligible pair during one cooldown window, can the same encounter
start twice, or start after the user turned encounters off?
The [product rules](../docs/village-encounter-tasks.md) allow a TODO write
already in progress to finish. Switching back on must never revive that
encounter. A late receipt can also describe work that started before opt-out.

## Run locally

Use Node 24 from the repository root. Dependencies stay inside `formal/`.

```sh
cd formal
npm ci --ignore-scripts --no-audit --no-fund
npm test --script-shell=/bin/sh
cd ..
node --test test/encounter-runner.test.mjs test/encounter-todo.test.mjs test/village-encounters.test.mjs
```

The [workflow](../.github/workflows/quint.yml) runs on relevant pull requests to
`main` and on manual dispatch. It needs no Codex account or signing credentials.
Keep the path filters aligned with imports when moving modules.

## What the checks cover

1. [Quint](encounters.qnt) expands the initial state by every event, including
   repeats, reordering and no-ops. The extra expansion in `closureTest` must
   add zero states. Once closed, every reachable state and every outgoing
   event is checked, regardless of sequence length. The current model has
   30 states and 15 events. Reducing the expansion budget to seven should
   fail the closure check.
2. A write requires agreement. A launch requires a saved TODO and an active
   encounter. Each happens at most once. Rejection, interruption and restart
   cannot trigger a retry. A successful trace must also be reachable.
3. [Conformance checks](conformance.mjs) compare eight scripted traces with
   the real [EncounterRunner](../encounter-runner.mjs). They compare terminal
   status, setting, accepted task, saves and starts. The restart case restores
   a snapshot taken just after saving, then reports the pair in reverse order.
   The adapters use synthetic replies, storage and dispatch.
4. The Node tests separately exercise contact detection, the runner and
   persisted TODOs. Eligibility, the passage of wall-clock time, concurrent
   pairs, real Codex calls, UI behavior and eventual completion are outside
   the model. The exhaustive result applies only to the finite abstraction.

To inspect a failing sequence, run this in `formal/` after installation.

```sh
./node_modules/.bin/quint repl -q --backend=typescript -r encounters.qnt::encounters \
  'after(["contact","propose","agree","write","off","on","commit","launch"])' \
  'reachable.filter(s => not(safe(s)))' \
  'reachable.filter(s => events.exists(e => not(legal(s, e, advance(s, e)))))'
```

The first result should be interrupted with one save and zero starts.
Both filters should be empty. When changing a rule, update the model,
the matching runner trace and the relevant implementation test together.
