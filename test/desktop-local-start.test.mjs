import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import {restoreDemoVisits} from '../public/resident-demo.js';
import {recordSampleVillageResult, sampleVillageAdventure} from '../public/adventure-sample.js';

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
    desktop:{isTauri:true}, demo:false, booting:true, connectionBusy:false, connectionRequested:false, offlineBrowsing:false,
    serverUnavailable:false, state:{executionMode:'local'}, chats:[], selected:null, drafts:{},
    connectionError:'', historyLoadError:'', history:{render() {}}, updateState() {}, chatText:text=>text,
    eventStream:null, EventSource:class extends EventTarget {},
    document:{getElementById:() => screen}, location:{search:''}, URLSearchParams,
    $: id => id === '#connect-screen' ? screen : {focus() {}},
    switchView(view, focus) { views.push(view); focus?.(); },
    townSection(section) { views.push(section); }, village:{focus() {}},
    select(id, view, focus) { views.push(view, id); focus(); },
    ...options,
  });
  let finish, fail;
  context.boot = () => new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  vm.runInContext(section('const nativeLocalStart =', '// The map and draft snapshots') +
    section('function backendError()', 'function updateConnectionScreen()') +
    section('function openOfflineWorkspace()', 'async function switchToLocal()') +
    section('function subscribeEvents()', 'onLocaleChange(() =>') +
    section('let pendingLocalStart =', 'void startApp();'), context);
  const ready = context.startApp();
  context.subscribeEvents();
  const receive=state=>context.eventStream.dispatchEvent(new MessageEvent('state',{data:JSON.stringify(state)}));
  return {context, views, loading, ready, finish, fail, receive};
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

test('native launch stays covered until the restored workspace or a recoverable error has rendered', async () => {
  for (const failed of [false, true]) {
    const events = [];
    const launch = startup({
      desktop: {isTauri: true, startupReady() {
        assert.equal(launch.context.booting, false);
        assert.equal(launch.loading.size, 0);
        events.push('ready');
      }},
      updateState() { events.push('render'); },
      chats: [{id:'first', messages:[]}],
    });
    assert.deepEqual(events, []);
    if (failed) launch.fail(Error('local storage failed')); else launch.finish();
    await launch.ready;
    assert.deepEqual(events.slice(-2), ['render', 'ready']);
    assert.equal(launch.context.connectionError, failed ? 'local storage failed' : '');
  }
});

test('the Tauri startup handoff waits for a paint and never hangs on a hidden window', async () => {
  const bridge = await readFile(new URL('../src-tauri/bridge.js', import.meta.url), 'utf8');
  for (const mode of ['visible', 'hidden', 'stalled']) {
    const frames = [], actions = [];
    let timeout;
    const window = {__TAURI__: {core: {invoke: async (_, {action}) => actions.push(action)}}};
    window.top = window;
    vm.runInNewContext(bridge, {
      location: new URL('http://127.0.0.1:12345/?desktop=1'), window, document:{hidden:mode === 'hidden'},
      __CHAT_UI_PLATFORM__:'darwin', __CHAT_UI_VERSION__:'test', __CHAT_UI_PRACTICE__:false,
      requestAnimationFrame: cb => frames.push(cb),
      setTimeout(cb) {timeout = cb; return 1;}, clearTimeout() {},
    });
    assert.deepEqual(actions, []);
    window.desktop.startupReady();
    if (mode === 'visible') {
      frames.shift()();
      assert.deepEqual(actions, []);
      frames.shift()();
    } else if (mode === 'stalled') {
      timeout();
      while (frames.length) frames.shift()();
    }
    assert.deepEqual(actions, ['startupReady']);
    timeout();
    assert.deepEqual(actions, ['startupReady']);
  }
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

test('returning from a sample reopens the originating personal view after hydration', async () => {
  for(const [destination, expected] of [['chat',['chat','saved']],['village',['town','town']]]){
    const launch=startup({location:{search:'?view='+destination},selected:'saved',chats:[{id:'saved'}],drafts:{saved:'unfinished'}});
    assert.deepEqual(launch.views,[]);
    launch.finish();await launch.ready;
    assert.deepEqual(launch.views,expected);
    assert.equal(launch.context.drafts.saved,'unfinished');
    assert.equal(launch.context.offlineBrowsing,true);
  }
  const unknown=startup({desktop:null,location:{search:'?view=https://example.org/'}});
  unknown.finish();await unknown.ready;assert.deepEqual(unknown.views,[]);
});

test('only the explicit personal chat return requests native editor focus',()=>{
  for(const [search,view,requests] of [['','chat',0],['?view=chat','chat',1],['?view=village','village',0]]){
    let calls=0;
    const context=vm.createContext({
      state:{executionMode:'local'},serverUnavailable:false,offlineBrowsing:false,
      connectionRequested:false,connectionBusy:false,connectionError:'',location:{search},
      desktop:{focusReturnedChat(){}},focusReturnedChat(){calls++;},openOfflineWorkspace(){},updateState(){},switchView(){},
    });
    vm.runInContext(section('function openInitialView(destination)', 'async function startApp()'),context);
    context.openInitialView(view);
    assert.equal(calls,requests);
  }
});

test('native focus restoration preserves the caret and respects a later user focus change',async()=>{
  for(const result of ['focused','denied','moved','background','differentChat']){
    const events=[], doc={body:{},hidden:false,hasFocus:()=>false};
    const prompt={selectionStart:2,selectionEnd:7,selectionDirection:'backward',closest:()=>null,
      blur(){events.push('blur');doc.activeElement=doc.body;},
      focus(){events.push('focus');doc.activeElement=prompt;},
      setSelectionRange(...range){events.push(range);}
    };
    doc.activeElement=prompt;
    let resolve;
    const context=vm.createContext({document:doc,view:'chat',selected:'saved',$:()=>prompt,
      desktop:{focusReturnedChat:()=>new Promise(done=>{resolve=done;})}});
    vm.runInContext(section('async function focusReturnedChat()', 'function openInitialView(destination)'),context);
    const finished=context.focusReturnedChat();
    if(result==='moved')doc.activeElement={};
    if(result==='background')doc.hidden=true;
    if(result==='differentChat')context.selected='other';
    resolve(result!=='denied');await finished;
    assert.deepEqual(events,result==='focused'?['blur','focus',[2,7,'backward']]:[]);
  }
});

test('a healthy state resumes the hydrated local startup view once after an interrupted event stream', async () => {
  for (const [search,expected] of [['',['chat','saved']],['?view=chat',['chat','saved']],['?view=village',['town','town']]]) {
    const launch=startup({location:{search},selected:'saved',chats:[{id:'saved'}],drafts:{saved:'unfinished'}});
    launch.context.eventStream.onerror();
    assert.equal(launch.context.state.error,undefined);
    launch.finish();await launch.ready;
    assert.deepEqual(launch.views,[]);
    launch.receive({executionMode:'local'});
    launch.receive({executionMode:'local'});
    assert.deepEqual(launch.views,expected);
    assert.equal(launch.context.drafts.saved,'unfinished');
  }
});

test('stream recovery respects a failed boot, authentication, backend errors and intervening choices', async () => {
  const local={executionMode:'local'};
  for (const {initial=local,received=local,intervening={},failed=false} of [
    {failed:true}, {initial:{...local,error:'invalid session'}}, {received:{...local,error:'backend error'}},
    {received:{executionMode:'online',login:{loginId:'active'}}}, {intervening:{offlineBrowsing:true}},
    {intervening:{connectionRequested:true}}, {intervening:{connectionBusy:true}},
  ]) {
    const launch=startup({state:{...initial},location:{search:'?view=village'}});
    launch.context.eventStream.onerror();
    if(failed)launch.fail(Error('history request failed'));else launch.finish();
    await launch.ready;
    Object.assign(launch.context,intervening);
    launch.receive(received);
    launch.receive(local);
    assert.deepEqual(launch.views,[]);
  }
});

test('reconnecting during an explicit cloud choice keeps that choice and its cancellation in control',async()=>{
  let decide;
  const launch=startup({connectionReadiness:null,confirmCloudAction:()=>new Promise(resolve=>{decide=resolve;}),api:assert.fail});
  vm.runInContext(section('async function connect(login', 'function applyMotion()'),launch.context);
  launch.context.eventStream.onerror();
  launch.finish();await launch.ready;
  const choice=launch.context.connect();
  launch.receive({executionMode:'local'});
  assert.deepEqual(launch.views,[]);
  decide(false);await choice;
  launch.receive({executionMode:'local'});
  assert.deepEqual(launch.views,[]);
  assert.equal(launch.context.connectionRequested,false);
});

for(const desktop of [false,true]){
  test('opening a sample saves personal changes and '+(desktop?'replaces desktop history':'preserves browser Back'), async () => {
    for(const from of ['chat','village']){
      const events=[];
      let saved;
      const context=vm.createContext({
        demo:false,desktop,village:{saveView:()=>events.push('saveCamera')},
        desktopDrafts:{flush:()=>new Promise(resolve=>{saved=resolve;})},mapStorage:{flush(){events.push('map');},resume(){events.push('resume');}},
        location:{assign:url=>events.push(['assign',url]),replace:url=>events.push(['replace',url])},toast:assert.fail,
      });
      vm.runInContext(section('async function openVillageSample(', 'function openOfflineWorkspace()'),context);
      const leaving=context.openVillageSample(from);
      assert.deepEqual(events,from==='chat'?['map']:['saveCamera','map']);
      saved();await leaving;
      assert.deepEqual(events.slice(-2),['resume',[desktop?'replace':'assign','/?demo=1&village=sample&returnTo='+from]]);
    }
  });
}

test('a village sample uses only its fixtures while the media demo restores demo attachments', async () => {
  for(const villageSample of [true,false]){
    const calls=[],hydrated=[];
    const context=vm.createContext({
      demo:true,villageSample,birthSample:false,desktop:null,URLSearchParams,location:{search:villageSample?'?demo=1&village=sample':'?demo=1'},structuredClone,
      setText(){},syncDraftRole(){},recoverScopedSends(){},persist(){},toast:assert.fail,todoView:{demoSnapshot:()=>({})},villageDemoChats:()=>[{id:'sample-resident',messages:[]}],nameDemoChats:chats=>chats,
      restoreDemoVisits,localStorage:{length:1,key:()=>'chat-ui-village-demo-note:fixture',getItem:()=>JSON.stringify({id:'sample-resident',user:{id:'fixture',role:'user',text:'青い鈴'},reply:{role:'assistant',text:'伝言を保存'}})},
      adventure:{demoSnapshot:()=>sampleVillageAdventure({startedAt:1,acceptedAt:2,locale:'ja'},context.chats[0])},
      recordSampleVillageResult,
      fetch:async url=>{calls.push(url);return {ok:true,json:async()=>({media:{},attachmentDrafts:[{conversationId:'demo1'},{conversationId:'personal'}]})};},
      attachments:{hydrate:items=>hydrated.push(...items)},projectSample:false,subagentSample:false,
      selected:null,drafts:{},$:()=>({}),updateState(){},renderChats(){},switchView(){},
    });
    vm.runInContext(section('async function boot() {','function subscribeEvents()'),context);
    await context.boot();
    assert.deepEqual(calls,villageSample?[]:['/api/state']);
    assert.deepEqual(hydrated.map(item=>item.conversationId),villageSample?[]:['demo1']);
    assert.equal(context.chats.some(item=>item.id==='sample-resident'),villageSample);
    if(villageSample)assert.equal(context.chats.find(chat=>chat.id==='sample-resident').messages[0].text,'青い鈴');
    assert.equal(context.chats[0].messages.at(-1).text,context.state.adventure.journal[0].output);
  }
});
