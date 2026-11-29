import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {practiceProfile, readDesktopSettings} from './desktop-profile.mjs';

test('only a live practice launch selects a separate practice profile', () => {
  const base = path.resolve('example');
  assert.equal(practiceProfile(base, []), null);
  assert.equal(practiceProfile(base, ['--demo']), null);
  assert.equal(practiceProfile(base, ['--demo', '--practice']), null);
  assert.equal(practiceProfile(base, ['--practice']), path.join(base, 'practice'));
});

test('first practice inherits preferences and later loads its own saved workspace', async t => {
  const base = await mkdtemp(path.join(tmpdir(), 'a2acraft-profiles-'));
  t.after(() => rm(base, {recursive:true, force:true}));
  const practice = practiceProfile(base, ['--practice']);
  await mkdir(practice);
  const regular = {uiLanguage:'en', codexPath:path.join(base, 'cli'),
    workDirectory:path.join(base, 'usual-work'), accessibilitySupportEnabled:true};
  await writeFile(path.join(base, 'desktop-settings.json'), JSON.stringify(regular));
  const {workDirectory, ...preferences} = regular;
  assert.deepEqual(await readDesktopSettings(practice, base), preferences);
  const chosen = {workDirectory:path.join(base, 'practice-work'), uiLanguage:'ja'};
  await writeFile(path.join(practice, 'desktop-settings.json'), JSON.stringify(chosen));
  assert.deepEqual(await readDesktopSettings(practice, base), chosen);
  assert.deepEqual(await readDesktopSettings(base), regular);
});
