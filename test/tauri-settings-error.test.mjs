import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

test('Tauri exposes native settings errors to the UI with a readable message', async () => {
  const settings = {uiLanguage: 'ja'};
  const window = {};
  window.top = window;
  window.__TAURI__ = {core: {invoke: async (command, {action, value}) => {
    assert.equal(command, 'desktop_request');
    if (action === 'settingsRead') return settings;
    assert.equal(action, 'settingsSetWorkspace');
    assert.equal(value, '/unavailable');
    // Tauri serializes a Rust Err(String) as a rejected string.
    throw 'Unable to save the selected workspace';
  }}};
  const source = await readFile(new URL('../src-tauri/bridge.js', import.meta.url), 'utf8');
  runInNewContext(source, {window, location: new URL('http://127.0.0.1:4317'),
    __CHAT_UI_PLATFORM__: 'darwin', __CHAT_UI_PRACTICE__: false, __CHAT_UI_VERSION__: 'test'});
  assert.deepEqual(await window.desktop.getSettings(), settings);
  await assert.rejects(window.desktop.setWorkDirectory('/unavailable'),
    {name: 'Error', message: 'Unable to save the selected workspace'});
});

test('only the normal Mac chat return exposes native keyboard focus and forwards its result', async () => {
  const source = await readFile(new URL('../src-tauri/bridge.js', import.meta.url), 'utf8');
  function bridge(path, platform = 'darwin', normal = true) {
    const calls = [];
    const window = {__TAURI__: {core: {invoke(command, {action, value}) {
      calls.push([command, action, value]);
      return Promise.resolve(false);
    }}}};
    window.top = window;
    runInNewContext(source, {window, location: new URL(path, 'http://127.0.0.1:4317'),
      __CHAT_UI_PLATFORM__:platform, __CHAT_UI_PRACTICE__:false, __CHAT_UI_NORMAL_PROFILE__:normal,
      __CHAT_UI_VERSION__:'test'});
    return {desktop:window.desktop, calls};
  }
  const {desktop, calls} = bridge('/?view=chat');
  assert.equal(await desktop.focusReturnedChat(), false);
  assert.deepEqual(calls, [['desktop_request', 'focusReturnedChat', null]]);
  for (const args of [
    ['/'], ['/?desktop=1'], ['/?view=village'], ['/?demo=1&view=chat'],
    ['/?view=chat#'], ['/other?view=chat'], ['/desktop-session-start'], ['/?view=chat','linux'],
    ['/?view=chat','win32'], ['/?view=chat','darwin',false],
  ]) assert.equal(bridge(...args).desktop?.focusReturnedChat, undefined);
});
