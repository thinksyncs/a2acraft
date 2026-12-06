import {chatText} from '../public/i18n-chat.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {createUiStateStore} from '../electron/ui-state-store.mjs';
import {createDraftPersistence,mergeRecoveredDrafts} from '../public/draft-persistence.js';
import {recoverSendDrafts} from '../public/send-delivery.js';
import {createVillageDrafts} from '../public/village-drafts.js';

const snapshot=drafts=>({drafts,sendRequests:{},selected:'chat',layout:1,motion:'system'});

test('corrupt JSON or invalid saved draft state remains byte-for-byte unchanged through save and close',async()=>{
  for(const original of ['{"drafts":{"chat":"keep this"}',JSON.stringify({...snapshot({chat:'keep this'}),layout:99})]){
    let bytes=original,writes=0;
    const store=createUiStateStore({read:async()=>bytes,write:async value=>{writes++;bytes=value;}});
    await store.load();assert.match((await store.read()).loadError,/元のデータを保護/);
    await assert.rejects(store.save(snapshot({chat:'new draft'})),/元のデータを保護/);
    await assert.rejects(store.flush(),/元のデータを保護/);
    assert.equal(writes,0);assert.equal(bytes,original);
  }
});

test('permission and I/O read errors block replacement; only a missing file permits initial save',async()=>{
  for(const code of ['EACCES','EIO']){
    let writes=0;
    const store=createUiStateStore({read:async()=>{throw Object.assign(Error('unreadable'),{code});},write:async()=>{writes++;}});
    assert.ok((await store.read()).loadError);
    await assert.rejects(store.save(snapshot({chat:'new'})));await assert.rejects(store.flush());assert.equal(writes,0);
  }
  let saved;
  const fresh=createUiStateStore({read:async()=>{throw Object.assign(Error('missing'),{code:'ENOENT'});},write:async value=>{saved=JSON.parse(value);}});
  assert.equal((await fresh.read()).layout,1);await fresh.save(snapshot({chat:'new'}));assert.equal(saved.drafts.chat,'new');
});

test('an explicit reread after file repair recovers saved data without writing over it',async()=>{
  let bytes='{invalid',writes=0;
  const store=createUiStateStore({read:async()=>bytes,write:async value=>{writes++;bytes=value;}});
  assert.ok((await store.read()).loadError);
  bytes=JSON.stringify(snapshot({chat:'saved text',other:'another saved draft'}));const repaired=bytes;
  const recovered=await store.read();assert.equal(recovered.loadError,undefined);assert.equal(recovered.drafts.chat,'saved text');
  assert.equal(writes,0);assert.equal(bytes,repaired);
  await store.save(mergeRecoveredDrafts(recovered,snapshot({chat:'new text'})));
  assert.equal(JSON.parse(bytes).drafts.chat,'saved text\n\nnew text');assert.equal(JSON.parse(bytes).drafts.other,'another saved draft');
});

test('a failed disk write retains the latest in-memory draft instead of rereading older disk state',async()=>{
  let fail=true;const old=JSON.stringify(snapshot({chat:'old'}));let bytes=old;
  const store=createUiStateStore({read:async()=>bytes,write:async value=>{if(fail)throw Error('Disk full');bytes=value;}});
  await store.load();await assert.rejects(store.save(snapshot({chat:'latest'})),/Disk full/);
  assert.equal((await store.read()).drafts.chat,'latest');assert.equal(bytes,old);
  fail=false;await store.flush();assert.equal(JSON.parse(bytes).drafts.chat,'latest');
});

test('draft recovery combines saved and current drafts without duplicating or dropping either',()=>{
  const saved=snapshot({chat:'saved',other:'other'}),current=snapshot({chat:'new',empty:''});
  const merged=mergeRecoveredDrafts(saved,current);
  assert.deepEqual(merged.drafts,{chat:'saved\n\nnew',other:'other'});
  assert.deepEqual(mergeRecoveredDrafts(saved,merged).drafts,merged.drafts);
});

function installDraftScope(context,source){
  Object.assign(context,{
    createVillageDrafts,draftShelf:createVillageDrafts(),draftRole:null,hasDraftShelf:false,hasScopedSends:false,
    demo:false,villageSample:false,readingOwner:null,groupSelections:new Map(),readingPlaces:new Map(),
    storeKey:'fixture',localStorage:{getItem:()=>null},village:{getControlledSquadId:()=>'home'},
    chatController:()=>context.actorId?{conversationId:context.actorId}:null
  });
  for(const [first,next] of [
    ['function draftOwner()', 'function rememberReading()'],
    ['function expandedDrafts(', 'async function retryDesktopDrafts()']
  ]){
    const start=source.indexOf(first),end=source.indexOf(next,start);assert.ok(start>=0&&end>start);
    vm.runInContext(source.slice(start,end),context);
  }
}

async function bootFixture(getUiState,{actorId='',account=null,messages=[]}={}){
  const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const start=source.indexOf('async function boot() {'),end=source.indexOf('\nfunction subscribeEvents()',start);assert.ok(start>=0&&end>start);
  const prompt={value:''},errors=[],calls=[];
  const context=vm.createContext({chatText,
    desktop:{getUiState},initialUiState:Promise.resolve().then(getUiState).catch(error=>({loadError:error.message})),
    actorId,desktopDraftReadError:null,showDraftSaveError:error=>errors.push(error.message),
    drafts:{chat:'local buffer'},sendRequests:{},selected:'chat',layout:1,motionPreference:'system',applyMotion(){},
    subscribeEvents(){calls.push('subscribe');},fetch:async()=>{calls.push('history');return {ok:true,json:async()=>({account,conversations:[{id:'chat',messages}],attachmentDrafts:[]})};},
    state:{},chats:[],contextBoard:[],attachments:{hydrate(){}},recoverSendDrafts,persist(){calls.push('persist');},
    historyLoaded:false,historyLoadError:'',projectSample:false,subagentSample:false,birthSample:false,
    $:()=>prompt,updateState(){},renderChats(){calls.push('render');}
  });
  installDraftScope(context,source);
  vm.runInContext(source.slice(start,end),context);await context.boot();
  return {context,prompt,errors,calls};
}

test('actual boot continues loading conversation history when saved drafts cannot be read',async()=>{
  for(const getUiState of [async()=>({...snapshot({}),loadError:'Protected draft file'}),async()=>{throw Error('IPC read failed');}]){
    const f=await bootFixture(getUiState);
    assert.equal(f.context.historyLoaded,true);assert.equal(f.context.chats[0].id,'chat');
    assert.equal(f.context.drafts.chat,'local buffer');assert.equal(f.prompt.value,'local buffer');
    assert.ok(f.context.desktopDraftReadError);assert.equal(f.errors.length,1);assert.ok(f.calls.includes('history'));assert.ok(f.calls.includes('render'));
  }
});

test('reopening the native draft store recovers the correct author’s text and delivery receipt for a shared recipient',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'a2acraft-native-drafts-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const file=path.join(directory,'ui-state.json');
  const openStore=()=>createUiStateStore({read:()=>readFile(file,'utf8'),write:value=>writeFile(file,value)});
  const leader={owner:'a@example.test',actorId:'leader',squadId:'home'};
  const scout={...leader,actorId:'scout'},otherAccount={...scout,owner:'b@example.test'};
  const saved=snapshot({chat:'sent by leader\n\nnext from leader'});
  saved.villageDrafts=[
    {...leader,conversationId:'chat',text:null},
    {...scout,conversationId:'chat',text:'next from scout'},
    {...otherAccount,conversationId:'chat',text:'another account'}
  ];
  const requestId='first-request';
  saved.sendRequests={chat:{requestId,fingerprint:JSON.stringify({text:'sent by leader',draftRole:leader}),restoredDraft:saved.drafts.chat}};
  const scoutSend={requestId:'scout-request',fingerprint:JSON.stringify({text:'unacknowledged from scout',draftRole:scout})};
  saved.villageSends=[
    {...leader,conversationId:'chat',request:null},
    {...scout,conversationId:'chat',request:scoutSend}
  ];
  await openStore().save(saved);
  const f=await bootFixture(()=>openStore().read(),{actorId:'scout',account:{email:leader.owner},messages:[{role:'user',delivery:{requestId}}]});
  assert.deepEqual(f.errors,[]);
  assert.equal(f.prompt.value,'unacknowledged from scout\n\nnext from scout');
  assert.equal(f.context.sendRequests.chat.requestId,scoutSend.requestId);
  f.context.actorId='leader';f.context.syncDraftRole();
  assert.equal(f.prompt.value,'next from leader');
  assert.equal(f.context.sendRequests.chat,undefined);
  f.context.actorId='scout';f.context.state.account={email:otherAccount.owner};f.context.syncDraftRole();
  assert.equal(f.prompt.value,'another account');
  f.context.state.account={email:'fresh@example.test'};f.context.syncDraftRole();
  assert.equal(f.prompt.value,'');
});

test('older pending records with an author fingerprint recover into that role when another role opens the app',async()=>{
  const leader={owner:'a@example.test',actorId:'leader',squadId:'home'};
  const saved=snapshot({});
  saved.sendRequests.chat={requestId:'original-request',fingerprint:JSON.stringify({text:'from leader',draftRole:leader})};
  const f=await bootFixture(async()=>saved,{actorId:'scout',account:{email:leader.owner}});
  assert.equal(f.prompt.value,'');assert.equal(f.context.sendRequests.chat,undefined);
  f.context.actorId='leader';f.context.syncDraftRole();
  assert.equal(f.prompt.value,'from leader');assert.equal(f.context.sendRequests.chat.requestId,'original-request');
});

test('repairing an older native snapshot after startup routes pending text to its original author',async()=>{
  const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const leader={owner:'a@example.test',actorId:'leader',squadId:'home'};
  for(const villageDrafts of [undefined,[]]){
    let bytes='{broken';
    const store=createUiStateStore({read:async()=>bytes,write:async value=>{bytes=value;}});
    const {context,prompt,errors}=await bootFixture(()=>store.read(),{actorId:'scout',account:{email:leader.owner}});
    assert.ok(context.desktopDraftReadError);assert.equal(errors.length,1);
    const saved=snapshot({});
    saved.villageDrafts=villageDrafts;
    saved.sendRequests.chat={requestId:'leader-request',fingerprint:JSON.stringify({text:'from leader',draftRole:leader})};
    bytes=JSON.stringify(saved);
    Object.assign(context,{
      desktopDraftReloading:false,desktopDrafts:createDraftPersistence({write:value=>store.save(value)}),
      document:{body:{inert:false},activeElement:null},draftSaveRetry:null,mergeRecoveredDrafts
    });
    const start=source.indexOf('async function retryDesktopDrafts(){'),end=source.indexOf('\nlet closeFocus=',start);
    vm.runInContext(source.slice(start,end),context);await context.retryDesktopDrafts();
    assert.equal(context.desktopDraftReadError,null);assert.equal(errors.length,1);
    assert.equal(prompt.value,'local buffer');assert.equal(context.sendRequests.chat,undefined);
    context.actorId='leader';context.syncDraftRole();
    assert.equal(prompt.value,'from leader');assert.equal(context.sendRequests.chat.requestId,'leader-request');
  }
});

test('actual read-retry preserves new typing, merges repaired drafts, and only then resumes saving',async()=>{
  const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const start=source.indexOf('async function retryDesktopDrafts(){'),end=source.indexOf('\nlet closeFocus=',start);assert.ok(start>=0&&end>start);
  let bytes='{broken',writes=0;
  const store=createUiStateStore({read:async()=>bytes,write:async value=>{bytes=value;writes++;}});await store.load();
  const prompt={value:'new typing'},errors=[];let context;
  const writer=createDraftPersistence({write:async value=>{if(context.desktopDraftReadError)throw context.desktopDraftReadError;return store.save(value);}});
  context=vm.createContext({chatText,
    desktopDraftReadError:Error('Protected draft file'),desktopDraftReloading:false,desktopDrafts:writer,
    desktop:{getUiState:()=>store.read()},draftSaveRetry:{},document:{body:{inert:false},activeElement:{focus(){}}},
    drafts:{chat:'new typing'},sendRequests:{},chats:[{id:'chat',messages:[]}],state:{},historyLoaded:true,selected:'chat',layout:1,motionPreference:'system',
    recoverSendDrafts,mergeRecoveredDrafts,$:()=>prompt,renderChats(){},showDraftSaveError:error=>errors.push(error.message),
    persist(){writer.persist(snapshot(context.drafts));}
  });
  installDraftScope(context,source);
  vm.runInContext(source.slice(start,end),context);
  await context.retryDesktopDrafts();assert.equal(writes,0);assert.equal(bytes,'{broken');assert.equal(context.document.body.inert,false);
  bytes=JSON.stringify(snapshot({chat:'saved typing',other:'saved other'}));
  await context.retryDesktopDrafts();
  assert.equal(context.desktopDraftReadError,null);assert.equal(prompt.value,'saved typing\n\nnew typing');
  assert.equal(JSON.parse(bytes).drafts.chat,prompt.value);assert.equal(JSON.parse(bytes).drafts.other,'saved other');
  assert.equal(context.document.body.inert,false);assert.equal(errors.length,1);assert.equal(writes,1);
});
