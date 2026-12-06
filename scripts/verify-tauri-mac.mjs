import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, constants, lstat, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') throw Error('Run this check on the Mac used to build the app');
const root = fileURLToPath(new URL('../', import.meta.url));
const bundle = path.join(root, 'src-tauri/target/release/bundle/macos/A2ACraft.app');
const backend = path.join(bundle, 'Contents/Resources/backend');
const node = path.join(backend, 'runtime/chat-ui-node');
const digest = async file => {
  if (!(await lstat(file)).isFile()) throw Error('Expected a regular file: ' + file);
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
};

execFileSync('/usr/bin/codesign', ['--verify', '--strict', '--deep', bundle], { stdio: 'inherit' });
if (await digest(node) !== await digest(process.execPath)) {
  throw Error('Bundling changed the Node executable or its signing entitlements');
}
await access(node, constants.X_OK);
const runtimeCheck = `
  const assert = require('node:assert/strict');
  assert.equal(typeof require('node-pty').spawn, 'function');
  assert.equal(typeof require('@xberg-io/xberg').extract, 'function');
`;
execFileSync(node, ['-e', runtimeCheck], {
  cwd: backend,
  env: { PATH: '/usr/bin:/bin' },
  stdio: 'inherit'
});
// Exercise both AI entry points using only files and Node shipped inside the app.
const profile = await mkdtemp(path.join(tmpdir(), 'a2acraft-bundle-check-'));
try {
  const invoke = (script, args, input = '') => execFileSync(node, [script, '--profile', profile, ...args], {
    cwd: backend, env: { PATH: '/usr/bin:/bin' }, input, encoding: 'utf8', timeout: 15000,
  });
  const overview = JSON.parse(invoke('agent-exchange-cli.mjs', ['overview']));
  assert.equal(overview.ok, true);
  assert.equal(overview.result.initialized, false);
  const rpc = [
    {id: 1, method: 'initialize', params: {protocolVersion: '2025-11-25', clientInfo: {name: 'bundle-check', version: '1'}, capabilities: {}}},
    {method: 'notifications/initialized'},
    {id: 2, method: 'tools/list'},
  ].map(request => JSON.stringify({jsonrpc: '2.0', ...request})).join('\n') + '\n';
  const [init, tools] = invoke('agent-exchange-mcp.mjs', [], rpc).trim().split('\n').map(line => JSON.parse(line));
  assert.equal(init.result.protocolVersion, '2025-11-25');
  assert.ok(tools.result.tools.some(tool => tool.name === 'village_inbox'));
} finally {
  await rm(profile, {recursive: true, force: true});
}
// Run the shipped engine and weights with the packaged Node. Only synthetic
// dialogue reaches this child; discovery of other local providers is unnecessary.
execFileSync(node, ['--input-type=module','-e', `
  import assert from 'node:assert/strict';
  import {completeBundledChat} from './local-bundled.mjs';
  const reply = await completeBundledChat({messages:[{role:'user',content:'Reply with only the word CAT.'}]});
  assert.ok(reply.trim().length > 0);
`], {cwd:backend,env:{PATH:'/usr/bin:/bin'},stdio:'inherit',timeout:190000});
console.log('Verified the app seal, packaged native addons, agent exchange CLI and MCP, and offline model generation.');
