// Seal the Tauri app after its macOS bundle and native dependencies have been built.
import {execFileSync, spawnSync} from 'node:child_process';
import {lstat, open, readdir, realpath} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const codesign = '/usr/bin/codesign';
const plistBuddy = '/usr/libexec/PlistBuddy';
const appId = 'com.thinksyncs.chatui.tauri';
const entitlements = fileURLToPath(new URL('./macos-node-jit.plist', import.meta.url));
const machMagic = new Set([
  'feedface', 'cefaedfe', 'feedfacf', 'cffaedfe',
  'cafebabe', 'bebafeca', 'cafebabf', 'bfbafeca',
]);

async function isNativeCode(file) {
  const handle = await open(file, 'r');
  const header = Buffer.alloc(4);
  try {
    if ((await handle.read(header, 0, 4, 0)).bytesRead !== 4) return false;
  } finally { await handle.close(); }
  if (!machMagic.has(header.toString('hex'))) return false;
  // Fat archives and Java class files can share a universal binary's magic.
  const type = execFileSync('/usr/bin/file', ['-b', file], {encoding:'utf8'});
  return /Mach-O/.test(type) && /\b(executable|shared library|bundle)\b/.test(type);
}

export async function signingOrder(bundle, mainBinary) {
  const order = [];
  async function visit(directory) {
    for (const entry of await readdir(directory, {withFileTypes:true})) {
      const item = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        const target = await realpath(item);
        if (!target.startsWith(bundle + path.sep)) throw Error('External link in app: '+item);
      } else if (entry.isDirectory()) {
        await visit(item);
        if (/\.(?:app|appex|xpc|framework)$/i.test(entry.name)) order.push(item);
      } else if (entry.isFile() && item !== mainBinary && await isNativeCode(item)) {
        order.push(item);
      }
    }
  }
  await visit(bundle);
  return [...order, bundle];
}

export function checkSignatureDetails(info, team, item) {
  if (!/^CodeDirectory .*flags=0x[\da-f]+\([^)]*\bruntime\b/im.test(info)) {
    throw Error('Missing hardened runtime: '+item);
  }
  if (team && (!info.split(/\r?\n/).includes('TeamIdentifier='+team) ||
      !/^Authority=Developer ID Application:/m.test(info) || !/^Timestamp=.+$/m.test(info))) {
    throw Error('Expected timestamped Developer ID Application signature from configured team: '+item);
  }
}

function verifySignature(item, team) {
  execFileSync(codesign, ['--verify', '--strict', '--all-architectures', item]);
  // codesign writes the signature display (including the secure timestamp) to stderr.
  const signature = spawnSync(codesign, ['--display', '--verbose=4', item], {encoding:'utf8'});
  if (signature.status !== 0) throw Error('Cannot read signature: '+item+' '+signature.stderr);
  checkSignatureDetails(signature.stderr, team, item);
}

function smoke(runtime, backend, addons) {
  const appCheck = `
    const assert = require('node:assert/strict');
    const sum = n => { let v = 0; for (let i = 0; i < n; i++) v += i; return v; };
    for (let i = 0; i < 2000; i++) assert.equal(sum(1000), 499500);
  `;
  const addonCheck = `
    assert.equal(typeof require('node-pty').spawn, 'function');
    assert.equal(typeof require('@xberg-io/xberg').extract, 'function');
  `;
  execFileSync(runtime, ['-e', appCheck + (addons ? addonCheck : '')], {
    cwd:backend, env:{PATH:'/usr/bin:/bin'}, stdio:'inherit',
  });
}

async function main(args) {
  const rehearse = args[0] === '--rehearse';
  const paths = rehearse ? args.slice(1) : args;
  if (paths.length !== 1 || !paths[0].endsWith('.app')) {
    throw Error('Usage: node scripts/sign-macos-release.mjs [--rehearse] A2ACraft.app');
  }
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('Build and sign on an Apple Silicon Mac');
  const identity = rehearse ? '-' : process.env.SIGNING_IDENTITY;
  const team = rehearse ? null : process.env.MACOS_TEAM_ID;
  if (!rehearse && (!/^[a-f\d]{40}$/i.test(identity ?? '') || !/^[A-Z0-9]{10}$/.test(team ?? ''))) {
    throw Error('Expected SIGNING_IDENTITY SHA-1 fingerprint and MACOS_TEAM_ID');
  }

  if (!(await lstat(paths[0])).isDirectory()) throw Error('Expected an app directory');
  const bundle = await realpath(paths[0]);
  const plist = path.join(bundle, 'Contents/Info.plist');
  const readKey = key => execFileSync(plistBuddy, ['-c', 'Print :'+key, plist], {encoding:'utf8'}).trim();
  if (readKey('CFBundleIdentifier') !== appId) throw Error('Expected the A2ACraft Tauri app');
  const entry = readKey('CFBundleExecutable');
  if (path.basename(entry) !== entry || entry.startsWith('.')) throw Error('Invalid main executable');
  const mainBinary = path.join(bundle, 'Contents/MacOS', entry);
  const backend = path.join(bundle, 'Contents/Resources/backend');
  const runtime = path.join(backend, 'runtime/chat-ui-node');
  const targets = await signingOrder(bundle, mainBinary);
  if (!targets.includes(runtime) || !await isNativeCode(mainBinary)) throw Error('Missing bundled native runtime or main binary');

  // Ad hoc signatures have no TeamIdentifier to satisfy library validation.
  // Check the bundled addons under the original Node before an ad hoc rehearsal.
  if (rehearse) smoke(runtime, backend, true);
  for (const target of targets) {
    const options = ['--force', '--sign', identity, rehearse ? '--timestamp=none' : '--timestamp', '--options', 'runtime'];
    if (target === runtime) options.push('--entitlements', entitlements);
    execFileSync(codesign, [...options, target], {stdio:'inherit'});
  }
  for (const target of targets) verifySignature(target, team);
  execFileSync(codesign, ['--verify', '--deep', '--strict', '--all-architectures', bundle], {stdio:'inherit'});
  const xml = execFileSync(codesign, ['--display', '--entitlements', '-', '--xml', runtime], {stdio:['ignore','pipe','pipe']});
  const nodeRights = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert','json','-o','-','-'], {input:xml,encoding:'utf8'}));
  if (Object.keys(nodeRights).length !== 1 || nodeRights['com.apple.security.cs.allow-jit'] !== true) {
    throw Error('Unexpected bundled Node entitlements');
  }
  smoke(runtime, backend, !rehearse);
  console.log('Verified '+targets.length+' code signatures and the bundled Node runtime ('+(rehearse?'ad hoc rehearsal':'Developer ID')+').');
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  await main(process.argv.slice(2));
}
