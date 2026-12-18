import assert from 'node:assert/strict';
import {parseCodexRolloutBundle} from '../codex-history.mjs';
import {compare} from './check.mjs';
import {session} from './session-fixture.mjs';

function incoming(id, text) {
  return parseCodexRolloutBundle([
    {type: 'session_meta', payload: {id, name: 'Same title'}},
    {type: 'event_msg', payload: {type: 'user_message', message: text}},
  ].map(JSON.stringify).join('\n'));
}

async function observe(_, trace) {
  let app = session(), reviewed, sent = false;
  const load = (id, text) => app.importHistories(incoming(id, text), 'rollout');
  const copies = () => app.conversations.filter(c => c.migration.sourceThreadId === 'first');
  await load('first', 'one');
  const v1 = copies()[0].migration.sourceDigest;
  for (const event of trace) {
    const chat = copies().at(-1);
    if (event === 'review') reviewed = chat.migration.sourceDigest;
    else if (event === 'original') await load('first', 'one');
    else if (event === 'refresh') await load('first', 'two');
    else if (event === 'sameName') {
      await load('second', 'one');
      reviewed = undefined;
    } else if (event === 'reopen') {
      app = session(structuredClone(app.conversations));
      reviewed = undefined;
    } else if (event === 'automatic') {
      const n = app.calls.length;
      await assert.rejects(app.send(chat, 'scheduled', 'fixture', 'medium', [], null, {}),
        /自動実行|共有/);
      assert.equal(app.calls.length, n);
    } else if (event === 'send') {
      const n = app.calls.length;
      try {
        await app.submitConversation(chat, {text: 'Continue', model: 'fixture',
          allowImportedContext: Boolean(reviewed), importedContextVersion: reviewed});
        assert.equal(app.calls.length, n + 1);
        sent = true;
        reviewed = undefined;
        chat.status = 'completed';
      } catch (error) {
        assert.match(error.message, /共有/);
        assert.equal(app.calls.length, n);
      }
    }
  }
  const rows = copies(), latest = rows.at(-1);
  if (rows.length === 2) assert.ok(rows[0].messages.some(m => m.text === 'Continue'));
  const other = app.conversations.filter(c => c.migration.sourceThreadId === 'second');
  assert.ok(other.length <= 1 && !other[0]?.migration.shareApproved);
  return [latest.migration.sourceDigest === v1 ? 1 : 2,
    reviewed ? (reviewed === v1 ? 1 : 2) : 0, latest.migration.shareApproved,
    rows.length, other.length > 0, sent];
}

await compare('history', ['revision', 'reviewed', 'approved', 'copies', 'other', 'sent'], {
  browse: ['original', 'original', 'reopen', 'send'],
  stale: ['review', 'refresh', 'send'],
  refreshed: ['refresh', 'original', 'review', 'send'],
  separate: ['review', 'send', 'refresh', 'original', 'send'],
  automatic: ['review', 'send', 'reopen', 'automatic'],
  names: ['sameName', 'sameName', 'send'],
  reopened: ['review', 'reopen', 'send'],
  newCopy: ['review', 'send', 'refresh', 'review', 'send', 'sameName'],
}, observe);
