import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
const start=source.indexOf('function openOfflineWorkspace() {');
const end=source.indexOf("\nasync function switchToLocal(",start);
assert.ok(start>=0&&end>start);

function fixture(values={}){
  const calls=[],prompt={focus(){calls.push('focus-draft');}};
  const context=vm.createContext({
    booting:false,connectionBusy:false,offlineBrowsing:false,chats:[],selected:null,drafts:{},...values,
    $:selector=>{assert.equal(selector,'#prompt');return prompt;},
    updateState(){calls.push('show-workspace');},
    select(id,view,focus){calls.push({chat:id,view});focus();},
    switchView(view,focus){calls.push({view});focus?.();},
    townSection(section){calls.push({section});},village:{focus(){calls.push('focus-map');}},
    connect(){assert.fail('Offline entry must not connect');},api(){assert.fail('Offline entry must not dispatch work');}
  });
  vm.runInContext(source.slice(start,end),context);
  context.openOfflineWorkspace();
  return {context,calls};
}

test('offline entry restores the selected draft or conversation without connecting',()=>{
  for(const saved of [{messages:[],draft:'saved draft'},{messages:[{role:'user',text:'saved message'}],draft:''}]){
    const f=fixture({chats:[{id:'first',messages:[]},{id:'last',messages:saved.messages}],selected:'last',drafts:{last:saved.draft}});
    assert.equal(f.context.offlineBrowsing,true);
    assert.deepEqual(f.calls,['show-workspace',{chat:'last',view:'chat'},'focus-draft']);
    assert.equal(f.context.drafts.last,saved.draft);
  }
});

test('offline entry opens one chat on first use and stays in chat if the saved selection is missing',()=>{
  for (const selected of ['main','removed']) {
    const f=fixture({chats:[{id:'main',messages:[]}],selected});
    assert.deepEqual(f.calls,['show-workspace',{chat:'main',view:'chat'},'focus-draft']);
  }
  assert.deepEqual(fixture({chats:[]}).calls,['show-workspace',{view:'chat'}]);
});

test('offline entry waits for loading or an active connection attempt to finish',()=>{
  for(const values of [{booting:true},{connectionBusy:true}]){
    const f=fixture(values);assert.equal(f.context.offlineBrowsing,false);assert.deepEqual(f.calls,[]);
  }
});

test('cloud connection requires a positive choice before making a request',async()=>{
  const first=source.indexOf('async function connect(');
  const last=source.indexOf('function applyMotion()',first);
  assert.ok(first>0&&last>first);
  let accept=false;const calls=[], consentSources=[];
  const context=vm.createContext({
    demo:false,booting:false,connectionBusy:false,connectionReadiness:null,offlineBrowsing:true,
    connectionRequested:false,connectionError:'',serverUnavailable:false,chatText:text=>text,
    state:{executionMode:'local'}, updateState(){},subscribeEvents(){},
    confirmCloudAction:async(_title,_detail,_action,source)=>{consentSources.push(source);return accept;},
    api:async(route,payload)=>{calls.push([route,payload.allowCloud]);return {executionMode:'online',account:{type:'chatgpt'}};}
  });
  vm.runInContext(source.slice(first,last),context);
  await context.connect();assert.deepEqual(calls,[]);assert.equal(context.offlineBrowsing,true);
  const button={};
  accept=true;await context.connect(false,button);assert.deepEqual(calls,[['connect',true]]);
  await context.connect();assert.deepEqual(calls,[['connect',true],['connect',false]]);
  assert.deepEqual(consentSources,[null,button]);
});
