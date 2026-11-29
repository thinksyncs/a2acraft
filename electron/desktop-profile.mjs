import path from 'node:path';
import {readFile} from 'node:fs/promises';

export function practiceProfile(profile, argv) {
  return argv.includes('--practice') && !argv.includes('--demo') ? path.join(profile, 'practice') : null;
}

export async function readDesktopSettings(profile, firstPracticeDefaults) {
  let value;
  try {
    value = JSON.parse(await readFile(path.join(profile, 'desktop-settings.json'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT' || !firstPracticeDefaults) throw error;
    value = JSON.parse(await readFile(path.join(firstPracticeDefaults, 'desktop-settings.json'), 'utf8'));
    // The practice town gets its own workspace until the user picks one there.
    delete value.workDirectory;
  }
  const settings = {};
  for (const key of ['codexPath', 'workDirectory']) {
    if (typeof value[key] === 'string' && path.isAbsolute(value[key])) settings[key] = value[key];
  }
  if (value.uiLanguage === 'en' || value.uiLanguage === 'ja') settings.uiLanguage = value.uiLanguage;
  if (typeof value.accessibilitySupportEnabled === 'boolean') settings.accessibilitySupportEnabled = value.accessibilitySupportEnabled;
  return settings;
}
