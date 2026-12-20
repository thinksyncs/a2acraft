import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {request as httpRequest} from 'node:http';
import {copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';

const root = fileURLToPath(new URL('../', import.meta.url));

// Reproduce the packaged location of sidecar.mjs. Only the Node companion is
// required for this test; its sibling modules are the checked-in product code.
async function stage(directory) {
  const bundle = path.join(directory, 'backend');
  await mkdir(bundle);
  await copyFile(path.join(root, 'src-tauri/sidecar.mjs'), path.join(bundle, 'sidecar.mjs'));
  for (const file of ['backend-bootstrap.mjs', 'responses-chat.mjs', 'desktop-launch.mjs', 'codex-workspace-policy.mjs', 'electron', 'public', 'public-assets.mjs']) {
    await symlink(path.join(root, file), path.join(bundle, file));
  }
  return path.join(bundle, 'sidecar.mjs');
}

function start(script, directory, args = [], launch = {}) {
  const token = randomBytes(32).toString('hex');
  const child = spawn(process.execPath, [script, ...args], {
    stdio:['pipe', 'pipe', 'pipe'],
    cwd:directory,
    env:{
      ...launch, PATH:path.dirname(process.execPath) + path.delimiter + '/usr/bin' + path.delimiter + '/bin',
      OPENSSL_CONF:'/dev/null', PORT:'0', CHAT_UI_DESKTOP:'1', CHAT_UI_READY_STDOUT:'1',
      CHAT_UI_SESSION_TOKEN:token, CHAT_UI_DATA_DIR:path.join(directory, 'data'),
      CODEX_BIN:path.join(root, 'test/fake-codex.mjs'),
      A2ACRAFT_FIXTURE_CONTROL:path.join(directory, 'fixture.json')
    }
  });
  const exited = new Promise(resolve => child.once('close', resolve));
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  let request = 0;
  child.stderr.resume();
  async function readFrame(match) {
    while (true) {
      const line = await lines.next();
      assert(!line.done, 'Desktop companion exited before its response');
      if (!line.value.startsWith('{')) continue;
      const frame = JSON.parse(line.value);
      if (match(frame)) return frame;
    }
  }
  return {
    token, exited, child,
    ready:() => readFrame(frame => frame.type === 'ready'),
    async control(action, value = null) {
      const id = ++request;
      child.stdin.write(JSON.stringify({id, action, value}) + '\n');
      return readFrame(frame => frame.type === 'desktop-response' && frame.id === id);
    },
    async close() {
      child.stdin.end();
      return exited;
    }
  };
}

function api(origin, token) {
  const headers = {Origin:origin, Cookie:'chat_ui_session=' + token, 'X-Chat-UI':'1', 'Content-Type':'application/json'};
  return (route, body) => fetch(origin + '/api/' + route, body === undefined ? {headers} :
    {method:'POST', headers, body:JSON.stringify(body)});
}

test('Tauri companion runs a protected chat turn, flushes on stdin EOF, and restores map and draft', {timeout:20000}, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'a2acraft-tauri-'));
  const processes = [];
  t.after(async () => {
    for (const session of processes) {
      if (session.child.exitCode === null && session.child.signalCode === null) session.child.kill('SIGTERM');
      await session.exited;
    }
    await rm(directory, {recursive:true, force:true});
  });
  const script = await stage(directory);
  await writeFile(path.join(directory, 'fixture.json'), JSON.stringify({autoComplete:true}));
  const first = start(script, directory);
  processes.push(first);
  const {port, origin} = await first.ready();
  assert.equal(origin, 'http://127.0.0.1:' + port);
  assert.equal((await fetch(origin + '/api/state')).status, 403);
  const initialPage = origin + '/?desktop=1';
  assert.equal((await fetch(initialPage)).status, 403);
  // The protected UI loads after the host finishes installing its session cookie.
  const page = await fetch(initialPage, {headers:{Cookie:'chat_ui_session=' + first.token}});
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /id="start-connect"/);
  assert.match(html, /id="open-offline"/);
  const call = api(origin, first.token);
  assert.equal((await (await call('state')).json()).connected, false);
  const connected = await (await call('connect', {allowCloud:true})).json();
  assert.equal(connected.account?.type, 'chatgpt');
  assert.equal(connected.policy.ok, true);
  assert.equal(connected.models[0].model, 'fixture-model');
  const {id} = await (await call('conversations', {title:'Tauri conversation'})).json();
  assert(id);
  const question = 'Confirm desktop delivery';
  assert.equal((await call('send', {id, text:question, model:'fixture-model'})).status, 200);
  let chat;
  for (let attempt = 0; attempt < 100; attempt++) {
    chat = (await (await call('state')).json()).conversations.find(item => item.id === id);
    if (chat.status === 'completed') break;
    await delay(25);
  }
  assert.equal(chat.status, 'completed');
  assert.deepEqual(chat.messages.map(({role, text}) => [role,text]), [['user',question], ['assistant','Fixture result 1']]);
  const draft = '未送信\nRPG';
  const leader = {owner:'fixture', actorId:'leader', squadId:'home', conversationId:id};
  const scout = {...leader, actorId:'scout'};
  const pending = {requestId:'leader-request',fingerprint:JSON.stringify({text:draft})};
  const state = {
    drafts:{[id]:draft},
    villageDrafts:[{...leader,text:null},{...scout,text:'別の村人の下書き'}],
    sendRequests:{[id]:pending},
    villageSends:[{...leader,request:null},{...scout,request:{requestId:'scout-request',fingerprint:'{}'}}],
    selected:id, layout:4, motion:'system'
  };
  const items = {'chat-ui-village-view':JSON.stringify({zoom:2})};
  assert.deepEqual((await first.control('uiSave', state)).result, {ok:true});
  assert.deepEqual((await first.control('mapSave', {demo:false, items})).result, {ok:true});
  assert.ok((await first.control('mapRead', {demo:true})).error);
  assert.equal(await first.close(), 0);

  const second = start(script, directory);
  processes.push(second);
  const reopened = await second.ready();
  assert.equal((await api(reopened.origin, first.token)('state')).status, 403);
  const recovered = await (await api(reopened.origin, second.token)('state')).json();
  assert.equal(recovered.connected, false);
  assert.deepEqual(recovered.conversations.find(item => item.id === id).messages, chat.messages);
  assert.deepEqual((await second.control('uiRead')).result, state);
  assert.deepEqual((await second.control('mapRead', {demo:false})).result, {version:1, items});
  assert.equal(await second.close(), 0);
});

test('native proof establishes one HttpOnly desktop session for the selected launch mode', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'a2acraft-desktop-start-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const script = await stage(directory);
  const modes = [
    ['normal', [], '/?desktop=1'],
    ['demo', ['--demo'], '/?desktop=1&demo=1&village=sample&projects=sample&subagents=sample'],
    ['record', ['--demo'], '/?desktop=1&demo=1&village=sample&subagents=sample&walk=resident'],
  ];
  for (const [mode, args, destination] of modes) {
    await t.test(mode, async t => {
      const proof = randomBytes(32).toString('hex');
      const session = start(script, directory, args, {CHAT_UI_LAUNCH_MODE:mode, CHAT_UI_LAUNCH_PROOF:proof});
      t.after(async () => {
        if (session.child.exitCode === null && session.child.signalCode === null) session.child.kill('SIGTERM');
        await session.exited;
      });
      const {origin} = await session.ready();
      const url = origin + '/desktop-session-start';
      const headers = {'X-A2ACraft-Launch-Proof':proof};
      for (const options of [
        {}, {method:'HEAD',headers}, {method:'POST',headers},
        {headers:{'X-A2ACraft-Launch-Proof':session.token}},
        {headers:{...headers,Origin:'null'}}, {headers:{...headers,Origin:'https://unrelated.example'}},
      ]) {
        const denied = await fetch(url, options);
        assert.equal(denied.status, 403);
        assert.equal(denied.headers.get('set-cookie'), null);
      }
      // A raw local request preserves the Host header as written.
      const hostStatus = await new Promise((resolve, reject) => {
        const req = httpRequest(url, {method:'GET',headers:{...headers,Host:'localhost:'+new URL(origin).port}}, response => {
          response.resume(); resolve(response.statusCode);
        });
        req.once('error',reject); req.end();
      });
      assert.equal(hostStatus, 403);
      for (const suffix of ['?x', '/']) assert.equal((await fetch(url+suffix, {headers})).status, 403);
      for (const route of ['/', '/app.js', '/api/state', '/api/media/aaaa']) {
        assert.equal((await fetch(origin+route,{headers})).status, 403, route);
      }

      // Native top-level GET normally omits Origin. An explicit matching Origin is also valid.
      const launchHeaders = mode === 'demo' ? {...headers,Origin:origin} : headers;
      const launch = () => fetch(url, {headers:launchHeaders,redirect:'manual'});
      const responses = await Promise.all([launch(), launch()]);
      assert.deepEqual(responses.map(r=>r.status).sort(), [200,403]);
      const response = responses.find(r => r.ok);
      assert.equal(responses.find(r => !r.ok).headers.get('set-cookie'), null);
      assert.equal(response.headers.get('location'), null);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.match(response.headers.get('content-type'), /^text\/html/);
      const policy = response.headers.get('content-security-policy').split(';').map(directive => directive.trim());
      assert.ok(policy.includes("default-src 'none'"));
      assert.ok(policy.includes("frame-ancestors 'none'"));
      const html = await response.text();
      assert.equal(html, '<!doctype html><meta http-equiv="refresh" content="0;url='+destination.replaceAll('&','&amp;')+'"><title>A2ACraft</title>');
      const cookie = response.headers.get('set-cookie');
      assert.equal(cookie,'chat_ui_session='+session.token+'; HttpOnly; SameSite=Strict; Path=/');
      assert.equal((await fetch(origin+destination,{headers:{Cookie:cookie.split(';')[0]}})).status, 200);
      assert.equal((await fetch(origin+destination)).status, 403);
    });
  }
});

test('launch proof is removed before child startup and unusable configurations stay disabled', () => {
  const key = randomBytes(32).toString('hex'), token = randomBytes(32).toString('hex');
  const helper = new URL('../desktop-launch.mjs',import.meta.url).href;
  const source = `import {handleDesktopLaunch} from ${JSON.stringify(helper)};
    import {execFileSync} from 'node:child_process';
    if (process.env.CHAT_UI_LAUNCH_PROOF !== undefined) process.exit(1);
    execFileSync(process.execPath,['-e','if(process.env.CHAT_UI_LAUNCH_PROOF !== undefined)process.exit(1)']);
    console.log(typeof handleDesktopLaunch === 'function');`;
  for (const [mode, proof, desktop, enabled] of [
    ['normal',key,'1',true], ['demo','','1',false], ['unrecognized',key,'1',false],
    ['record',token,'1',false], ['normal','not-hex','1',false], ['normal',key,'0',false],
  ]) {
    const output = execFileSync(process.execPath,['--input-type=module','--eval',source],{
      env:{CHAT_UI_LAUNCH_MODE:mode, CHAT_UI_SESSION_TOKEN:token, CHAT_UI_LAUNCH_PROOF:proof, CHAT_UI_DESKTOP:desktop},
      encoding:'utf8',
    });
    assert.equal(output.trim(),String(enabled));
  }
});

test('Closing a Tauri window during startup leaves no running backend', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'a2acraft-tauri-eof-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const script = await stage(directory);
  for (const [name, args] of [['live', []], ['demo', ['--demo']]]) {
    await t.test(name, async () => {
      const session = start(script, directory, args);
      try {
        const code = await Promise.race([session.close(), delay(10000, 'timed out', {ref:false})]);
        assert.equal(code, 0, 'The application owner closed its pipe before startup completed');
      } finally {
        if (session.child.exitCode === null && session.child.signalCode === null) session.child.kill('SIGTERM');
        await session.exited;
      }
    });
  }
});

test('offline state worker preserves drafts and map after a demo sidecar crash without a server', {timeout:15000}, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'a2acraft-tauri-recovery-'));
  const sessions = [];
  t.after(async () => {
    for (const session of sessions) {
      if (session.child.exitCode === null && session.child.signalCode === null) session.child.kill('SIGTERM');
      await session.exited;
    }
    await rm(directory, {recursive:true, force:true});
  });
  const script = await stage(directory);
  const launch = (...args) => {
    const session = start(script, directory, args);
    sessions.push(session);
    return session;
  };
  const original = launch('--demo');
  await original.ready();
  original.child.kill('SIGKILL');
  await original.exited;

  const local = launch('--state-only', '--demo');
  assert.deepEqual(await local.ready(), {type:'ready'});
  const ui = {drafts:{quest:'旅の下書き'}, sendRequests:{}, selected:'quest', layout:1, motion:'system'};
  const items = {'chat-ui-demo-village-view':JSON.stringify({zoom:2})};
  assert.deepEqual((await local.control('uiSave', ui)).result, {ok:true});
  assert.deepEqual((await local.control('mapSave', {demo:true, items})).result, {ok:true});
  assert.ok((await local.control('prepareWorkspace', directory)).error);
  assert.equal(await local.close(), 0);

  const reopened = launch('--demo');
  await reopened.ready();
  assert.deepEqual((await reopened.control('uiRead')).result, ui);
  assert.deepEqual((await reopened.control('mapRead', {demo:true})).result, {version:1, items});
  assert.equal(await reopened.close(), 0);
});

test('Tauri renderer reports only the current flush and resumes only after a native cancellation', async () => {
  const window = new EventTarget();
  const origin = 'http://127.0.0.1:23456';
  const acknowledgements = [];
  window.top = window;
  window.__TAURI__ = {core:{invoke:async (_, {action, value}) => {
    if (action === 'flushComplete') acknowledgements.push([value.id, value.ok]);
  }}};
  const bridge = await readFile(path.join(root, 'src-tauri/bridge.js'), 'utf8');
  runInNewContext(bridge, {window, location:new URL(origin),
    __CHAT_UI_PLATFORM__:'darwin', __CHAT_UI_VERSION__:'test', __CHAT_UI_PRACTICE__:false});
  const saves = [];
  let resumes = 0;
  const unsubscribe = window.desktop.onBeforeClose(shouldSave => {
    if (!shouldSave) { resumes++; return; }
    return new Promise((resolve, reject) => saves.push({resolve, reject}));
  });
  const flush = id => window.dispatchEvent(new CustomEvent('a2acraft-native-close', {detail:id}));
  flush(1);
  flush(2);
  saves[0].reject(Error('late disk result'));
  saves[1].reject(Error('disk full'));
  await delay(0);
  assert.deepEqual(acknowledgements, [[2, false]]);
  assert.equal(resumes, 0);
  window.dispatchEvent(new Event('a2acraft-close-cancelled'));
  assert.equal(resumes, 1);
  flush(3);
  saves[2].resolve();
  await delay(0);
  assert.deepEqual(acknowledgements, [[2, false], [3, true]]);
  flush(4);
  unsubscribe();
  saves[3].resolve();
  await delay(0);
  assert.deepEqual(acknowledgements, [[2, false], [3, true]]);
});
