import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile, readdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { exchangeCommandSchemas } from '../agent-exchange-cli.mjs';

const cli = fileURLToPath(new URL('../agent-exchange-cli.mjs', import.meta.url));
function call(args, { input = '', env = {}, ok = true, entry = cli } = {}) {
  const run = spawnSync(process.execPath, [entry, ...args], {
    input, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 8_000
  });
  assert.ifError(run.error);
  assert.equal(run.stderr, '');
  const lines = run.stdout.trimEnd().split('\n');
  assert.equal(lines.length, 1);
  const value = JSON.parse(lines[0]);
  assert.equal(value.version, 1);
  assert.equal(run.status, ok ? 0 : 1, run.stdout);
  assert.equal(value.ok, ok, run.stdout);
  if (!ok) assert.equal(typeof value.error.next, 'string');
  return value;
}
async function directory(t) {
  const lab = await mkdtemp(path.join(tmpdir(), 'a2acraft-cli-'));
  t.after(() => rm(lab, { recursive: true, force: true }));
  return lab;
}
test('describe and help expose the machine contract without touching a profile', async t => {
  const lab = await directory(t);
  const config = { env: { CHAT_UI_DATA_DIR: lab } };
  for (const args of [['help'], ['--help'], ['describe'], []]) {
    const help = call(args, config);
    assert.equal(help.command, 'describe');
    assert.deepEqual(help.result.commands, exchangeCommandSchemas);
    assert.deepEqual(help.result.commands.pair.inputSchema.required, ['card', 'folder']);
  }
  assert.deepEqual(await readdir(lab), []);
  for (const [args, input] of [[[], '{'], [[], '{"command":"unknown"}'], [['init'], '{"name":null,"extra":true}'], [['init'], 'x'.repeat(65537)]]) {
    const failure = call(args, { ...config, input, ok: false });
    assert.equal(failure.error.code, 'INVALID_ARGUMENT');
  }
  assert.deepEqual(await readdir(lab), []);
});
test('the CLI starts from the desktop backend resource allowlist alone', async t => {
  const lab = await directory(t);
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const assets = manifest.build.extraResources.find(spec => spec.from === '.' && spec.to === 'backend');
  const backend = path.join(lab, 'A2ACraft.app', 'Contents', 'Resources', 'backend');
  await mkdir(backend, {recursive:true});
  for (const file of assets.filter.filter(name => /^agent-exchange[\w-]*\.mjs$/.test(name))) {
    await copyFile(new URL('../' + file, import.meta.url), path.join(backend, file));
  }
  const args = ['--profile', path.join(lab, 'private'), 'init', '--name', 'Desktop agent'];
  // macOS commonly exposes one directory through both /var and /private/var.
  const alias = path.join(lab, 'backend-alias');
  await symlink(backend, alias, 'junction');
  const response = call(args, {entry:path.join(alias, 'agent-exchange-cli.mjs')});
  assert.equal(response.result.card.name, 'Desktop agent');
  const mcp = spawnSync(process.execPath, [path.join(alias, 'agent-exchange-mcp.mjs'), '--help'], {encoding:'utf8'});
  assert.equal(mcp.status, 0, mcp.stderr);
  assert.match(mcp.stdout, /MCP stdio tools/);
});
test('two separate CLI identities pair, receive, answer and decline through flags and JSON', async t => {
  const lab = await directory(t);
  const data = path.join(lab, 'desktop-data'), folder = path.join(lab, 'shared');
  await mkdir(folder, {mode: 0o700});
  const alice = (args, config = {}) => call(args, { ...config, env: { CHAT_UI_DATA_DIR: data } });
  const bob = (args, config = {}) => call(['--profile', path.join(lab, 'bob'), ...args], config);
  const a = alice(['init', '--name', 'あおい']).result.card;
  const b = bob(['init'], { input: JSON.stringify({name:'Bob'}) }).result.card;
  assert.deepEqual(await readdir(data), ['agent-exchange']);
  assert.notEqual(a.id, b.id);
  assert.deepEqual(Object.keys(a).sort(), ['id','name','publicKey','version']);
  const ac = path.join(lab, 'alice-card.json');
  const missing = bob(['pair', '--card-file', ac, '--folder', folder], {ok:false});
  assert.equal(missing.error.code, 'CARD_NOT_FOUND');
  assert.match(missing.error.next, /public card.*retry the same pair command/i);
  assert.deepEqual(bob(['peers']).result.peers, []);
  await writeFile(ac, JSON.stringify(alice(['card'])));
  assert.equal(bob(['pair', '--card-file', ac, '--folder', folder]).result.peer.id, a.id);
  assert.equal(alice([], {input: JSON.stringify({command:'pair',args:{card:b,folder}})}).result.peer.id, b.id);
  assert.deepEqual(alice(['peers']).result.peers, [{id:b.id,name:'Bob'}]);

  const id = 'build-check';
  const args = { peer:b.id, id, text:'Which platform passed?\n日本語でもOKです。', ttlSeconds:60 };
  const ask = () => alice([], { input: JSON.stringify({command:'ask',args}) }).result.request;
  const request = ask();
  assert.equal(request.state,'pending');
  assert.equal(ask().createdAt, request.createdAt);
  assert.equal(bob(['overview']).result.requests[0].receivedAt, null);
  const incoming = bob(['inbox']).result.requests[0];
  assert.equal(typeof incoming.receivedAt, 'number');
  assert.equal(incoming.question, args.text);
  const respond = ['respond','--peer',incoming.peer,'--id',incoming.id];
  for (const decision of [{decision:'answer',text:'wrong target',id:'other'},
       {decision:'pair',text:'unrelated action'}]) {
    assert.equal(bob(respond,{input:JSON.stringify(decision),ok:false}).error.code,'INVALID_ARGUMENT');
  }
  assert.equal(bob(['status','--peer',a.id,'--id',id]).result.request.state,'pending');
  bob(respond, {input:JSON.stringify({decision:'answer',text:'macOS passed.'})});
  const answer = alice(['status','--peer',b.id,'--id',id,'--direction','outgoing']).result.request;
  assert.equal(answer.state,'answered');
  assert.equal(answer.response,'macOS passed.');
  assert.equal(answer.receivedAt, incoming.receivedAt);
  bob(['ask','--peer',a.id,'--id','other','--text','Can you review?','--ttl-seconds','60']);
  alice(['inbox']);
  alice(['respond','--peer',b.id,'--id','other'],{input:JSON.stringify({decision:'decline',text:'I am unavailable.'})});
  assert.equal(bob(['status','--peer',a.id,'--id','other']).result.request.state,'declined');
  assert.equal(bob(['ask','--peer',a.id,'--id','invalid','--text','Test','--ttl-seconds','0'],{ ok:false }).error.code,'INVALID_ARGUMENT');
});
