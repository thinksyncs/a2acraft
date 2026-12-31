import assert from 'node:assert/strict';
import {realpath} from 'node:fs/promises';
import {mock} from 'node:test';
import {CastlePermits, ConversationWorkspaces, restoreWorkPermission} from '../conversation-workspace.mjs';
import {createDraftOffer} from '../public/chat-reply.js';
import {compare, isolated} from './check.mjs';

const local = {id: 'a', actor: 'one', squad: 'north', owner: 'local-profile', text: '  一行\n二行  '};
const mismatch = {
  actor: {actor: 'two'}, squad: {squad: 'south'}, chat: {id: 'b'},
  account: {owner: 'second'}, occupied: {text: 'keep'}, sending: {pending: true},
};

async function observe(directory, trace) {
  const current = {...local, text: '', owner: 'first', signedIn: true};
  let chat = {id: 'a'}, saved = {...chat}, used = 0, copied = false;
  const spaces = new ConversationWorkspaces({
    directory: await realpath(directory), guard: () => false, changed() {},
    save: async () => { saved = structuredClone(chat); },
  });
  let permits = new CastlePermits(), offer = createDraftOffer();
  const token = permits.issue('files', chat.id).permit;
  offer.capture(local);
  assert.equal(offer.available(current), true);
  const start = Date.now();
  for (const event of trace) {
    if (event === 'minute' || event === 'fiveMinutes') {
      const deadline = start + (event === 'minute' ? 60_000 : 300_000);
      mock.timers.tick(Math.max(0, deadline - Date.now()));
    } else if (Object.hasOwn(mismatch, event)) {
      assert.equal(offer.available({...current, ...mismatch[event]}), false);
    } else if (event === 'dismiss') offer.clear();
    else if (event === 'copy') {
      const value = offer.take(current);
      if (value) {
        assert.ok(!copied);
        assert.equal(value, local.text);
        copied = true;
      }
    } else if (event === 'approve') {
      if (permits.consume(token, 'files', chat.id)) {
        used++;
        await spaces.change(chat, 'work');
      }
    } else if (event === 'revoke') {
      permits.revoke(chat.id);
      await spaces.change(chat, 'chat');
    } else if (event === 'otherChat') assert.equal(permits.consume(token, 'files', 'b'), false);
    else if (event === 'terminal') assert.equal(permits.consume(token, 'terminal'), false);
    else if (event === 'restart') {
      chat = structuredClone(saved);
      restoreWorkPermission(chat);
      permits = new CastlePermits();
      offer = createDraftOffer();
    }
    assert.equal(spaces.snapshot({...chat, id: 'b'}).thread.sandbox, 'read-only');
    assert.equal(spaces.snapshot(chat, {readOnly: true}).thread.sandbox, 'read-only');
  }
  // Consume only at the end to observe the remaining one-use confirmation.
  return [offer.available(current), copied, permits.consume(token, 'files', 'a'), used,
    spaces.snapshot(chat).thread.sandbox === 'workspace-write'];
}

await compare('handoff', ['offer', 'copied', 'pending', 'used', 'work'], {
  copyOnce: ['copy', 'copy'],
  differentClocks: ['minute', 'approve', 'copy'],
  expired: ['fiveMinutes', 'approve', 'copy'],
  scope: ['terminal', 'otherChat', 'approve', 'approve', 'restart', 'fiveMinutes'],
  pending: ['restart', 'approve', 'copy'],
  revoke: ['approve', 'revoke', 'approve', 'copy'],
  dismissed: ['dismiss', 'copy', 'approve'],
  ...Object.fromEntries(Object.keys(mismatch).map(event => [event, [event, 'copy']])),
}, async (_, trace) => {
  mock.timers.enable({apis: ['Date'], now: 1234});
  try { return await isolated(dir => observe(dir, trace)); }
  finally { mock.timers.reset(); }
});
