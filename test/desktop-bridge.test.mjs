import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const location = new URL('http://127.0.0.1:4317');
const settings = {uiLanguage:'ja', codexPath:'', workDirectory:'', restartRequired:false};
const failure = 'Unable to save the selected workspace';

test('desktop settings return the saved values and expose a displayable failure in both shells', async () => {
  const electronWindow = {};
  const preload = await readFile(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  runInNewContext(preload, {location, process:{platform:'darwin', versions:{electron:'test'}, argv:[]},
    require:() => ({
      contextBridge:{exposeInMainWorld:(name, value) => {electronWindow[name] = value;}},
      ipcRenderer:{invoke:async (channel, directory) => {
        if (channel === 'settings:read') return settings;
        assert.equal(channel, 'settings:set-workspace');
        assert.equal(directory, '/unavailable');
        throw new Error(failure);
      }},
    }),
  });

  const tauriWindow = {};
  tauriWindow.top = tauriWindow;
  tauriWindow.__TAURI__ = {core:{invoke:async (command, {action, value}) => {
    assert.equal(command, 'desktop_request');
    if (action === 'settingsRead') return settings;
    assert.equal(action, 'settingsSetWorkspace');
    assert.equal(value, '/unavailable');
    // The Tauri native command serializes Err(String) directly as the rejection.
    throw failure;
  }}};
  const bridge = await readFile(new URL('../src-tauri/bridge.js', import.meta.url), 'utf8');
  runInNewContext(bridge, {window:tauriWindow, location, __CHAT_UI_PLATFORM__:'darwin',
    __CHAT_UI_PRACTICE__:false, __CHAT_UI_VERSION__:'test'});

  for (const {desktop} of [electronWindow, tauriWindow]) {
    assert.deepEqual(await desktop.getSettings(), settings);
    await assert.rejects(desktop.setWorkDirectory('/unavailable'), {name:'Error', message:failure});
  }
});
