import assert from 'node:assert/strict';
import {createDraftPersistence} from '../public/draft-persistence.js';
import {compare} from './check.mjs';

const original = '  下書き\n二行目  ', changed = '新しい内容';
const value = flag => flag ? changed : original;
async function observe(_, trace) {
  let disk, event, closed = false;
  const state = {drafts: {a: original, b: original}, layout: 4};
  const writer = createDraftPersistence({write: async data => {
    if (event === 'reject' || event === 'closeFail') throw Error('write rejected');
    disk = structuredClone(data);
    if (event === 'lostAck') throw Error('reply lost');
  }});
  await writer.persist(state);
  for (event of trace) {
    if (event === 'retry') await writer.retry();
    else if (event === 'close' || event === 'closeFail') {
      try { await writer.flush(); closed = true; }
      catch (error) { assert.equal(error.message, 'write rejected'); }
    } else {
      const key = event === 'editB' ? 'b' : 'a';
      state.drafts[key] = value(state.drafts[key] === original);
      await writer.persist(state);
    }
  }
  if (closed) assert.deepEqual(disk, state, trace.join(' → '));
  const {pending, error} = writer.state();
  return [state.drafts.a === changed, state.drafts.b === changed,
    disk.drafts.a === changed, disk.drafts.b === changed, pending, Boolean(error), closed];
}

await compare('drafts', ['a', 'b', 'diskA', 'diskB', 'dirty', 'error', 'closed'], {
  undoAfterLostAck: ['lostAck', 'editA', 'close'],
  undoAfterRejection: ['reject', 'editA', 'close'],
  keepBoth: ['editB', 'lostAck', 'retry', 'close'],
  refuseClose: ['editB', 'reject', 'closeFail'],
  retryClose: ['reject', 'closeFail', 'close'],
  uncertain: ['lostAck'],
  retry: ['reject', 'retry'],
}, observe);
