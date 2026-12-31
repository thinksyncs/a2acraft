import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { WorldArtifacts } from "../world-artifacts.mjs";

const id = "model-proposed-preview";

async function fixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "a2acraft-artifacts-"));
  const store = await new WorldArtifacts(directory, () => []).load();
  await store.mutate((value) =>
    value.items.push({
      id,
      kind: "preview",
      target: "http://127.0.0.1:4317/private?action=change",
      status: "needs_check",
      evidence: "URLの応答をまだ確認していません。",
      checkedAt: null,
    }),
  );
  t.after(async () => {
    await store.writing;
    await rm(directory, { recursive: true, force: true });
  });
  return store;
}

test("model-proposed URLs cannot request backend health probes", async (t) => {
  const store = await fixture(t);
  const before = store.public();
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    throw Error("backend request attempted");
  });

  await assert.rejects(
    store.check({ id }),
    /別画面で開き、利用できたかを確認/,
  );
  await assert.rejects(
    store.check({ id, confirmation: "probe" }),
    /別画面で開き、利用できたかを確認/,
  );
  assert.equal(requests, 0);
  assert.deepEqual(store.public(), before);
});

test("explicit user reports still update preview availability", async (t) => {
  const store = await fixture(t);
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    throw Error("backend request attempted");
  });

  const opened = await store.check({ id, confirmation: "opened" });
  assert.equal(opened.status, "ready");
  assert.match(opened.evidence, /利用者が別画面で開いて利用を確認/);
  const unavailable = await store.check({ id, confirmation: "unavailable" });
  assert.equal(unavailable.status, "unavailable");
  assert.match(unavailable.evidence, /利用者が未起動または利用できない状態を確認/);
  assert.equal(requests, 0);
});
