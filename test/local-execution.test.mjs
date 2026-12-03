import test from 'node:test';
import assert from 'node:assert/strict';
import {moduleFixture} from './modules-fixture.mjs';

test('local restart, history access and account discovery leave a saved due model job pending',async t=>{
 const f=await moduleFixture(t);
 assert.equal((await f.state()).executionMode,'online');
 const chat=f.chats[0], scheduled={title:'Local-only check',dueAt:Date.now()-1000,target:{type:'chat',id:chat.id},
   action:'chat',text:'Synthetic scheduled task',model:'fixture-model'};
 assert.equal((await f.post('schedules/save',scheduled)).status,200);
 await f.restart({connect:false});
 const local=await f.state();
 assert.equal(local.executionMode,'local');
 assert.equal(local.policy.ok,false);
 const accountReads=rows=>rows.filter(row=>row.method==='account/read').length;
 const readsBeforeImport=accountReads(await f.log());
 assert.equal((await f.post('history/codex/list')).status,200);
 assert.equal((await f.post('refresh')).status,200);
 assert.equal(accountReads(await f.log()),readsBeforeImport);
 for(const body of [{}, {allowCloud:'true'}]){
   const response=await f.post('connect',body);
   assert.equal(response.body.executionMode,'local');
   assert.equal(response.body.policy.ok,false);
 }
 assert.equal((await f.post('schedules/configure',{enabled:true})).status,200);
 assert.equal((await f.post('encounters/contact',{conversationIds:f.chats.slice(0,2).map(c=>c.id)})).status,200);
 const ordinary=await f.post('send',{id:chat.id,model:'fixture-model',text:'Synthetic direct task'});
 assert.equal(ordinary.status,400);
 assert.match(ordinary.body.error,/ローカル/);
 assert.equal((await f.post('party/start',{model:'fixture-model',text:'Synthetic party task'})).status,400);
 assert.equal((await f.post('work-quests/generate',{model:'fixture-model'})).status,400);
 // Cross the backend's scheduler tick; an overdue model job must remain available.
 await new Promise(resolve=>setTimeout(resolve,1200));
 const idle=await f.state();
 assert.equal(idle.schedules.items[0].status,'pending');
 assert.deepEqual(idle.conversations.map(c=>c.messages),local.conversations.map(c=>c.messages));
 const inference=rows=>rows.filter(r=>['thread/start','thread/resume','thread/fork','turn/start','turn/steer'].includes(r.method));
 assert.deepEqual(inference(await f.log()),[]);
 assert.equal((await f.post('connect',{allowCloud:true})).body.executionMode,'online');
 await f.until(s=>s.schedules.items[0].status==='completed');
 assert.equal((await f.log()).filter(r=>r.method==='turn/start').length,1);
 assert.equal((await f.post('local-mode')).body.executionMode,'local');
 assert.equal((await f.post('send',{id:chat.id,model:'fixture-model',text:'Another task'})).status,400);
 assert.equal((await f.log()).filter(r=>r.method==='turn/start').length,1);
});

test('switching to local during connection cancels outstanding permission to run cloud models',async t=>{
 const f=await moduleFixture(t,{quotaReadDelay:160});
 assert.equal((await f.post('local-mode')).body.executionMode,'local');
 const before=(await f.log()).filter(r=>r.method==='account/rateLimits/read').length;
 const connect=f.post('connect',{allowCloud:true});
 for(let i=0;i<50;i++){
   if((await f.log()).filter(r=>r.method==='account/rateLimits/read').length>before)break;
   await new Promise(resolve=>setTimeout(resolve,5));
 }
 assert.ok((await f.log()).filter(r=>r.method==='account/rateLimits/read').length>before);
 assert.equal((await f.post('local-mode')).body.executionMode,'local');
 assert.equal((await connect).body.executionMode,'local');
});
