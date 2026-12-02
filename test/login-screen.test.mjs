import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');

function section(first, next) {
  const begin = app.indexOf(first), end = app.indexOf(next, begin + first.length);
  assert.ok(begin >= 0 && end > begin, 'Cannot find login controls in app.js: '+first);
  return app.slice(begin, end);
}

function element() {
  const listeners = new Map();
  return {
    hidden:false, textContent:'', value:'', href:'',
    setAttribute(key, value) { this[key] = String(value); },
    getAttribute(key) { return this[key] ?? null; },
    removeAttribute(key) { delete this[key]; },
    focus() { this.focused = true; },
    select() { this.selected = true; },
    addEventListener(name, callback) { listeners.set(name, callback); },
    async click() {
      assert.equal(this.hidden, false, 'user clicked a hidden control');
      assert.notEqual(this.disabled, true, 'user clicked a disabled control');
      const event = {currentTarget:this, preventDefault(){ this.defaultPrevented = true; }};
      await this.onclick?.(event);
      await listeners.get('click')?.(event);
      return event;
    },
  };
}

const authUrl = n => 'https://auth.openai.com/oauth/authorize?state=fixture-'+n;
const loggedOut = () => ({connected:true, account:null, login:null, error:null});

function screenFixture({isDesktop = true, openError = null, clipboardAvailable = true} = {}) {
  const controls = new Map(Array.from(html.matchAll(/\bid="([^"]+)"/g), ([, id]) => ['#'+id, element()]));
  const get = id => { assert.ok(controls.has(id), 'Unknown screen control '+id); return controls.get(id); };
  get('#workspace').hidden = true;
  const apiCalls = [], opened = [], copied = [];
  let sequence = 0, server = loggedOut(), context;
  const opener = async url => {
    opened.push(url);
    if (openError) throw openError;
  };
  const render = () => context.updateConnectionScreen();
  context = vm.createContext({
    URL, clearTimeout, desktop:isDesktop ? {openExternal:opener} : null,
    document:{body:{classList:{toggle(){},add(){}},dataset:{}}},
    navigator:{clipboard:{async writeText(value){
      if (!clipboardAvailable) throw Error('Clipboard unavailable');
      copied.push(value);
    }}},
    loginHandoff:{}, connectionBusy:false, connectionRequested:false, connectionError:'', serverUnavailable:false,
    demo:false, offlineBrowsing:false, booting:false, connectionReadiness:null, state:loggedOut(),
    $:get, chatText:value=>value, chatError:value=>value, toast(){}, subscribeEvents(){},
    setText:(selector,value)=>{get(selector).textContent=value;},
    contextSharing:{render(){}}, equipment:{invalidate(){}}, mediaView:{visible(){}}, view:'town',
    applyView(){}, updateState:render,
    async api(route) {
      apiCalls.push(route);
      if (route === 'connect') return structuredClone(server);
      if (route === 'login') {
        sequence++;
        server = {...server, login:{loginId:'attempt-'+sequence,authUrl:authUrl(sequence)}};
        return structuredClone(server.login);
      }
      throw Error('Unexpected request to '+route);
    },
  });
  // Evaluate the application's connection functions and their real click bindings.
  const actions = section("$('#start-connect').onclick", "async function refreshUsage");
  vm.runInContext(section('function loginUrl()', 'let terminal,') +
    section('async function connect(', 'function applyMotion()') +
    section('function continueLogin(event)', '\nif (desktop) {') + actions, context);
  render();
  return {
    get, apiCalls, opened, copied, render,
    receive(value) {server = structuredClone(value); context.state = structuredClone(value); render();},
  };
}

test('desktop opens the same pending sign-in without replacing it, then restarts only on request', async () => {
  const ui = screenFixture();
  await ui.get('#start-connect').click();
  assert.deepEqual(ui.apiCalls,['connect','login']);
  assert.deepEqual(ui.opened,[authUrl(1)]);
  assert.equal(ui.get('#start-connect').hidden,true);
  assert.equal(ui.get('#connect-login-link').href,authUrl(1));
  assert.equal(ui.get('#connect-login-link').hidden,false);
  ui.render();
  ui.render();
  assert.deepEqual(ui.opened,[authUrl(1)], 'rendering a pending state should not launch a browser');

  assert.equal((await ui.get('#connect-login-link').click()).defaultPrevented,true);
  assert.deepEqual(ui.opened,[authUrl(1),authUrl(1)]);
  assert.deepEqual(ui.apiCalls,['connect','login']);
  await ui.get('#connect-copy-login').click();
  assert.deepEqual(ui.copied,[authUrl(1)]);
  await ui.get('#connect-restart-login').click();
  assert.equal(ui.apiCalls.filter(call => call === 'login').length,2);
  assert.equal(ui.get('#connect-login-link').href,authUrl(2));
  assert.equal(ui.opened.at(-1),authUrl(2));

  ui.receive({...loggedOut(), account:{type:'chatgpt'}});
  assert.equal(ui.get('#connect-screen').hidden,true);
  assert.equal(ui.get('#workspace').hidden,false);
  assert.ok(!ui.get('#connect-login-link').href);
});

test('browser uses an isolated external anchor for the active attempt', async () => {
  const ui = screenFixture({isDesktop:false});
  await ui.get('#start-connect').click();
  const anchor = ui.get('#connect-login-link');
  assert.equal(anchor.href,authUrl(1));
  const tag = html.match(/<a\b[^>]*\bid="connect-login-link"[^>]*>/)?.[0];
  assert.match(tag,/target="_blank"/);
  assert.match(tag,/rel="noopener noreferrer"/);
  assert.ok(!(await anchor.click()).defaultPrevented);
  assert.deepEqual(ui.apiCalls,['connect','login']);
});

test('a rejected desktop opener leaves a visible safe retry and completion still opens the workspace', async () => {
  const ui = screenFixture({openError:'native opener rejected '+authUrl(1),clipboardAvailable:false});
  await ui.get('#start-connect').click();
  const message = ui.get('#connect-error');
  assert.equal(message.hidden,false);
  assert.ok(message.textContent.trim());
  assert.doesNotMatch(message.textContent,/native opener|fixture-1|https?:/);
  assert.equal(ui.get('#connect-login-link').href,authUrl(1));
  await ui.get('#connect-login-link').click();
  assert.deepEqual(ui.opened,[authUrl(1),authUrl(1)]);
  assert.deepEqual(ui.apiCalls,['connect','login']);
  await ui.get('#connect-copy-login').click();
  const manual = ui.get('#connect-manual-login');
  assert.equal(manual.hidden,false);
  assert.equal(manual.selected,true);
  assert.equal(manual.value,authUrl(1));
  ui.receive({...loggedOut(),account:{type:'chatgpt'}});
  assert.equal(manual.value,'');
  assert.equal(manual.hidden,true);
  assert.equal(ui.get('#workspace').hidden,false);
  assert.equal(ui.get('#connect-screen').hidden,true);
});

test('an unapproved sign-in URL has no open or copy action', () => {
  const ui = screenFixture();
  ui.receive({...loggedOut(),login:{loginId:'fixture',authUrl:'https://example.org/?state=fixture-1'}});
  assert.equal(ui.get('#connect-login-link').hidden,true);
  assert.ok(!ui.get('#connect-login-link').href);
  assert.equal(ui.get('#connect-copy-login').hidden,true);
  assert.equal(ui.get('#connect-error').hidden,false);
  assert.doesNotMatch(ui.get('#connect-error').textContent,/example\.org|fixture-1/);
  assert.deepEqual(ui.opened,[]);
});
