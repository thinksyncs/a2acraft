import test from 'node:test';
import assert from 'node:assert/strict';
import {createResponsesChat} from '../responses-chat.mjs';
import {bindReplyProvider} from '../public/chat-reply.js';
import {deliverSend} from '../send-delivery.mjs';

const signal=new AbortController().signal;
function mock(){
  const bodies=[];
  const client=createResponsesChat('example',async(url,options)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');
    assert.equal(options.headers.Authorization,'Bearer example');
    assert.equal(options.redirect,'error');
    bodies.push(JSON.parse(options.body));
    return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'answer'}]}]});
  });
  return {client,bodies};
}

test('picker dispatches all three modes, restores selection on cancellation and respects lock',async()=>{
  let mode='local',calls=[];
  const picker={value:mode};
  const set=next=>{calls.push(next);mode=next;};
  bindReplyProvider(picker,{current:()=>mode,online:()=>set('online'),local:()=>set('local'),
    responses:()=>{if(calls.length)set('responses');}});
  async function select(name){picker.value=name;await picker.onchange();}
  await select('responses');
  assert.equal(picker.value,'local');
  for(const name of ['online','responses','responses','local'])await select(name);
  picker.disabled=true;await select('online');
  assert.deepEqual(calls,['online','responses','local']);
});

test('only committed API pairs enter follow-ups in the same chat',async()=>{
  const {client,bodies}=mock();
  const chat={messages:[{role:'assistant',origin:'responses',text:'private'}]};
  await client.reply(chat,'unsaved',signal);
  (await client.reply(chat,'first',signal)).commit();
  await client.reply(chat,'second',signal);
  await client.reply({},'other',signal);
  assert.deepEqual(bodies[2].input.map(t=>t.content),['first','answer','second']);
  assert.equal(bodies[3].input.length,1);
  assert.deepEqual(Object.keys(bodies[0]).sort(),['input','max_output_tokens','model','store']);
  assert.equal(bodies[0].store,false);
  assert.equal(bodies[0].model,'gpt-4.1');
  assert(!JSON.stringify(bodies).includes('private'));
});

test('API context is bounded by pair and character counts',async()=>{
  const {client,bodies}=mock(),chat={};
  for(let i=0;i<10;i++)(await client.reply(chat,String(i),signal)).commit();
  assert.equal(bodies.at(-1).input.length,13);
  for(let i=0;i<5;i++)(await client.reply(chat,'x'.repeat(8000),signal)).commit();
  assert.equal(bodies.at(-1).input.length,5);
});

test('missing key, cancellation, invalid output and API errors fail closed',async()=>{
  assert.throws(()=>createResponsesChat('').check(),/A2ACRAFT/);
  const {client,bodies}=mock();
  await assert.rejects(client.reply({},'stop',AbortSignal.abort()),{name:'AbortError'});
  assert.equal(bodies.length,0);
  for(const status of [401,429,500]){
    const bad=createResponsesChat('test',async()=>new Response('sensitive',{status}));
    await assert.rejects(bad.reply({},'x',signal),e=>e.message.includes(String(status))&&!e.message.includes('sensitive'));
  }
  const partial=createResponsesChat('test',async()=>Response.json({status:'incomplete'}));
  await assert.rejects(partial.reply({},'x',signal),/complete/);
});

test('same delivery does not dispatch twice or change providers on replay',async()=>{
  const {client,bodies}=mock(),chat={messages:[]};
  const input={requestId:'retry',kind:'responses',text:'test',model:client.model};
  async function execute(delivery){
    const result=await client.reply(chat,input.text,signal);
    chat.messages.push({role:'user',delivery});result.commit();
  }
  await Promise.all([deliverSend(chat,input,execute),deliverSend(chat,input,execute)]);
  await deliverSend(chat,input,execute);
  await assert.rejects(deliverSend(chat,{...input,kind:'local'},execute));
  assert.equal(bodies.length,1);
});

test('server routes only explicit API sends and retains the on-device preference',async()=>{
  const {session}=await import('../formal/session-fixture.mjs');
  const {client,bodies}=mock();
  const chat={id:'a',messages:[{role:'user',text:'private'}],migration:{sourceDigest:'digest'},localModel:'fixture'};
  const input={text:'hello',model:client.model,requestId:'api-turn',confirmed:true};
  const local=session([chat],{mode:'local',responsesChat:client,localInference:{reply:async()=>'local reply'}});
  const cloud=session([chat],{mode:'responses',responsesChat:client});
  await assert.rejects(local.submitLocalConversation(chat,input,true),/mode changed/);
  await assert.rejects(cloud.submitLocalConversation(chat,input),/mode changed/);
  await assert.rejects(cloud.submitLocalConversation(chat,{...input,confirmed:false},true),/rejected/);
  await assert.rejects(cloud.submitLocalConversation(chat,{...input,attachmentIds:['x']},true));
  assert.equal(bodies.length,0);
  await cloud.submitLocalConversation(chat,input,true);
  await cloud.submitLocalConversation(chat,input,true);
  assert.equal(bodies.length,1);
  assert.deepEqual(bodies[0].input,[{role:'user',content:'hello'}]);
  assert.equal(chat.messages.at(-1).origin,'responses');
  assert.equal(chat.localModel,'fixture');
  assert.equal(chat.migration.shareApproved,undefined);
  await local.submitLocalConversation(chat,{...input,model:'fixture',requestId:'local-turn',allowImportedContext:true,importRevision:'digest'});
  assert.equal(chat.messages.at(-1).text,'local reply');
  assert.equal(bodies.length,1);
});

test('API replies retain their author label across provider switches',async()=>{
  const {messageAuthorLabel}=await import('../public/i18n-chat.js');
  assert.equal(messageAuthorLabel({role:'assistant',origin:'responses'},'Resident',false),'Responses API');
});
