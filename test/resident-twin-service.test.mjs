import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {ResidentTwinService} from '../resident-twin-service.mjs';
import {localMessages} from '../local-inference.mjs';
import {moduleFixture} from './modules-fixture.mjs';

const sample=(id,message)=>[
 {type:'session_meta',payload:{id,name:id}},
 {type:'event_msg',payload:{type:'user_message',message}}
].map(JSON.stringify).join('\n');

async function bornWithoutRunning(f){
 for(let i=0;i<300;i++){
  const state=await f.state();
  if(state.conversations.some(chat=>chat.residentTwin))return state;
  await delay(100);
 }
 assert.fail('Expected an automatic resident conversation');
}

test('two new village chats produce one local child with no configuration or manual run',async t=>{
 const f=await moduleFixture(t);
 const ids=[];
 for(const [title,text] of [['通勤','路面電車の時刻表を見て、通勤の乗り換えを決めます。'],['旅日記','美術館へ行くため、路面電車の時刻表から出発時刻を調べます。']]){
  const chat=(await f.post('conversations',{title,locale:'en'})).body;
  ids.push(chat.id);
  assert.equal((await f.post('send',{id:chat.id,text,model:'fixture-model'})).status,200);
  await f.until(s=>s.conversations.some(row=>row.id===chat.id&&row.status==='completed'));
 }
 const village=await bornWithoutRunning(f);
 const child=village.conversations.find(c=>c.residentTwin);
 assert.deepEqual(new Set(child.residentTwin.sourceIds),new Set(ids));
 assert.match(child.title,/Next question/i);
 assert.match(child.characterName,/^[A-Za-z ]+$/);
 assert.equal(village.residentTwin.sourceMode,'automatic');
 assert.equal(village.residentTwin.enabled,true);
 assert.ok(ids.every(id=>village.residentTwin.sourceIds.includes(id)));
 assert.ok(!village.residentTwin.sourceIds.includes(child.id));
 assert.equal((await f.post('resident-twin/run')).body.chatId,null);
 assert.equal((await f.log()).filter(call=>call.method==='turn/start').length,2);
});

test('automatic participation can pause and resume an empty village, and old selections survive reload',async t=>{
 const directory=await mkdtemp(path.join(tmpdir(),'a2a-twin-defaults-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const chats=[],file=path.join(directory,'resident-twin.json');
 const open=()=>new ResidentTwinService({directory,getChats:()=>chats,canRun:()=>true,onChange:()=>{}}).load();
 const fresh=await open();
 assert.deepEqual(fresh.public().sourceIds,[]);
 await fresh.configure({enabled:false,sourceMode:'automatic',sourceIds:[]});
 await fresh.close();
 const restored=await open(); assert.equal(restored.public().enabled,false);
 await restored.configure({enabled:true,sourceMode:'automatic',sourceIds:[]});
 chats.push({id:'one'},{id:'two'},{id:'project',project:{}},{id:'archive',migration:{}},{id:'born',residentTwin:{}});
 assert.deepEqual(restored.public().sourceIds,['one','two']);
 await restored.close();
 for(const enabled of [false,true]){
  await writeFile(file,JSON.stringify({version:1,revision:3,enabled,sourceIds:['one','archive'],locale:'en'}));
  const old=await open();
  assert.equal(old.public().enabled,enabled);
  assert.equal(old.public().sourceMode,'selected');
  assert.deepEqual(old.public().sourceIds,['one','archive']);
  await old.close();
 }
 await writeFile(file,'{broken');
 const damaged=await open();
 assert.equal(damaged.public().enabled,false);
 await damaged.configure({enabled:true,sourceMode:'automatic',sourceIds:[]});
 assert.equal(damaged.public().enabled,true);
 await damaged.close();
});

test('participating residents start a durable local chat automatically, with a separate cloud consent boundary',async t=>{
 const f=await moduleFixture(t);
 await f.post('local-mode');
 const originals=(await f.post('history/codex/file',{name:'sample.jsonl',text:[
  sample('sales','Invoice rounding at the row level can affect invoice totals.'),
  sample('audit','Invoice rounding rules differ for refunded rows.'),
  sample('private','Invoice rounding needs the secret project CANARYBIRD.')
 ].join('\n')})).body.conversations;
 assert.equal(originals.length,3);
 const ids=originals.slice(0,2).map(c=>c.id);
 const initial=(await f.state()).residentTwin;
 assert.equal(initial.enabled,true);
 assert.equal(initial.sourceMode,'automatic');
 assert.ok(originals.every(chat=>!initial.sourceIds.includes(chat.id)));
 assert.equal((await f.post('resident-twin/run')).body.chatId,null);
 assert.equal((await f.post('resident-twin/configure',{enabled:true,sourceIds:[ids[0]]})).status,400);
 const settings=(await f.post('resident-twin/configure',{enabled:true,sourceIds:ids,locale:'en'})).body;
 assert.deepEqual(settings.sourceIds,ids);assert.equal(settings.enabled,true);
 // No map, SSE subscription, nearby avatars or manual run call.
 const child=(await bornWithoutRunning(f)).conversations.find(chat=>chat.residentTwin);
 assert.ok(child,'automatic encounter should become a normal saved conversation');
 assert.deepEqual(new Set(child.residentTwin.sourceIds),new Set(ids));
 assert.deepEqual(new Set(child.residentTwin.sources.map(s=>s.messageId)),new Set(originals.slice(0,2).map(c=>c.messages[0].id)));
 assert.equal(child.messages.length,3);
 assert.deepEqual(new Set(child.messages.map(m=>m.residentSpeaker.id)),new Set(ids));
 assert.ok(child.messages.every(m=>m.role==='assistant'&&m.origin==='resident-twin'&&m.text));
 assert.equal(child.messages.at(-1).text,child.residentTwin.question);
 assert.ok(child.messages.at(-1).residentQuestion);assert.ok(child.chatGroup.id);
 const births=value=>value.items.filter(item=>item.type==='chat.born');
 const [report]=births((await f.post('inbox')).body);
 assert.equal(report.title,child.title);assert.equal(report.occurredAt,child.residentTwin.createdAt);
 assert.deepEqual(report.source,{type:'chat',conversationId:child.id});assert.equal(report.readAt,null);
 assert.doesNotMatch(JSON.stringify(child),/CANARYBIRD/);
 assert.equal(child.migration.shareApproved,false);
 const context=localMessages(child,'Continue');
 for(const entry of child.messages)assert.ok(context.some(row=>row.content===entry.residentSpeaker.name+': '+entry.text));
 assert.deepEqual((await f.state()).conversations.filter(c=>originals.some(o=>o.id===c.id)),originals);
 const concurrent=await Promise.all([f.post('resident-twin/run'),f.post('resident-twin/run')]);
 assert.ok(concurrent.every(res=>res.body.chatId===null));
 assert.equal((await f.post('resident-twin/configure',{enabled:true,sourceIds:[ids[0],child.id]})).status,400);
 await f.restart({connect:false});
 const restored=await f.state();
 assert.equal(restored.residentTwin.lastChatId,child.id);
 assert.deepEqual(restored.conversations.find(row=>row.id===child.id),child);
 assert.deepEqual(restored.conversations.filter(row=>row.residentTwin).map(c=>c.id),[child.id]);
 assert.deepEqual(births(restored.inbox),[report]);
 const [read]=births((await f.post('inbox/read',{id:report.id})).body);
 assert.ok(Number.isFinite(read.readAt));
 assert.deepEqual(births((await f.post('inbox')).body),[read]);
 assert.equal((await f.post('resident-twin/run')).body.chatId,null);
 assert.equal((await f.log()).filter(entry=>entry.method==='turn/start').length,0);
 await f.post('connect',{allowCloud:true});
 const turn={id:child.id,model:'fixture-model',text:'Summarize the new conversation.'};
 assert.equal((await f.post('send',turn)).status,400);
 assert.equal((await f.log()).filter(entry=>entry.method==='turn/start').length,0);
 assert.equal((await f.post('send',{...turn,allowImportedContext:true,importedContextVersion:child.migration.sourceDigest})).status,200);
 await f.until(s=>s.conversations.find(c=>c.id===child.id)?.status==='completed');
 const remote=(await f.log()).filter(entry=>entry.method==='turn/start');
 assert.equal(remote.length,1);assert.match(JSON.stringify(remote),/Invoice|invoice/);assert.doesNotMatch(JSON.stringify(remote),/CANARYBIRD/);
});

test('revoking participation aborts in-flight generation and suppresses late callbacks',async t=>{
 const directory=await mkdtemp(path.join(tmpdir(),'a2a-resident-twin-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const sourceIds=['a','b'],chats=sourceIds.map(id=>({id})),pair={sourceIds,key:'key',signature:'version'};
 let entered,release,calls=0;const started=new Promise(resolve=>{entered=resolve;});
 const service=await new ResidentTwinService({directory,getChats:()=>chats,onChange:()=>{},canRun:()=>true,
  findPair:()=>pair,generate:async()=>{entered();await new Promise(resolve=>{release=resolve;});return {};},
  persist:async()=>{calls++;return 'child';}}).load();
 await service.configure({enabled:true,sourceIds});
 const first=service.run(),second=service.run();await started;
 assert.equal(service.public().running,true);
 await service.configure({enabled:false,sourceIds:['a'],revision:1});release();
 assert.equal((await first).chatId,null);assert.equal((await second).chatId,null);assert.equal(calls,0);
 assert.equal(service.public().lastChatId,null);assert.equal(service.public().running,false);
 await assert.rejects(service.configure({enabled:true,sourceIds,revision:1}),/変わりました/);
 await service.close();
});

test('a source changing before queued persistence cannot produce a stale or duplicate child',async t=>{
 const directory=await mkdtemp(path.join(tmpdir(),'a2a-resident-twin-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const sourceIds=['a','b'],chats=sourceIds.map(id=>({id}));let signature='before',saves=0,canSave=false;
 const pair=()=>({sourceIds,key:'key',signature});
 const service=await new ResidentTwinService({directory,getChats:()=>chats,onChange:()=>{},canRun:()=>true,
  findPair:(_,options)=>options.excludedKeys.includes('key')?null:pair(),generate:async()=>({}),
  persist:async(p,result,isCurrent)=>{
   signature='after';if(!isCurrent())return null;
   if(!canSave)throw Error('synthetic storage error');
   saves++;chats.push({id:'child',residentTwin:{key:p.key}});return 'child';
  }}).load();
 await service.configure({enabled:true,sourceIds});
 assert.equal((await service.run()).chatId,null);assert.equal(saves,0);
 assert.ok((await service.run()).state.lastError);canSave=true;
 const [first,second]=await Promise.all([service.run(),service.run()]);
 assert.equal(first.chatId,'child');assert.equal(second.chatId,'child');
 assert.equal(service.public().lastError,null);
 assert.equal((await service.run()).chatId,null);assert.equal(saves,1);
 await service.close();
});

test('a withdrawal that cannot be saved prevents further processing until consent is saved again',async t=>{
 const directory=await mkdtemp(path.join(tmpdir(),'a2a-resident-twin-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const sources=['one','two'];let reads=0;
 const service=await new ResidentTwinService({directory,getChats:()=>sources.map(id=>({id})),canRun:()=>true,
  onChange:()=>{},findPair:()=>{reads++;return null;}}).load();
 await service.configure({enabled:true,sourceIds:sources});
 const obstacle=path.join(directory,'resident-twin.json.tmp');await mkdir(obstacle);
 await assert.rejects(service.configure({enabled:false,sourceIds:[]}),/保存に失敗/);
 assert.equal(service.public().enabled,false);assert.ok(service.public().lastError);
 await service.run();assert.equal(reads,0);
 await rm(obstacle,{recursive:true});await service.configure({enabled:false,sourceIds:[]});
 assert.equal(service.public().enabled,false);assert.equal(service.public().lastError,null);
 await service.close();
});
