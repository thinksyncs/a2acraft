import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {InboxStore} from '../inbox.mjs';
import {newestInbox} from '../public/activity.js';

test('two same-title births keep distinct destinations and preserve each read receipt through replay and restart', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'a2acraft-birth-inbox-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const broadcasts = [];
  const store = await new InboxStore(directory, snapshot => broadcasts.push(snapshot)).load();
  const first = {id:'first', title:'同じ話題', createdAt:10};
  const second = {...first, id:'second', createdAt:20};
  const snapshot = {residentBirths:[first, second, second]};
  await Promise.all([store.observe(snapshot), store.observe(snapshot)]);
  assert.equal(broadcasts.length, 1);
  const [newer, older] = broadcasts[0].items;
  assert.deepEqual(broadcasts[0].items.map(item => item.source.conversationId), ['second','first']);
  assert.notEqual(newer.id, older.id);
  assert.equal(broadcasts[0].unreadCount, 2);

  const read = await store.markRead(newer.id);
  assert.equal(read.unreadCount, 1);
  assert.ok(Number.isFinite(read.items[0].readAt));
  assert.equal(read.items[1].readAt, null);
  const reopened = await new InboxStore(directory).load();
  assert.deepEqual(await reopened.observe(snapshot), read);
  assert.equal((await reopened.markRead(older.id)).unreadCount, 0);
  assert.equal((await reopened.observe(snapshot)).unreadCount, 0);
});

test('a failed inbox write announces nothing and reconciliation recovers the durable chat once', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'a2acraft-birth-retry-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const broadcasts = [];
  const store = await new InboxStore(directory, snapshot => broadcasts.push(snapshot)).load();
  const snapshot = {residentBirths:[{id:'child', title:'次の問い', createdAt:123}]};
  const blocked = path.join(directory, 'inbox.json.tmp');
  await mkdir(blocked);
  await assert.rejects(store.observe(snapshot));
  assert.equal(store.public().unreadCount, 0);
  assert.deepEqual(broadcasts, []);
  await rm(blocked, {recursive:true});
  const reopened = await new InboxStore(directory, value => broadcasts.push(value)).load();
  const recovered = await reopened.observe(snapshot);
  assert.equal(recovered.unreadCount, 1);
  assert.equal(recovered.items[0].occurredAt, 123);
  assert.deepEqual(await reopened.observe(snapshot), recovered);
  assert.equal(broadcasts.length, 1);
});

test('out-of-order requests and event-stream snapshots cannot undo a read or hide a later birth', () => {
  const unread = {revision:1, unreadCount:1, items:[{id:'a',readAt:null}]};
  const read = {revision:2, unreadCount:0, items:[{id:'a',readAt:10}]};
  const second = {revision:3, unreadCount:1, items:[{id:'b',readAt:null},...read.items]};
  const arrivals = [unread, read, unread, undefined, second, read];
  let current;
  assert.deepEqual(arrivals.map(incoming => {
    current = newestInbox(current, incoming);
    return [current.revision,current.unreadCount];
  }), [[1,1],[2,0],[2,0],[2,0],[3,1],[3,1]]);
  assert.equal(current, second);
});

test('births beyond the historical deduplication limit cannot reappear as unread or displace a retained report', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'a2acraft-birth-retention-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const store = await new InboxStore(directory).load();
  const history = Array.from({length:10010}, (_, i) => ({id:'chat-'+i, createdAt:i, title:'History'}));
  // Leave both recent and old identifiers outside the bounded seen ledger.
  const residentBirths = [history.at(-1), ...history.slice(0,-1)];
  await store.observe({residentBirths});
  const read = await store.markAllRead();
  assert.equal(read.items.length, 500);
  assert.equal(read.items[0].source.conversationId, history.at(-1).id);
  assert.equal(read.unreadCount, 0);
  const replay = await store.observe({residentBirths});
  assert.equal(replay.revision, read.revision);
  assert.deepEqual(replay.items, read.items);
  const next = await store.observe({residentBirths:[...history,{id:'new',title:'New',createdAt:11000}]});
  assert.equal(next.unreadCount, 1);
  assert.equal(next.items[0].source.conversationId, 'new');
  assert.equal(new Set(next.items.map(item=>item.id)).size, 500);
});
