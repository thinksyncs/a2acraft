import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,copyFile,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const entry = new URL('../backend-bootstrap.mjs', import.meta.url);
const progress = {type:'startup-progress', stage:'module-load'};

async function fixture(t, server) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'a2acraft-bootstrap-'));
  t.after(() => rm(root, {recursive:true,force:true}));
  await copyFile(entry, path.join(root, 'backend-bootstrap.mjs'));
  if (server) await writeFile(path.join(root, 'server.mjs'), server);
  const child = spawnSync(process.execPath, ['backend-bootstrap.mjs'], {
    cwd:root, env:{CHAT_UI_READY_STDOUT:'1'}, encoding:'utf8', timeout:3000
  });
  if (child.error) throw child.error;
  return {status:child.status, messages:child.stdout.trim().split('\n').map(line => JSON.parse(line))};
}

test('Tauri receives module loading progress before backend readiness', async t => {
  const ready = {type:'ready',port:4317,origin:'http://127.0.0.1:4317'};
  const result = await fixture(t, 'console.log('+JSON.stringify(JSON.stringify(ready))+');');
  assert.equal(result.status, 0);
  assert.deepEqual(result.messages, [progress, ready]);
});

test('missing packaged dependencies report a stable code without a local path', async t => {
  const result = await fixture(t);
  assert.equal(result.status, 1);
  assert.deepEqual(result.messages, [progress, {type:'startup-error', code:'ERR_MODULE_NOT_FOUND'}]);
});

test('module failures reveal neither arbitrary codes nor private exception details', async t => {
  const result = await fixture(t, "throw Object.assign(Error('private contents'),{code:'PRIVATE_ACCOUNT'});");
  assert.equal(result.status, 1);
  assert.deepEqual(result.messages, [progress, {type:'startup-error',code:'BACKEND_IMPORT_FAILED'}]);
});
