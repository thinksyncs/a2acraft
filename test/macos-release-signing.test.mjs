import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {checkSignatureDetails, signingOrder} from '../scripts/sign-macos-release.mjs';

test('production requires runtime, Developer ID Application, team and a timestamp for each code object', () => {
  const team = 'ABCD123456';
  const signature = [
    'CodeDirectory v=20500 size=432 flags=0x10000(runtime) hashes=2+2',
    'Authority=Developer ID Application: Test ('+team+')',
    'TeamIdentifier='+team,
    'Timestamp=Nov 29, 2026 at 12:23:45 PM',
  ].join('\n');
  checkSignatureDetails(signature, team, 'helper');
  for (const change of [
    ['0x10000(runtime)', '0x0(none)'],
    ['Developer ID Application:', 'Apple Development:'],
    ['TeamIdentifier='+team, 'TeamIdentifier=ZZZZ000000'],
    ['Timestamp=', 'Signed Time='],
  ]) assert.throws(() => checkSignatureDetails(signature.replace(...change), team, 'helper'), /helper/);
});

test('sign nested native code before its owner and omit the app entry and unrelated data', {
  skip:!['linux','darwin'].includes(process.platform),
}, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'a2a-sign-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const bundle = path.join(dir, 'A2ACraft.app');
  const main = path.join(bundle, 'Contents/MacOS/a2acraft');
  const nested = path.join(bundle, 'Contents/Frameworks/helper.xpc');
  const library = path.join(nested, 'Contents/MacOS/addon.node');
  const data = path.join(nested, 'Contents/LICENSE');
  // Minimal 64-bit little-endian arm64 Mach-O header with type MH_BUNDLE.
  const header = Buffer.alloc(32);
  header.writeUInt32LE(0xfeedfacf);
  header.writeUInt32LE(0x0100000c, 4);
  header.writeUInt32LE(8, 12);
  await mkdir(path.dirname(main), {recursive:true});
  await mkdir(path.dirname(library), {recursive:true});
  await writeFile(main, header);
  await writeFile(library, header);
  await writeFile(data, 'copyright');
  assert.deepEqual(await signingOrder(bundle, main), [library, nested, bundle]);

  await symlink(dir, path.join(bundle, 'external'));
  await assert.rejects(signingOrder(bundle, main), /External link/);
});
