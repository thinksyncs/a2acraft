import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {CastlePermits, ConversationWorkspaces, restoreWorkPermission} from '../conversation-workspace.mjs';
import {moduleFixture} from './modules-fixture.mjs';

test('an audience grants one transition for one tool and expires after one minute', t => {
  t.mock.timers.enable({apis:['Date'], now:1});
  const permits = new CastlePermits();
  const first = permits.issue('terminal').permit;
  assert.equal(permits.consume(first, 'files', 'a'), false);
  assert.equal(permits.consume(first, 'terminal'), true);
  assert.equal(permits.consume(first, 'terminal'), false);
  const old = permits.issue('files', 'a').permit;
  const fresh = permits.issue('files', 'a').permit;
  assert.equal(permits.consume(old, 'files', 'a'), false);
  t.mock.timers.tick(60_000);
  assert.equal(permits.consume(fresh, 'files', 'a'), false);
});

test('legacy settings and copied grants do not enable work or shell tools', () => {
  const workspaces = new ConversationWorkspaces({directory:'/tmp/example'});
  for (const workPermitFor of [undefined, 'other']) {
    const chat = {id:'one', workMode:'work', workPermitFor};
    assert.equal(workspaces.snapshot(chat).thread.sandbox, 'read-only');
    restoreWorkPermission(chat);
    assert.equal(chat.workMode, 'chat');
    assert.equal(chat.workPermitFor, undefined);
  }
  const granted = {id:'one', workMode:'work', workPermitFor:'one'};
  assert.equal(workspaces.snapshot(granted).thread.sandbox, 'workspace-write');
  const automatic = workspaces.snapshot(granted, {readOnly:true});
  assert.equal(automatic.thread.sandbox, 'read-only');
  assert.equal(automatic.thread.config['features.shell_tool'], false);
  assert.equal(automatic.thread.config['features.unified_exec'], false);
});

test('desktop checks the target, persists the grant and forgets pending permits on revocation', async t => {
  const f = await moduleFixture(t, {}, {
    CHAT_UI_DESKTOP: '1',
    CHAT_UI_SESSION_TOKEN: randomBytes(32).toString('hex'),
  });
  const [a, b] = f.chats;
  const issue = async () => (await f.post('castle/permit', {tool:'files', id:a.id})).body.permit;
  const work = (id, permit) => f.post('conversation-mode', {id, mode:'work', permit});
  const chat = async () => (await f.state()).conversations.find(row => row.id === a.id);
  for (const request of [{tool:'all'}, {tool:'files'}, {tool:'files', id:'missing'}, {tool:'terminal', id:a.id}]) {
    assert.equal((await f.post('castle/permit', request)).status, 400);
  }
  assert.equal((await work(a.id)).status, 403);
  const permit = await issue();
  assert.ok(permit);
  assert.notEqual((await chat()).workMode, 'work');
  assert.equal((await work(b.id, permit)).status, 403);
  assert.equal((await f.post('terminal/start', {permit})).status, 403);
  assert.equal((await work(a.id, permit)).status, 200);
  assert.equal((await work(a.id, permit)).status, 403);
  const pending = await issue();
  await f.restart();
  assert.equal((await chat()).workMode, 'work');
  assert.equal((await work(a.id, pending)).status, 403);
  const another = await issue();
  assert.equal((await f.post('conversation-mode', {id:a.id, mode:'chat'})).status, 200);
  assert.equal((await work(a.id, another)).status, 403);
  assert.equal((await chat()).workPermitFor, undefined);
  const terminal = (await f.post('castle/permit', {tool:'terminal'})).body.permit;
  assert.equal((await work(a.id, terminal)).status, 403);
  // Invalid dimensions exercise the gate without ever launching a real shell.
  assert.equal((await f.post('terminal/start', {permit:terminal, cols:-1, rows:-1})).status, 400);
  assert.equal((await f.post('terminal/start', {permit:terminal, cols:-1, rows:-1})).status, 403);
});
