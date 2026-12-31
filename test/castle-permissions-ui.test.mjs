import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {initCastlePermissions} from '../public/castle-permissions.js';
import {getLocale, setLocale} from '../public/i18n.js';

const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
function fixture(t, overrides = {}) {
  const fields = new Map([...html.matchAll(/id="(royal-[^"]+)"/g)]
    .map(([,id]) => ['#' + id, {focus(){}, classList:{toggle(){}}}]));
  const find = key => fields.get('#royal-' + key);
  const select = find('chat'), dialog = find('permissions');
  const tools = [...html.matchAll(/data-tool="(files|terminal)"/g)].map(([,tool]) => ({
    dataset:{tool}, setAttribute(key, value) { this[key] = value; }
  }));
  Object.assign(select, {
    replaceChildren(...options) { this.options = options; },
    add(option) { this.options.push(option); },
    getIndex() { return this.options.findIndex(opt => opt.value === this.value); },
  });
  Object.defineProperty(select, 'selectedIndex', {get:select.getIndex});
  Object.assign(dialog, {
    querySelector: key => fields.get(key), querySelectorAll: () => tools,
    showModal() { this.open = true; }, close() { this.open = false; this.onclose(); }
  });
  globalThis.document = {querySelector:key => fields.get(key)};
  globalThis.Option = class { constructor(text,value) { this.text = text; this.value = value; } };
  t.after(() => { delete globalThis.document; delete globalThis.Option; });
  const chats = [{id:'a',title:'One'}, {id:'b',title:'Two'}, {id:'p',project:{id:'project'}}];
  const calls = [];
  const audience = initCastlePermissions({
    demo:false, getChats:()=>chats, getSelected:()=> 'a', isBusy:()=>false, hasShell:()=>false,
    changeMode:async(mode,id)=>{calls.push([mode,id]);chats.find(c=>c.id===id).workMode=mode;},
    launch:async()=>calls.push('terminal'), toast(){}, ...overrides,
  });
  return {open:audience.open, calls, chats, tools, select, dialog, find, confirm:find('confirm')};
}

test('choosing a chat and going back changes nothing, then only the confirmed chat changes', async t => {
  const f = fixture(t);
  f.open();
  assert.deepEqual(f.select.options.map(o=>o.value), ['', 'a', 'b']);
  assert.deepEqual(f.select.options.slice(1).map(o=>o.text), ['One','Two']);
  f.select.value='b'; f.select.onchange();
  f.find('back').onclick();
  assert.deepEqual(f.calls, []);
  assert.equal(f.select.options.length, 0);
  f.open({chatId:'b'});
  assert.equal(f.select.disabled, true);
  await Promise.all([f.confirm.onclick(), f.confirm.onclick()]);
  assert.deepEqual(f.calls, [['work','b']]);
  assert.equal(f.dialog.open, false);
  f.open({chatId:'b'});
  assert.match(f.confirm.textContent, /取り消す/);
  await f.confirm.onclick();
  assert.deepEqual(f.calls, [['work','b'],['chat','b']]);
});

test('invalidated reviews never silently flip the action, and failures remain visible', async t => {
  const f = fixture(t, {changeMode:async()=>{throw Error('unavailable');}});
  f.open();
  f.chats[0].workMode = 'work';
  await f.confirm.onclick();
  assert.match(f.find('error').textContent,/変わりました/);
  await f.confirm.onclick();
  assert.equal(f.dialog.open,true);
  assert.equal(f.find('error').textContent,'unavailable');
  assert.equal(f.confirm.disabled,false);
});

test('demo visits and projects cannot grant access', async t => {
  const f = fixture(t,{demo:true});
  f.open({chatId:'p'});
  assert.equal(f.confirm.disabled, true);
  f.tools[1].onclick();
  await f.confirm.onclick();
  assert.equal(f.confirm.disabled, true);
  assert.deepEqual(f.calls, []);
});

test('a terminal confirmation applies to one launch and warns before restarting', async t => {
  const language = getLocale(); t.after(()=>setLocale(language)); await setLocale('en');
  let running = false;
  const f = fixture(t, {hasShell:()=>running, getSelected:()=> 'p'});
  f.open();
  assert.equal(f.confirm.disabled, true);
  f.tools[1].onclick();
  assert.equal(f.confirm.textContent, 'Allow one launch');
  assert.deepEqual(f.calls, []);
  await f.confirm.onclick();
  running = true;
  f.open({tool:'terminal'});
  assert.equal(f.select.options.length,0);
  assert.match(f.find('speech').textContent, /close the current shell/);
  f.find('back').onclick();
  assert.deepEqual(f.calls,['terminal']);
});

test('duplicate chat titles get an identifier without including any messages', t => {
  const chats = ['first','second'].map(id => ({
    id, title:'Same', characterName:'Scout', get messages() { throw Error('private'); }
  }));
  const f = fixture(t, {getChats:()=>chats});
  f.open();
  assert.deepEqual(f.select.options.slice(1).map(o=>o.text), ['#first  Scout · Same','#second  Scout · Same']);
});
