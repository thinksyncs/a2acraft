import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {villageDemoActivityState,villageDemoChats} from '../public/village-demo.js';
import {projectVillageWorkRecords} from '../public/village-work-records.js';
import {isRegisteredHandoffLink} from '../electron/project-links.mjs';
import {TodoStore} from '../todos.mjs';
import {PartyRunner} from '../public/party-runner.js';

function fixture() {
  const state=structuredClone(villageDemoActivityState({})), chats=villageDemoChats();
  const items=state.todos.items;
  return {state,chats, paused:items.find(item=>item.id==='village-sample-pause'), done:items.find(item=>item.status==='done'),
    read(id){return projectVillageWorkRecords(state,chats).find(row=>row.activity?.todoId===id);}};
}
test('paused work uses its own step and exact speaker message while the leader retains the original request',()=>{
  const {paused,chats,read}=fixture();
  const step=paused.runs[0].steps[2],row=read(paused.id);
  assert.deepEqual(row.progress,{completed:2,total:4});
  assert.equal(row.interruptions[0].stepId,step.id);
  assert.equal(row.interruptions[0].messageId,step.sourceMessageId);
  assert.equal(row.interruptions[0].conversationId,'village-demo-78');
  assert.equal(row.originalRequest.conversationId,'village-demo-6');
  const worker=chats.find(chat=>chat.id===step.conversationId);
  worker.messages.push({id:'other-task',role:'assistant',text:'unrelated newer answer'});
  assert.equal(read(paused.id).interruptions[0].messageId,step.sourceMessageId);
  delete step.sourceMessageId;
  assert.equal(read(paused.id).interruptions[0].messageId,null);
  assert.equal(read(paused.id).interruptions[0].accessible,true);
  worker.sourceAccess='denied';step.error='restricted statement';paused.runs[0].error=step.error;
  const restricted=read(paused.id);
  assert.equal(restricted.interruptions[0].accessible,false);
  assert.ok(!JSON.stringify(restricted).includes('restricted statement'));
});
test('leader execution prompts and their quoted worker results are distinct from the original user request',()=>{
  const {paused,chats,read}=fixture(), run=paused.runs[0];
  delete paused.source.messageId;
  const chat=chats.find(chat=>chat.id===run.party.leaderId);
  const instruction={id:'runner-prompt',role:'user',partyQuestId:run.questId,partyStepId:run.steps.at(-1).id,
    text:'リーダー向けの実行指示。引用した別担当者の結果を含む。'};
  chat.messages.push(instruction);
  let row=read(paused.id);
  assert.equal(row.originalRequest,undefined);
  assert.deepEqual([row.executionInstruction.conversationId,row.executionInstruction.messageId],[chat.id,instruction.id]);
  paused.source.messageId=instruction.id;
  assert.equal(read(paused.id).originalRequest,undefined);
  paused.source.messageId=chat.id+'-user';
  row=read(paused.id);
  assert.equal(row.originalRequest.messageId,paused.source.messageId);
  assert.equal(row.executionInstruction,undefined);
});
test('delivery reports do not create verification; older and inaccessible documents retain their own states',()=>{
  const {done,read}=fixture(), receipt=done.runs[0].handoff;
  let result=read(done.id);
  assert.deepEqual(result.progress,{completed:4,total:4});
  assert.match(result.delivery.report,/1\.0/);assert.equal(result.delivery.version,'v1.0');
  assert.deepEqual(result.delivery.documents,[]);
  receipt.documents=[
    {kind:'verification',title:'QA',version:'v1.0',source:'QA log',body:'入出庫・在庫数・権限チェック'},
    {kind:'releaseGuide',title:'Guide',version:'v0.9',source:'Docs',url:'https://example.org/guide'},
    {kind:'verification',title:'Secret',sourceAccess:'denied',body:'restricted evidence'},
    {kind:'releaseGuide',title:'Bad link',url:'javascript:alert(1)'},
  ];
  result=read(done.id);
  assert.equal(result.delivery.documents[0].body,receipt.documents[0].body);
  assert.equal(result.delivery.documents[1].version,'v0.9');
  assert.ok(result.delivery.documents.slice(2).every(item=>item.unavailable));
  assert.ok(!JSON.stringify(result.delivery).includes('restricted evidence'));
});
test('a step receipt survives a failed turn and a retry clears the old source',async()=>{
  let calls=0;
  const chat={id:'worker',title:'worker'},runner=new PartyRunner({getConversations:()=>[chat],execute:async()=>{
    if(!calls++)throw Object.assign(Error('interrupted'),{sourceMessageId:'reply-1',needsRetry:true});
    throw Error('no new reply');
  }});
  await runner.start({text:'review',model:'fake',soloId:chat.id});await runner.task;
  assert.equal(runner.public().quest.steps[0].sourceMessageId,'reply-1');
  await runner.resume({retry:true});await runner.task;
  assert.equal(runner.public().quest.steps[0].sourceMessageId,undefined);
});
test('registered documents persist on the matching completed run and replay safely',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'village-handoff-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=await new TodoStore(dir).load(),{done}=fixture();
  await store.mutate(value=>value.items.push(done));
  const doc={id:done.id,runId:done.runs[0].id,kind:'verification',title:'QA log',source:'QA',version:'v1.0',body:'verified stock quantity'};
  await Promise.all([store.registerHandoffDocument(doc),store.registerHandoffDocument(doc)]);
  await assert.rejects(store.registerHandoffDocument({...doc,runId:'obsolete'}));
  await assert.rejects(store.registerHandoffDocument({...doc,url:'https://name:secret@example.org/'}));
  const saved=await new TodoStore(dir).load();
  const run=saved.public().items[0].runs[0];
  assert.equal(run.handoff.documents.length,1);assert.equal(run.handoff.documents[0].body,doc.body);
  assert.equal(run.stepReceipts.length,4);assert.ok(run.stepReceipts.every(step=>!Object.hasOwn(step,'output')));
});

test('saved and historical handoff links use exactly the HTTPS address the desktop can open',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'handoff-address-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const store=await new TodoStore(directory).load(),{done,read}=fixture(),run=done.runs[0];
  const doc={kind:'releaseGuide',source:'運用台帳',title:'公開手順',version:'v1.0'};
  const save=url=>store.registerHandoffDocument({...doc,url,id:done.id,runId:run.id});
  await store.mutate(state=>state.items.push(done));
  const raw='HTTPS://Docs.example.test:443/'+'文'.repeat(300)+'?edition=1#手順';
  await save(raw);
  const saved=store.public(), href=new URL(raw).href;
  assert.equal(saved.items[0].runs[0].handoff.documents[0].url,raw);
  assert.ok(href.length>2000);
  run.handoff.documents=[{...doc,url:raw}];
  assert.equal(read(done.id).delivery.documents[0].url,href);
  assert.equal(isRegisteredHandoffLink(href,saved),true);
  for(const url of ['https:docs.example.test','https:/docs.example.test','https://docs.example.test/a\\b',
    'https://docs.example.test/a\nb','https://docs.example.test/a\t','https://user:pass@docs.example.test',
    'https://docs.example.test/'+'x'.repeat(2000),'https://docs.example.test/'+'文'.repeat(950)]) {
    await assert.rejects(save(url),/HTTPS/);
    run.handoff.documents=[{...doc,url}];
    const [legacy]=read(done.id).delivery.documents;
    assert.equal(legacy.unavailable,true);
    assert.equal(legacy.url,'');
    assert.equal(isRegisteredHandoffLink(new URL(url).href,{version:1,items:[done]}),false);
  }
  assert.equal(store.public().items[0].runs[0].handoff.documents.length,1);
  run.handoff.documents=[{...doc,version:'',url:'https://docs.example.test/'},
    {...doc,url:'https:/old-invalid',body:'保存済みの本文'}];
  const [missingInfo,inline]=read(done.id).delivery.documents;
  assert.equal(missingInfo.unavailable,true);
  assert.equal(inline.body,'保存済みの本文');assert.equal(inline.url,'');assert.equal(inline.unavailable,false);
});
