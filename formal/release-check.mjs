// Verify the release actually linked by Pages. A newer tag can exist
// before its Apple Silicon ZIP finishes building and must not replace it.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const read = file => readFile(new URL('../' + file, import.meta.url), 'utf8');
const site = await read('site/build.py');
const version = site.match(/^PUBLISHED_MAC_VERSION = "(\d+\.\d+\.\d+)"$/m)?.[1];
assert.ok(version, 'Pages must specify a published Mac version');
const tag = 'v' + version + '-tauri';
const zip = 'A2ACraft-' + version + '-Tauri-mac-arm64-notarized.zip';
const repo = 'https://github.com/thinksyncs/a2acraft';
const link = repo + '/releases/tag/' + tag;
const download = site.match(/^MAC_DOWNLOAD = f"([^"]+)"$/m)?.[1];
assert.equal(download?.replace('{REPO}', repo).replaceAll('{PUBLISHED_MAC_VERSION}', version),
  repo + '/releases/download/' + tag + '/' + zip);

for (const file of ['README.md', 'README.ja.md', 'docs/mac-first-start.md', 'docs/mac-first-start.en.md']) {
  const text = await read(file);
  const releases = text.match(/https:\/\/github\.com\/thinksyncs\/a2acraft\/releases\/tag\/v[\d.]+-tauri/g);
  assert.ok(releases?.includes(link), file + ' must link to ' + tag);
  const language = ['README.md', 'docs/mac-first-start.en.md'].includes(file) ? 'en/' : '';
  const line = text.split('\n').find(l => l.includes(`(https://thinksyncs.github.io/a2acraft/${language}download/)`));
  assert.equal(line?.match(/\d+\.\d+\.\d+/)?.[0], version, file + ' must label the download ' + version);
  if (file.startsWith('README')) assert.ok(text.includes(zip), file + ' must name ' + zip);
}
if (process.argv[2]) {
  const releases = JSON.parse(await readFile(process.argv[2], 'utf8'));
  const release = releases.find(r => r.tag_name === tag && !r.draft && !r.prerelease);
  const asset = release?.assets.find(a => a.name === zip);
  assert.equal(asset?.state, 'uploaded', zip + ' must be available on ' + tag);
  assert.ok(asset.size > 0 && /^sha256:[0-9a-f]{64}$/.test(asset.digest), 'missing release size or digest');
  console.log('Release metadata checked', asset.name, asset.digest);
}
console.log('Mac download links agree', tag);
