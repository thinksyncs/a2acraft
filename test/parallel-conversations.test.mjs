import assert from 'node:assert/strict';
import test from 'node:test';
import {moduleFixture} from './modules-fixture.mjs';

test('two interactive work chats own separate turns, work directories, messages and stop targets', async t => {
  const f = await moduleFixture(t, {localWork:true, holdTurnCompletions:true});
  const [a,b] = f.chats;
  const send = (chat, text, requestId) => f.post('send', {id:chat.id, text, requestId, model:'fixture-model'});
  assert.equal((await f.post('conversation-mode', {id:a.id, mode:'work'})).status, 200);
  assert.equal((await send(a, 'Prepare the design', 'design')).status, 200);
  assert.equal((await f.post('conversation-mode', {id:b.id, mode:'work'})).status, 200);
  assert.equal((await send(b, 'Test the map', 'map')).status, 200);
  const active = await f.state();
  const first = active.conversations.find(c=>c.id===a.id), second = active.conversations.find(c=>c.id===b.id);
  assert.equal(active.sharedExecutionBusy, false);
  assert.equal(active.active, true);
  assert.equal(first.status, 'running');
  assert.equal(second.status, 'running');
  assert.notEqual(first.threadId, second.threadId);
  assert.notEqual(first.turnId, second.turnId);
  assert.equal((await send(a, 'Should not start', 'design-again')).status, 400);
  assert.equal((await send(b, 'Test the map', 'map')).status, 200);
  assert.equal((await f.post('local-mode')).status, 400);
  assert.equal((await f.post('stop', {id:a.id})).status, 200);
  await f.update({holdTurnCompletions:false});
  const finished = await f.until(s=>s.conversations.find(c=>c.id===b.id).status==='completed');
  const savedA = finished.conversations.find(c=>c.id===a.id), savedB = finished.conversations.find(c=>c.id===b.id);
  assert.equal(savedA.status,'cancelled');
  assert.deepEqual(savedA.messages.map(m=>m.text), ['Prepare the design']);
  assert.deepEqual(savedB.messages.map(m=>m.text), ['Test the map','Fixture result 2']);
  const calls = await f.log(), turns = calls.filter(c=>c.method==='turn/start');
  assert.equal(turns.length, 2);
  assert.ok(turns[0].params.cwd.endsWith('/chats/'+a.id));
  assert.ok(turns[1].params.cwd.endsWith('/chats/'+b.id));
  assert.deepEqual(calls.filter(c=>c.method==='turn/interrupt').map(c=>c.params), [{threadId:first.threadId, turnId:first.turnId}]);
});

test('completion before the start reply cannot admit another send in the same chat too early', async t => {
  const f = await moduleFixture(t, {holdTurnStartReplies:true}), [chat,other] = f.chats;
  const send = (id,text) => f.post('send', {id,text,model:'fixture-model'});
  const original = send(chat.id,'First');
  await f.until(s=>s.conversations.find(c=>c.id===chat.id).status==='completed');
  assert.equal((await send(chat.id,'Too early')).status,400);
  const independent = send(other.id,'Independent');
  await f.until(s=>s.conversations.find(c=>c.id===other.id).status==='completed');
  await f.update({holdTurnStartReplies:false});
  assert.equal((await original).status,200);
  assert.equal((await independent).status,200);
  assert.equal((await send(chat.id,'Next')).status,200);
  const state = await f.until(s=>s.conversations.find(c=>c.id===chat.id).status==='completed');
  assert.deepEqual(state.conversations.find(c=>c.id===chat.id).messages.map(m=>m.text), ['First','Fixture result 1','Next','Fixture result 3']);
});

test('steering targets the selected thread and an account-wide quota stop interrupts each running turn', async t => {
  const f = await moduleFixture(t, {autoComplete:false});
  const [a,b,c] = f.chats;
  for (const chat of [a,b]) {
    const response = await f.post('send', {id:chat.id, text:'Work on '+chat.title, model:'fixture-model'});
    assert.equal(response.status, 200);
  }
  const snapshot = await f.state();
  const target = snapshot.conversations.find(chat=>chat.id===b.id);
  const steer = {id:b.id, expectedTurnId:target.turnId, text:'Only for '+b.title, requestId:'steer-b'};
  assert.equal((await f.post('steer', steer)).status, 200);
  assert.equal((await f.post('steer', steer)).status, 200);
  await f.update({quotaUsedPercent:99});
  assert.equal((await f.post('send', {id:c.id, text:'Over quota', model:'fixture-model'})).status, 400);
  const done = await f.until(s=>[a,b].every(chat=>s.conversations.find(row=>row.id===chat.id).status==='cancelled'));
  assert.deepEqual(done.conversations.find(chat=>chat.id===b.id).messages.map(m=>m.text), ['Work on '+b.title, steer.text]);
  assert.deepEqual(done.conversations.find(chat=>chat.id===a.id).messages.map(m=>m.text), ['Work on '+a.title]);
  const calls = await f.log();
  assert.deepEqual(calls.filter(call=>call.method==='turn/steer').map(call=>call.params.threadId),[target.threadId]);
  assert.equal(calls.filter(call=>call.method==='turn/start').length,2);
  assert.deepEqual(new Set(calls.filter(call=>call.method==='turn/interrupt').map(call=>call.params.threadId)),
    new Set(snapshot.conversations.filter(chat=>chat.status==='running').map(chat=>chat.threadId)));
});
