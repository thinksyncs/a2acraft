import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {initConnectionReadiness} from '../public/connection-readiness.js';
import {chatText, chatError} from '../public/i18n-chat.js';
import * as i18n from '../public/i18n.js';
import '../public/i18n-shell.js';

const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const {getLocale, setLocale} = i18n;
// Give the renderer fixture only the i18n bindings that its entry module imports.
const names = app.match(/^import\s*\{([^}]+)\}\s*from ['"]\.\/i18n\.js['"]/m)[1];
const languageBindings = Object.fromEntries(names.split(',').map(name => [name.trim(),i18n[name.trim()]]));

function section(first, next) {
  const begin = app.indexOf(first), end = app.indexOf(next, begin + first.length);
  assert.ok(begin >= 0 && end > begin, 'Cannot find login controls in app.js: '+first);
  return app.slice(begin, end);
}

function element(onFocus) {
  const listeners = new Map();
  return {
    hidden:false, textContent:'', value:'', href:'',
    setAttribute(key, value) { this[key] = String(value); },
    getAttribute(key) { return this[key] ?? null; },
    removeAttribute(key) { delete this[key]; },
    replaceChildren() {},
    focus() { onFocus(this); },
    scrollIntoView(options) { this.lastScroll = {...options}; },
    select() { this.selected = true; },
    showModal() { this.open = true; },
    close(value) {
      assert.equal(this.open, true, 'no cloud choice is pending');
      this.returnValue = value;
      this.open = false;
      listeners.get('close')?.();
    },
    addEventListener(name, callback) { listeners.set(name, callback); },
    async click() {
      assert.equal(this.hidden, false, 'user clicked a hidden control');
      assert.notEqual(this.disabled, true, 'user clicked a disabled control');
      if (this.disclosure) {
        assert.equal(this.disclosure.hidden,false,'user clicked a hidden disclosure');
        assert.equal(this.disclosure.open,true,'user clicked inside a closed disclosure');
      }
      const event = {currentTarget:this,target:this, preventDefault(){ this.defaultPrevented = true; }};
      await this.onclick?.(event);
      await listeners.get('click')?.(event);
      if (!event.defaultPrevented) this.defaultAction?.();
      return event;
    },
  };
}

const authUrl = n => 'https://auth.openai.com/oauth/authorize?state=fixture-'+n;
const loggedOut = () => ({executionMode:'online',connected:true, account:null, login:null, error:null});
const localState = () => ({...loggedOut(),executionMode:'local',connected:false});

function screenFixture({
  isDesktop = true, platform = 'darwin', hasSafari = true, demo = false,
  openExternal = async () => {}, safariError = null, clipboardAvailable = true,
} = {}) {
  const listeners = new Map();
  const document = {
    body:{classList:{toggle(){},add(){}},dataset:{motion:'reduced'}}, activeElement:null,
    addEventListener(name, callback) { listeners.set(name, callback); },
    emit(name, event) { listeners.get(name)?.(event); },
  };
  const controls = new Map(Array.from(html.matchAll(/\bid="([^"]+)"/g), ([, id]) =>
    ['#'+id, element(control => { document.activeElement = control; })]));
  const get = id => { assert.ok(controls.has(id), 'Unknown screen control '+id); return controls.get(id); };
  const menu = html.match(/<section\b([^>]*\bid="workspace-menu"[^>]*)>([\s\S]*?)<\/section>/);
  assert.ok(menu, 'Navigation should use an ordinary disclosed region');
  assert.match(menu[1], /\bhidden\b/);
  assert.doesNotMatch(menu[1], /aria-modal|role="dialog"/);
  assert.match(menu[1], /aria-labelledby="workspace-menu-title"/);
  const region = get('#workspace-menu');
  region.hidden = true;
  const menuButtons = Array.from(menu[2].matchAll(/<button\b([^>]*)>/g), ([, attrs]) => {
    const id = attrs.match(/\bid="([^"]+)"/)?.[1], view = attrs.match(/\bdata-view="([^"]+)"/)?.[1];
    const button = id ? get('#'+id) : element(control => { document.activeElement = control; });
    button.dataset = {view};
    return button;
  });
  region.contains = node => node === region || menuButtons.includes(node);
  for (const id of ['#chat-navigation','#town-tools-toggle']) {
    const launcher = get(id), row = {after(node){ node.afterRow = row; }};
    launcher.closest = selector => {assert.equal(selector, '.workspace-toolbar, #town-navigation');return row;};
    launcher.contains = node => node === launcher;
  }
  const viewButtons = menuButtons.filter(button=>button.dataset.view);
  const details = get('#connect-login-options');
  const markup = html.match(/<details\b([^>]*id="connect-login-options"[^>]*)>([\s\S]*?)<\/details>/);
  assert.ok(markup, 'Login recovery options should use a native disclosure');
  assert.match(markup[2], /<summary\b[^>]*id="connect-login-help"/);
  details.open = /(?:^|\s)open(?:$|\s|=)/.test(markup[1]);
  get('#connect-login-help').defaultAction = () => { details.open = !details.open; };
  for (const id of ['connect-safari-login','connect-copy-login','connect-restart-login']) {
    assert.ok(markup[2].includes('id="'+id+'"'), id+' is inside the disclosure');
    get('#'+id).disclosure = details;
  }
  get('#workspace').hidden = true;
  const apiCalls = [], opened = [], safariOpened = [], copied = [];
  let sequence = 0, server = localState(), context;
  const panel = get('#inline-cloud-choice');
  const consentMarkup = html.match(/<section\b([^>]*\bid="inline-cloud-choice"[^>]*)>/)?.[1];
  assert.match(consentMarkup, /\bhidden\b/);
  assert.match(consentMarkup, /aria-labelledby="inline-cloud-choice-title"/);
  panel.hidden = true;
  for (const [view, selector, row] of [
    ['chat', '#chat-chatgpt-login', {}],
    ['settings', '#settings-connect-btn', get('#town-navigation')],
    ['settings', '#login-btn', {}],
  ]) {
    row.after = node => { node.afterRow = row; };
    const control = get(selector);
    control.closest = query => {
      if (query === '.workspace-toolbar, .setting-buttons, #town-navigation') return row;
      assert.equal(query, '[hidden], [inert]');
      return control.hidden || get('#workspace').inert || context.view !== view ? control : null;
    };
  }
  const opener = async url => {
    opened.push(url);
    return openExternal(url);
  };
  const desktop = isDesktop ? {platform,openExternal:opener} : null;
  if (desktop && hasSafari) desktop.openLoginInSafari = async url => {
    safariOpened.push(url);
    if (safariError) throw safariError;
    return true;
  };
  const render = () => { context.updateConnectionScreen(); context.updateAccountActions(); context.connectionReadiness?.render(); };
  context = vm.createContext({
    URL, clearTimeout, desktop,
    document,
    navigator:{clipboard:{async writeText(value){
      if (!clipboardAvailable) throw Error('Clipboard unavailable');
      copied.push(value);
    }}},
    loginHandoff:{}, switchingToLocal:false, connectionBusy:false, connectionRequested:false, connectionError:'', serverUnavailable:false,
    demo, offlineBrowsing:false, booting:false, connectionReadiness:null, finishInlineConsent:null, workspaceMenuOpener:null, state:localState(),
    $:get, chatText, chatError, ...languageBindings, toast(){}, subscribeEvents(){},
    $$:selector=>{assert.equal(selector,'button[data-view]');return viewButtons;},
    setText:(selector,value)=>{get(selector).textContent=value;},
    contextSharing:{render(){}}, equipment:{invalidate(){}}, mediaView:{visible(){}}, view:'town', currentTownSection:'town',
    viewTransitionTimer:null, pendingView:null, pendingViewFocus:null, viewTransition:{hidden:true},
    applyView(next){context.view=next;context.updateAppNavigation();}, townToolsOpen:false, updateState:render,
    chats:[], selected:null, drafts:{}, rememberReading(){},
    boardActive:()=>false, partyActive:()=>false, active:()=>false,
    initConnectionReadiness:options => initConnectionReadiness({...options,root:{getElementById:id=>get('#'+id)}}),
    townSection(){}, village:{focus(){}},
    async api(route, payload) {
      apiCalls.push(route);
      if (route === 'local-mode') {
        server = {...server, executionMode:'local'};
        return structuredClone(server);
      }
      if (route === 'connect') {
        if (server.executionMode === 'local' && payload?.allowCloud !== true) throw Error('Cloud consent required');
        server = {...server, executionMode:'online', connected:true};
        return structuredClone(server);
      }
      if (route === 'login') {
        assert.equal(server.executionMode,'online');
        sequence++;
        server = {...server, login:{loginId:'attempt-'+sequence,authUrl:authUrl(sequence)}};
        return structuredClone(server.login);
      }
      throw Error('Unexpected request to '+route);
    },
  });
  // Evaluate the application's connection functions and their real click bindings.
  const actions = section("connectionReadiness=initConnectionReadiness(", "async function refreshUsage");
  vm.runInContext(section('function loginUrl()', 'let terminal,') +
    section('function updateAccountActions()', 'function applyVillageState(') +
    section('function finishViewTransition()', "viewTransition.addEventListener('animationend'") +
    section('async function confirmCloudAction(', 'function applyMotion()') +
    section('function continueLogin(event)', '\nif (desktop) {') +
    section('const workspaceMenu =', "$('#settings-shortcut').onclick") +
    section("$('#town-tools-toggle').onclick", "$('#workbench-toggle').onclick") +
    section('function openOfflineWorkspace()', 'connectionReadiness=initConnectionReadiness(') + actions, context);
  render();
  return {
    get, apiCalls, opened, safariOpened, copied, render, document, switchView:context.switchView,
    menuView:view => viewButtons.find(button => button.dataset.view === view),
    async chooseCloud(selector = '#start-connect', choice = 'accept') {
      const pending = get(selector).click();
      await Promise.resolve();
      if (panel.hidden) get('#cloud-choice').close(choice);
      else await get('#inline-cloud-choice-'+choice).click();
      await pending;
      // The Settings DOM listener launches its async Connect handler without returning it.
      await new Promise(resolve=>setImmediate(resolve));
    },
    receive(value) {server = structuredClone(value); context.state = structuredClone(value); render();},
  };
}

test('desktop opens the same pending sign-in without replacing it, then restarts only on request', async () => {
  const ui = screenFixture();
  await ui.chooseCloud();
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
  const options = ui.get('#connect-login-options');
  assert.equal(options.hidden,false);
  assert.equal(options.open,false);
  await ui.get('#connect-login-help').click();
  ui.render();
  assert.equal(options.open,true, 'an ordinary state refresh should preserve the expanded disclosure');
  await ui.get('#connect-copy-login').click();
  assert.deepEqual(ui.copied,[authUrl(1)]);
  await ui.get('#connect-restart-login').click();
  assert.equal(ui.apiCalls.filter(call => call === 'login').length,2);
  assert.equal(ui.get('#connect-login-link').href,authUrl(2));
  assert.equal(ui.opened.at(-1),authUrl(2));
  assert.equal(options.open,false, 'replacement attempts start with recovery collapsed');

  ui.receive({...loggedOut(), account:{type:'chatgpt'}});
  assert.equal(ui.get('#connect-screen').hidden,true);
  assert.equal(ui.get('#workspace').hidden,false);
  assert.ok(!ui.get('#connect-login-link').href);
});

test('browser uses an isolated external anchor for the active attempt', async () => {
  const ui = screenFixture({isDesktop:false});
  await ui.chooseCloud();
  const anchor = ui.get('#connect-login-link');
  assert.equal(anchor.href,authUrl(1));
  const tag = html.match(/<a\b[^>]*\bid="connect-login-link"[^>]*>/)?.[0];
  assert.match(tag,/target="_blank"/);
  assert.match(tag,/rel="noopener noreferrer"/);
  assert.ok(!(await anchor.click()).defaultPrevented);
  assert.deepEqual(ui.apiCalls,['connect','login']);
});

test('without macOS Safari a rejected opener leaves a safe retry and completion still opens the workspace', async () => {
  const ui = screenFixture({
    platform:'linux', openExternal:async () => { throw 'native opener rejected '+authUrl(1); },
    clipboardAvailable:false,
  });
  await ui.chooseCloud();
  assert.equal(ui.get('#connect-login-options').open,true);
  const message = ui.get('#connect-error');
  assert.equal(message.hidden,false);
  assert.ok(message.textContent.trim());
  assert.doesNotMatch(message.textContent,/native opener|fixture-1|https?:/);
  assert.equal(ui.get('#connect-login-link').href,authUrl(1));
  await ui.get('#connect-login-link').click();
  assert.deepEqual(ui.opened,[authUrl(1),authUrl(1)]);
  assert.deepEqual(ui.safariOpened,[]);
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

test('the optional cloud action reflects signed-out, authenticated, and pending states in both languages', async () => {
  const originalLocale = getLocale();
  try {
    for (const [locale, signIn, useCodex, resume, reopen] of [
      ['ja','ChatGPTでログイン','Codex を使う','ブラウザでログイン画面を開く','ブラウザをもう一度開く'],
      ['en','Sign in with ChatGPT','Use Codex','Open sign-in page in browser','Reopen browser'],
    ]) {
      await setLocale(locale);
      const ui = screenFixture();
      assert.equal(ui.get('#start-connect-label').textContent, signIn);
      assert.equal(ui.get('#connect-login-options').hidden,true);
      ui.receive({...loggedOut(), account:{type:'chatgpt'}});
      assert.equal(ui.get('#start-connect-label').textContent,useCodex);

      const web = screenFixture({isDesktop:false});
      await web.chooseCloud();
      assert.equal(web.get('#connect-login-label').textContent,resume);
      assert.equal(web.get('#connect-login-options').open,false);

      const desktop = screenFixture();
      await desktop.chooseCloud();
      assert.equal(desktop.get('#connect-login-label').textContent,reopen);
      assert.equal(desktop.get('#connect-login-options').open,false);
    }
  } finally {
    await setLocale(originalLocale);
  }
});

test('macOS automatically opens the same sign-in once in Safari when the default browser rejects it', async () => {
  const ui = screenFixture({openExternal:async () => { throw Error('default browser failed'); }});
  await ui.chooseCloud();
  ui.render();
  assert.deepEqual(ui.safariOpened,[authUrl(1)]);
  assert.deepEqual(ui.opened,[authUrl(1)]);
  assert.deepEqual(ui.apiCalls,['connect','login']);
  assert.equal(ui.get('#connect-login-link').href,authUrl(1));
  assert.equal(ui.get('#connect-error').hidden,true);
});

test('when the default browser accepts the request, Safari remains available manually for the same login', async () => {
  const ui = screenFixture();
  await ui.chooseCloud();
  assert.deepEqual(ui.opened,[authUrl(1)]);
  assert.deepEqual(ui.safariOpened,[]);
  assert.equal(ui.get('#connect-login-options').open,false);
  await ui.get('#connect-login-help').click();
  await ui.get('#connect-safari-login').click();
  assert.deepEqual(ui.safariOpened,[authUrl(1)]);
  assert.deepEqual(ui.opened,[authUrl(1)]);
  assert.deepEqual(ui.apiCalls,['connect','login']);
  assert.equal(ui.get('#connect-error').hidden,true);
});

test('when both browsers reject the request the user can copy the same link without exposing native errors', async () => {
  const ui = screenFixture({
    openExternal:async () => { throw 'sensitive default error: '+authUrl(1); },
    safariError:'sensitive Safari error: '+authUrl(1),
  });
  await ui.chooseCloud();
  const message = ui.get('#connect-error');
  assert.equal(message.hidden,false);
  assert.match(message.textContent,/Safari/);
  assert.doesNotMatch(message.textContent,/sensitive|https?:|fixture-1/);
  assert.equal(ui.get('#connect-login-options').open,true);
  await ui.get('#connect-copy-login').click();
  assert.deepEqual(ui.copied,[authUrl(1)]);
  assert.deepEqual(ui.safariOpened,[authUrl(1)]);
  assert.deepEqual(ui.opened,[authUrl(1)]);
  assert.deepEqual(ui.apiCalls,['connect','login']);
});

test('a late browser rejection does not launch Safari after the active login ID, URL or mode changes', async () => {
  const previous = {loginId:'attempt-1',authUrl:authUrl(1)};
  for (const state of [
    {...loggedOut(),login:{...previous,loginId:'replacement'}},
    {...loggedOut(),login:{...previous,authUrl:authUrl(2)}},
    {...localState(),login:previous},
    {...loggedOut(),account:{type:'chatgpt'}},
  ]) {
    const pending = Promise.withResolvers();
    const ui = screenFixture({openExternal:() => pending.promise});
    await ui.chooseCloud();
    assert.deepEqual(ui.opened,[authUrl(1)]);
    ui.receive(state);
    pending.reject(Error('earlier open failed'));
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(ui.safariOpened,[]);
    assert.equal(ui.get('#connect-error').hidden,true);
    assert.deepEqual(ui.apiCalls,['connect','login']);
  }
});

test('a newer open request for the same sign-in supersedes an older pending rejection', async () => {
  const pending = Promise.withResolvers();
  let first = true;
  const ui = screenFixture({openExternal:() => {
    if (first) { first = false; return pending.promise; }
  }});
  await ui.chooseCloud();
  await ui.get('#connect-login-link').click();
  assert.deepEqual(ui.opened,[authUrl(1),authUrl(1)]);
  pending.reject(Error('earlier open failed'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(ui.safariOpened,[]);
  assert.equal(ui.get('#connect-error').hidden,true);
  assert.deepEqual(ui.apiCalls,['connect','login']);
});

test('Safari recovery is limited to a trusted live login and a Mac bridge that supports it', () => {
  for (const [options,url] of [
    [{isDesktop:false},authUrl(1)],
    [{platform:'win32'},authUrl(1)],
    [{hasSafari:false},authUrl(1)],
    [{demo:true},authUrl(1)],
    [{},'https://example.org/login'],
  ]) {
    const ui = screenFixture(options);
    ui.receive({...loggedOut(),login:{loginId:'existing',authUrl:url}});
    assert.equal(ui.get('#connect-safari-login').hidden,true);
    assert.deepEqual(ui.safariOpened,[]);
  }
});

test('the local entry is first and dismissing the optional cloud prompt contacts no service', async () => {
  const actions = html.match(/<div class="entry-actions">([\s\S]*?)<\/div>/)?.[1];
  assert.equal(actions?.match(/<button\b[^>]*id="([^"]+)"/)?.[1],'open-offline');
  const ui = screenFixture();
  ui.render();
  const pending = ui.get('#start-connect').click();
  assert.equal(ui.get('#cloud-choice').open,true);
  assert.deepEqual(ui.apiCalls,[]);
  assert.deepEqual(ui.opened,[]);
  ui.get('#cloud-choice').close('cancel');
  await pending;
  assert.deepEqual(ui.apiCalls,[]);
  assert.deepEqual(ui.opened,[]);
  assert.equal(ui.get('#connect-screen').hidden,false);
});

test('cloud consent focuses Cancel, restores its source on dismissal and focuses the pending browser link on acceptance', async () => {
  const ui = screenFixture();
  const source = ui.get('#town-chatgpt-login');
  source.focus();
  const dismissed = source.click();
  assert.equal(ui.document.activeElement, ui.get('#cloud-choice-cancel'));
  ui.get('#cloud-choice').close('cancel');
  await dismissed;
  assert.equal(ui.document.activeElement, source);
  assert.deepEqual(ui.apiCalls, []);

  await ui.chooseCloud('#town-chatgpt-login');
  assert.equal(ui.document.activeElement, ui.get('#connect-login-link'));
  assert.deepEqual(ui.opened, [authUrl(1)]);
});

test('chat and village navigation discloses Settings beside its launcher and lets focus leave', async () => {
  const ui = screenFixture();
  await ui.get('#open-offline').click();
  const menu = ui.get('#workspace-menu'), close = ui.get('#workspace-menu-close');
  function key(key, shiftKey = false) {
    const event = {
      key, shiftKey, target:ui.document.activeElement,
      preventDefault(){ this.prevented = true; }, stopPropagation(){ this.stopped = true; },
    };
    ui.document.emit('keydown', event);
    return event.prevented;
  }
  for (const [view, selector] of [['chat','#chat-navigation'],['town','#town-tools-toggle']]) {
    ui.switchView(view);
    const opener = ui.get(selector);
    await opener.click();
    ui.render();
    assert.equal(ui.get('#workspace').inert, false);
    assert.equal(menu.afterRow, opener.closest('.workspace-toolbar, #town-navigation'));
    assert.equal(menu.hidden, false);
    assert.equal(opener.getAttribute('aria-expanded'), 'true');
    assert.equal(ui.document.activeElement, ui.menuView('settings'));
    assert.ok(!key('Tab', true));
    assert.ok(!key('Tab'));
    assert.ok(key('Escape'));
    assert.equal(menu.hidden, true);
    assert.equal(opener.getAttribute('aria-expanded'), 'false');
    assert.equal(ui.document.activeElement, opener);
    await opener.click();
    await close.click();
    assert.equal(ui.document.activeElement, opener);
    await opener.click();
    await opener.click();
    assert.equal(menu.hidden, true);
    await opener.click();
    const outside = ui.get(view === 'chat' ? '#prompt' : '#town-nav-chat');
    ui.document.emit('pointerdown', {target:ui.menuView('settings')});
    assert.equal(menu.hidden, false);
    outside.focus();
    ui.document.emit('focusin', {target:outside});
    assert.equal(menu.hidden, true);
    assert.equal(ui.document.activeElement, outside);
    await opener.click();
    ui.document.emit('pointerdown', {target:outside});
    assert.equal(menu.hidden, true);
    await opener.click();
    ui.switchView('settings');
    assert.equal(menu.hidden, true);
    assert.equal(ui.document.activeElement, ui.get('#settings-connect-btn'));
  }
  assert.deepEqual(ui.apiCalls, ['local-mode']);
  assert.deepEqual(ui.opened, []);
});

test('the menu closes before history opens and Settings can show and cancel the inline cloud choice', async () => {
  const header = html.match(/<nav\b[^>]*id="town-navigation"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
  assert.match(header, /<h2\b[^>]*id="town-navigation-title"/);
  assert.match(header, /<button\b[^>]*id="settings-connect-btn"/);
  assert.equal(html.match(/id="settings-connect-btn"/g)?.length, 1);
  assert.match(html, /<section\b[^>]*id="settings-view"[^>]*aria-labelledby="town-navigation-title"/);
  const ui = screenFixture();
  await ui.get('#open-offline').click();
  const opener = ui.get('#chat-navigation'), menu = ui.get('#workspace-menu');
  assert.equal(ui.get('#settings-connect-btn').hidden, true);
  await opener.click();
  await ui.get('#workspace-menu-open-history').click();
  assert.equal(menu.hidden, true);
  assert.equal(ui.document.activeElement, opener, 'history can now restore a visible launcher');
  await opener.click();
  await ui.menuView('settings').click();
  assert.equal(menu.hidden, true);
  assert.equal(ui.get('#workspace').inert, false);
  assert.equal(ui.get('#town-navigation-title').textContent, getLocale() === 'en' ? 'ChatGPT account' : 'ChatGPT アカウント接続');
  const connect = ui.get('#settings-connect-btn');
  assert.equal(connect.hidden, false);
  assert.equal(ui.get('#town-chatgpt-login').hidden, true);
  assert.equal(ui.document.activeElement, connect);
  await ui.chooseCloud('#settings-connect-btn','cancel');
  assert.equal(ui.document.activeElement, connect);
  assert.equal(ui.get('#inline-cloud-choice').hidden, true);
  assert.equal(ui.get('#inline-cloud-choice').afterRow, ui.get('#town-navigation'));
  assert.deepEqual(ui.apiCalls, ['local-mode']);
  assert.deepEqual(ui.opened, []);
  ui.switchView('town');
  assert.equal(connect.hidden, true);
  assert.equal(ui.get('#town-chatgpt-login').hidden, false);
});

test('chat and settings show the cloud choice inline and return focus on Cancel or Escape', async () => {
  const ui = screenFixture();
  await ui.get('#open-offline').click();
  const panel = ui.get('#inline-cloud-choice'), cancel = ui.get('#inline-cloud-choice-cancel');
  for (const [view, selector] of [
    ['chat','#chat-chatgpt-login'], ['settings','#settings-connect-btn'], ['settings','#login-btn'],
  ]) {
    ui.switchView(view);
    const source = ui.get(selector);
    source.focus();
    const pending = source.click();
    await Promise.resolve();
    assert.equal(panel.hidden, false);
    assert.equal(panel.afterRow, source.closest('.workspace-toolbar, .setting-buttons, #town-navigation'));
    assert.equal(source.getAttribute('aria-expanded'), 'true');
    assert.equal(ui.document.activeElement, cancel);
    assert.ok(!ui.get('#cloud-choice').open);
    await source.click();
    assert.equal(panel.hidden, false, 'a second press must leave the same choice open');
    if (view === 'chat') {
      const event = {key:'Escape', preventDefault(){ this.prevented = true; }, stopPropagation(){ this.stopped = true; }};
      panel.onkeydown(event);
      assert.ok(event.prevented && event.stopped);
    } else await cancel.click();
    await pending;
    assert.equal(panel.hidden, true);
    assert.equal(source.getAttribute('aria-expanded'), null);
    assert.equal(ui.document.activeElement, source);
    assert.deepEqual(source.lastScroll, {block:'nearest',inline:'nearest'});
  }
  assert.deepEqual(ui.apiCalls, ['local-mode']);
  assert.deepEqual(ui.opened, []);
});

test('leaving the current view or losing local mode dismisses the choice and invalidates its old accept action', async () => {
  const ui = screenFixture();
  await ui.get('#open-offline').click();
  const source = ui.get('#chat-chatgpt-login'), panel = ui.get('#inline-cloud-choice');
  const first = source.click(), acceptFirst = ui.get('#inline-cloud-choice-accept').onclick;
  ui.switchView('settings');
  await first;
  assert.equal(panel.hidden, true);
  assert.equal(ui.document.activeElement, ui.get('#settings-connect-btn'));
  assert.equal(source.lastScroll, undefined);

  const second = ui.get('#settings-connect-btn').click();
  await Promise.resolve();
  acceptFirst();
  assert.equal(panel.hidden, false);
  const acceptSecond = ui.get('#inline-cloud-choice-accept').onclick;
  ui.receive(loggedOut());
  await second;
  assert.equal(panel.hidden, true);
  acceptSecond();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(ui.apiCalls, ['local-mode']);
  assert.deepEqual(ui.opened, []);
});

test('consenting again in chat, village or settings opens the retained desktop sign-in exactly once', async () => {
  for (const [view,selector] of [
    ['chat','#chat-chatgpt-login'], ['town','#town-chatgpt-login'],
    ['settings','#settings-connect-btn'], ['settings','#login-btn'],
  ]) {
    const ui = screenFixture();
    const login = {loginId:'earlier',authUrl:authUrl(7)};
    ui.receive({...loggedOut(),login});
    assert.equal(ui.get('#settings-connect-btn').disabled,true);
    await ui.get('#open-offline').click();
    ui.switchView(view);
    assert.equal(ui.get('#settings-connect-btn').disabled,false);
    assert.equal(ui.get('#connect-login-options').hidden,true);
    assert.ok(!ui.get('#connect-login-link').href);
    await ui.chooseCloud(selector,'cancel');
    assert.deepEqual(ui.apiCalls,['local-mode']);
    assert.deepEqual(ui.opened,[]);
    await ui.chooseCloud(selector);
    ui.receive({...loggedOut(),login});
    assert.equal(ui.get('#connect-login-link').href,authUrl(7));
    assert.deepEqual(ui.apiCalls,['local-mode','connect']);
    assert.deepEqual(ui.opened,[authUrl(7)]);
  }
});

test('local pending sign-in preserves the work guard and rejects an unapproved URL', async () => {
  const ui = screenFixture();
  const login = {loginId:'earlier',authUrl:'https://example.org/invalid'};
  ui.receive({...localState(),login,projects:{activeCount:1}});
  await ui.get('#connect-settings').click();
  assert.equal(ui.get('#settings-connect-btn').disabled,true);
  ui.receive({...localState(),login});
  assert.equal(ui.get('#settings-connect-btn').disabled,false);
  await ui.chooseCloud('#settings-connect-btn');
  assert.deepEqual(ui.apiCalls,['connect']);
  assert.deepEqual(ui.opened,[]);
  assert.equal(ui.get('#connect-login-link').hidden,true);
});

test('local entry sets local execution mode before and during sign-in', async () => {
  for (const waiting of [false, true]) {
    const ui = screenFixture();
    if (waiting) await ui.chooseCloud();
    const calls = [...ui.apiCalls], launches = [...ui.opened];
    const offline = ui.get('#open-offline');
    assert.equal(offline.hidden,false);
    assert.equal(offline.disabled,false);
    await offline.click();
    assert.deepEqual(ui.apiCalls,[...calls,'local-mode']);
    assert.deepEqual(ui.opened,launches);
    assert.equal(ui.get('#workspace').hidden,false);
    assert.equal(ui.get('#connect-screen').hidden,true);
    assert.equal(ui.get('#connect-login-options').hidden,true);
    assert.ok(!ui.get('#connect-login-link').href);
  }
});
