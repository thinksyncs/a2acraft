import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
function section(first, next) {
  const start = source.indexOf(first);
  const end = source.indexOf(next, start);
  assert.ok(start >= 0 && end > start);
  return source.slice(start, end);
}

function startup(options = {}) {
  const views = [];
  const loading = new Set();
  const screen = {setAttribute: name => loading.add(name), removeAttribute: name => loading.delete(name)};
  const context = vm.createContext({
    desktop:{isTauri:true}, demo:false, booting:true, connectionBusy:false, offlineBrowsing:false,
    serverUnavailable:false, state:{executionMode:'local'}, chats:[], selected:null, drafts:{},
    connectionError:'', historyLoadError:'', history:{render() {}}, updateState() {},
    document:{getElementById:() => screen},
    $: id => id === '#connect-screen' ? screen : {focus() {}},
    switchView(view, focus) { views.push(view); focus?.(); },
    townSection(section) { views.push(section); }, village:{focus() {}},
    select(id, view, focus) { views.push(view, id); focus(); },
    ...options,
  });
  let finish, fail;
  context.boot = () => new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  vm.runInContext(section('const nativeLocalStart =', '// The map and draft snapshots') +
    section('function openOfflineWorkspace()', 'async function switchToLocal()') +
    section('async function startApp()', 'void startApp();'), context);
  const ready = context.startApp();
  return {context, views, loading, ready, finish, fail};
}

test('fresh native startup opens the hydrated initial local chat without sign-in', async () => {
  const launch = startup({chats:[{id:'first',messages:[]}]});
  assert.deepEqual(launch.views, []);
  assert.ok(launch.loading.has('data-booting'));
  launch.finish();
  await launch.ready;
  assert.deepEqual(launch.views, ['chat', 'first']);
  assert.equal(launch.context.offlineBrowsing, true);
  assert.equal(launch.context.booting, false);
  assert.equal(launch.loading.size, 0);
});

test('local native startup restores the selected conversation or draft', async () => {
  for (const [draft, messages] of [['saved text', []], ['', [{role:'user', text:'saved message'}]]]) {
    const launch = startup({selected:'saved', chats:[{id:'first',messages:[]},{id:'saved',messages}], drafts:{saved:draft}});
    launch.finish();
    await launch.ready;
    assert.deepEqual(launch.views, ['chat', 'saved']);
    assert.equal(launch.context.drafts.saved, draft);
  }
});

test('active native authentication, backend errors and other launch modes retain their entry flow', async () => {
  for (const options of [
    {state:{executionMode:'online', login:{loginId:'in-progress'}}},
    {state:{executionMode:'online', connected:true}}, {state:{executionMode:'local',error:'backend failed'}},
    {serverUnavailable:true}, {desktop:null}, {desktop:{practice:true}}, {demo:true},
  ]) {
    const launch = startup(options);
    if (options.desktop === null || options.demo || options.desktop?.practice) assert.equal(launch.loading.size, 0);
    launch.finish();
    await launch.ready;
    assert.equal(launch.context.offlineBrowsing, false);
    assert.deepEqual(launch.views, []);
    assert.equal(launch.loading.size, 0);
  }
  const failure = startup();
  failure.fail(Error('Could not load the local state'));
  await failure.ready;
  assert.equal(failure.context.connectionError, 'Could not load the local state');
  assert.equal(failure.loading.size, 0);
  assert.deepEqual(failure.views, []);
});
