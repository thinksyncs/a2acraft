// Exercise live A2ACraft HTTP and exchange storage with isolated synthetic profiles.
import assert from 'node:assert/strict';
import {execFile, spawn} from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';
import {mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {parseArgs, promisify} from 'node:util';
import {agentExchange} from '../agent-exchange.mjs';

const {values: options} = parseArgs({options: {
  seconds: {type: 'string', default: '12'},
  'interval-ms': {type: 'string', default: '1000'},
  'outage-ms': {type: 'string', default: '1000'},
  output: {type: 'string'},
}});
const seconds = Number(options.seconds);
const interval = Number(options['interval-ms']);
const outage = Number(options['outage-ms']);
assert.ok(Number.isSafeInteger(seconds) && seconds >= 6 && seconds <= 86_400, '--seconds must be 6–86400');
assert.ok(Number.isSafeInteger(interval) && interval >= 100 && interval <= Math.min(60_000, seconds * 250),
  '--interval-ms must be at least 100 and at most 60,000 or one quarter of the run');
assert.ok(Number.isSafeInteger(outage) && outage >= 100 && outage <= seconds * 250,
  '--outage-ms must be at least 100 and at most one quarter of the run');

const directory = await mkdtemp(path.join(tmpdir(), 'a2acraft-agent-soak-'));
const data = path.join(directory, 'data');
const listener = path.join(data, 'agent-exchange');
const sender = path.join(directory, 'sender');
const room = path.join(directory, 'paired');
const pausedRoom = path.join(directory, 'paired-paused');
const session = randomBytes(32).toString('hex');
const backendPath = fileURLToPath(new URL('../server.mjs', import.meta.url));
const run = promisify(execFile);
const headers = {'X-Chat-UI': '1', Cookie: 'chat_ui_session=' + session};
let backend;
let origin;
let backendLog = '';

async function startServer() {
  backend = spawn(process.execPath, [backendPath], {
    // The exchange needs neither an account nor a model connection.
    env: {PATH: process.env.PATH, PORT: '0', CHAT_UI_DATA_DIR: data,
      CHAT_UI_DESKTOP: '1', CHAT_UI_SESSION_TOKEN: session},
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  backend.stderr.on('data', chunk => { backendLog = (backendLog + chunk).slice(-8192); });
  origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Backend start timed out')), 10_000);
    backend.once('error', error => { clearTimeout(timer); reject(error); });
    backend.once('exit', (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`Backend exited before ready (${code ?? signal})`));
    });
    backend.on('message', message => {
      if (message.type !== 'ready') return;
      clearTimeout(timer);
      resolve(message.origin);
    });
  });
}

async function stopServer(signal) {
  if (!backend || backend.exitCode !== null || backend.signalCode) return;
  const exited = new Promise(resolve => backend.once('exit', resolve));
  const timer = setTimeout(() => backend.kill('SIGKILL'), 5000);
  try {
    backend.kill(signal);
    await exited;
    if (signal === 'SIGTERM') assert.equal(backend.exitCode, 0, 'backend must shut down cleanly');
  } finally {
    clearTimeout(timer);
  }
}

const report = {
  requestedSeconds: seconds, intervalMs: interval, requestedOutageMs: outage, startedAt: new Date().toISOString(),
  exchanges: 0, answers: 0, declines: 0, replays: 0, httpChecks: 0, restarts: 0, outages: 0,
  unexpectedErrors: 0, backendSamples: [],
};
const latencies = [];
const began = performance.now();
const testedSources = ['agent-exchange.mjs', 'agent-exchange-store.mjs', 'server.mjs'];
async function sourceDigests() {
  return Object.fromEntries(await Promise.all(testedSources.map(async name => {
    const bytes = await readFile(new URL('../' + name, import.meta.url));
    return [name, createHash('sha256').update(bytes).digest('hex')];
  })));
}

async function overview() {
  const t = performance.now();
  const response = await fetch(origin + '/api/agent-exchange', {headers, signal: AbortSignal.timeout(10_000)});
  assert.equal(response.status, 200);
  const body = await response.json();
  latencies.push(performance.now() - t);
  report.httpChecks++;
  return body;
}

async function sampleServer() {
  const {stdout} = await run('ps', ['-o', 'rss=', '-p', String(backend.pid)], {timeout: 3000});
  const rssKiB = Number(stdout.trim());
  assert.ok(rssKiB > 0);
  const openFiles = process.platform === 'linux' ? (await readdir(`/proc/${backend.pid}/fd`)).length : null;
  report.backendSamples.push({elapsedSeconds: Math.round((performance.now() - began) / 1000),
    generation: report.restarts, rssKiB, openFiles});
}

function expectHistory(snapshot, expected, cached = false) {
  assert.equal(snapshot.initialized, true);
  assert.equal(snapshot.requests.length, expected.size);
  const seen = new Set();
  for (const row of snapshot.requests) {
    assert.ok(!seen.has(row.id), `duplicate ${row.id}`);
    seen.add(row.id);
    const saved = expected.get(row.id);
    const expired = saved?.state === 'pending' && row.state === 'expired' && Date.now() >= saved.expiresAt;
    const current = expired ? {...saved, state: 'expired'} : saved;
    assert.deepEqual(row, cached ? {...current, cached: true} : current);
  }
}

try {
  report.sourceSha256 = await sourceDigests();
  await mkdir(room, {mode: 0o700});
  const {card: a} = await agentExchange(sender, 'init', {name: '試験の送り手'});
  const {card: b} = await agentExchange(listener, 'init', {name: '試験の受け手'});
  await agentExchange(sender, 'pair', {card: b, folder: room});
  await agentExchange(listener, 'pair', {card: a, folder: room});
  await startServer();
  const unauthorized = await fetch(origin + '/api/agent-exchange', {signal: AbortSignal.timeout(10_000)});
  assert.equal(unauthorized.status, 403, 'desktop exchange must require an authenticated session');
  await unauthorized.text();
  await sampleServer();
  const expected = new Map();
  const expiresDuringRun = seconds >= 75;
  let outstanding;
  const expiringId = 'expire-unanswered';
  await agentExchange(sender, 'ask', {peer: b.id, id: expiringId, text: '期限付きの問い', ttlSeconds: 60});
  if (!expiresDuringRun) {
    await agentExchange(listener, 'decline', {peer: a.id, id: expiringId, text: '短時間試験です。'});
  }
  async function exchangeOne() {
    const step = report.exchanges + 1;
    const id = 'soak-' + step;
    const question = {peer: b.id, id, text: `問い合わせ ${step}`};
    const {request: asked} = await agentExchange(sender, 'ask', question);
    assert.equal(asked.receivedAt, null);
    const observed = (await overview()).requests.find(row => row.id === id);
    assert.ok(observed && observed.state === 'pending' && observed.receivedAt === null);
    const {request: stillUnread} = await agentExchange(sender, 'status', {peer: b.id, id, direction: 'outgoing'});
    assert.equal(stillUnread.receivedAt, null, 'observing the village must leave the delivery unread');
    const inbox = await agentExchange(listener, 'inbox');
    const received = inbox.requests.find(row => row.id === id);
    assert.ok(received?.receivedAt, 'the agent reads and acknowledges the question');
    const action = step % 4 === 0 ? 'decline' : 'answer';
    const reply = `返答 ${step}`;
    const {request: terminal} = await agentExchange(listener, action, {peer: a.id, id, text: reply});
    expected.set(id, terminal);
    assert.equal(terminal.state, action === 'answer' ? 'answered' : 'declined');
    assert.equal(terminal.response, reply);
    const {request: replay} = await agentExchange(sender, 'ask', question);
    assert.equal(replay.createdAt, asked.createdAt);
    assert.equal(replay.receivedAt, received.receivedAt);
    assert.equal(replay.state, terminal.state);
    assert.equal(replay.response, reply);
    report.exchanges++;
    report.replays++;
    report[action === 'answer' ? 'answers' : 'declines']++;

    const snapshot = await overview();
    outstanding = snapshot.requests.find(row => row.id === expiringId);
    assert.ok(outstanding);
    expected.set(outstanding.id, outstanding);
    // Detect loss of any prior acknowledged question and any duplicate, including after restarts.
    expectHistory(snapshot, expected);
  }

  const continuousStart = performance.now();
  const deadline = continuousStart + seconds * 1000;
  let previousSample = continuousStart;
  while (performance.now() < deadline) {
    await exchangeOne();
    if (!report.outages && deadline - performance.now() < seconds * 750) {
      const outageStart = performance.now();
      await rename(room, pausedRoom);
      try {
        const offline = await overview();
        assert.deepEqual(offline.unavailablePeers, [a.id]);
        expectHistory(offline, expected, true);
        await assert.rejects(agentExchange(sender, 'ask', {peer: b.id, id: 'while-offline', text: '再接続確認'}),
          {code: 'UNAVAILABLE'});
        await delay(outage);
        expectHistory(await overview(), expected, true);
        report.outages++;
      } finally {
        await rename(pausedRoom, room);
      }
      report.outageMs = Math.round(performance.now() - outageStart);
      expectHistory(await overview(), expected);
    }
    if (performance.now() - previousSample >= 15_000) {
      await sampleServer();
      previousSample = performance.now();
      if (seconds >= 60) {
        const minutes = Math.floor((previousSample - continuousStart) / 60_000);
        if (minutes > (report.lastProgressMinute ?? 0)) {
          report.lastProgressMinute = minutes;
          console.error(`Soak minute ${minutes}: ${report.exchanges} exchanges, ${report.httpChecks} HTTP checks`);
        }
      }
    }
    await delay(Math.min(interval, Math.max(0, deadline - performance.now())));
  }
  report.continuousSeconds = Number(((performance.now() - continuousStart) / 1000).toFixed(2));
  await sampleServer();
  assert.ok(report.exchanges >= 3 && report.outages === 1, 'run at least three cycles');
  if (expiresDuringRun) {
    assert.equal(outstanding.state, 'expired');
    await assert.rejects(agentExchange(listener, 'answer', {peer: a.id, id: expiringId, text: 'too late'}),
      {code: 'EXPIRED'});
    report.expirationChecked = true;
  }
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    assert.deepEqual(await sourceDigests(), report.sourceSha256, 'tested source files changed during the soak');
    await stopServer(signal);
    await startServer();
    report.restarts++;
    expectHistory(await overview(), expected);
    await exchangeOne();
    await sampleServer();
  }
  assert.deepEqual(await sourceDigests(), report.sourceSha256, 'tested source files changed during the soak');
  assert.equal(backendLog, '', 'backend reported an unexpected error');
} catch (error) {
  report.unexpectedErrors++;
  report.error = error.stack;
  process.exitCode = 1;
} finally {
  try {
    await stopServer('SIGTERM');
  } catch (error) {
    report.unexpectedErrors++;
    report.shutdownError = error.message;
    process.exitCode = 1;
  }
  await rm(directory, {recursive: true, force: true});
  const sorted = latencies.sort((a, b) => a - b);
  report.httpLatencyMs = sorted.length ? {
    p50: Math.round(sorted[Math.ceil(sorted.length * 0.50) - 1]),
    p95: Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1]),
    max: Math.round(sorted.at(-1)),
  } : null;
  report.observedSeconds = Number(((performance.now() - began) / 1000).toFixed(2));
  report.finishedAt = new Date().toISOString();
  const json = JSON.stringify(report, null, 2) + '\n';
  if (options.output) await writeFile(options.output, json);
  process.stdout.write(json);
}
