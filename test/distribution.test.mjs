import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ownedSourceFiles} from '../scripts/check-module-size.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const owned = new Set(await ownedSourceFiles(root));
const modules = JSON.parse(await readFile(path.join(root, 'src-tauri/backend-files.json'), 'utf8'));
const localImports = source => [...source.matchAll(/\b(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s*)['"](\.[^'"]+)['"]/g)].map(match => match[1]);

test('the Tauri resource allowlist contains each backend and sidecar dependency', async () => {
  assert.ok(modules.includes('server.mjs'));
  assert.equal(new Set(modules).size, modules.length);
  for (const file of [...modules, 'tauri-sidecar.mjs']) {
    const source = file === 'tauri-sidecar.mjs' ? 'src-tauri/sidecar.mjs' : file;
    assert.ok(owned.has(source), 'missing source '+source);
    assert.match(file, /^(?:desktop\/)?[\w-]+\.mjs$/);
    for (const specifier of localImports(await readFile(path.join(root, source), 'utf8'))) {
      const dependency = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
      assert.ok(dependency.startsWith('public/') || modules.includes(dependency), file+' imports unbundled '+dependency);
      assert.ok(owned.has(dependency) || (dependency.startsWith('public/') && owned.has('frontend/'+dependency.slice(7))), 'missing file '+dependency);
    }
  }
});
