import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtemp, rm} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {bundledModel,createLocalInference,localMessages} from '../local-inference.mjs';
import {moduleFixture} from './modules-fixture.mjs';

const local={name:'sample:1b',model:'sample:1b'},weights={details:{format:'gguf'},capabilities:['completion']};
test('protects prompts from remote aliases, unverified models and extra context',async()=>{
 const sent=[],tags=[local,{name:'model:2b-cloud'},{name:'cloud:latest'},{name:'remote-alias',remote_host:'https://example.invalid'},
  {name:'indirect:latest'},{name:'embedding:latest'}];
 const api=createLocalInference(async(path,body)=>{
  sent.push({path,body});
  if(path==='/api/tags')return {models:tags};
  if(path==='/api/show'){
   if(body.model==='indirect:latest:local')return {...weights,remote_model:'remote'};
   if(body.model==='embedding:latest:local')return {...weights,capabilities:['embedding']};
   assert.equal(body.model,'sample:1b:local');return weights;
  }
  return {done:true,message:{role:'assistant',content:'Synthetic local reply'}};
 },{available:async()=>false});
 assert.deepEqual(await api.list(),[{name:local.name}]);
 for(const model of ['model:2b-cloud','remote-alias','indirect:latest','embedding:latest','not-installed'])
  await assert.rejects(api.reply({messages:[]},'fixture',model,new AbortController().signal));
 assert.ok(sent.every(c=>c.path!=='/api/chat'));
 const chat={messages:[{role:'user',text:'previous synthetic question',attachments:[{text:'excluded attachment'}]},
  {role:'assistant',text:'previous answer',origin:'local-ai',provider:'bundled'},
  {role:'tool',text:'excluded tool'},{role:'system',text:'excluded system'}]};
 assert.equal(await api.reply(chat,'new question',local.name,new AbortController().signal),'Synthetic local reply');
 const request=sent.at(-1).body;
 assert.equal(request.model,'sample:1b:local');
 assert.deepEqual(request.messages.slice(1),[{role:'user',content:'previous synthetic question'},
  {role:'assistant',content:'previous answer'},{role:'user',content:'new question'}]);
 assert.equal(request.tools,undefined);
 assert.ok(!JSON.stringify(request).includes('excluded'));
 const long=localMessages({messages:Array.from({length:1000},()=>({role:'user',text:'X'.repeat(780)}))},'latest');
 assert.ok(long.length<=26);assert.ok(long.slice(1).reduce((n,m)=>n+m.content.length,0)<=12000);
});

test('the bundled provider works without Ollama, never forwards a failed generation',async()=>{
 let calls=0,available=true,fail=false;
 const api=createLocalInference(async()=>{calls++;throw Error('Ollama unavailable');},{
  available:async()=>available,
  reply:async({messages})=>{assert.equal(messages.at(-1).content,'fixture');if(fail)throw Error('native error');return 'offline reply';}
 });
 assert.deepEqual(await api.list(),[bundledModel]);assert.equal(calls,1);
 const run=()=>api.reply({messages:[]},'fixture',bundledModel.name,new AbortController().signal);
 assert.equal(await run(),'offline reply');fail=true;await assert.rejects(run(),/native error/);
 available=false;await assert.rejects(run(),/内蔵モデル/);assert.equal(calls,1);
});

test('independent chats wait for one bundled model slot and cancel only their own wait',async()=>{
 const entered=[],responses=[];
 let markFirstStarted;
 const firstStarted=new Promise(resolve=>{markFirstStarted=resolve;});
 const api=createLocalInference(undefined,{
  available:async()=>true,
  reply:async({messages})=>{
   entered.push(messages.at(-1).content);
   if(entered.length===1){markFirstStarted();return new Promise(resolve=>responses.push(resolve));}
   return 'second reply';
  }
 });
 const submit=(text,controller)=>api.reply({messages:[]},text,bundledModel.name,controller.signal);
 const one=submit('first',new AbortController());await firstStarted;
 const skipped=new AbortController(),two=submit('skip',skipped),three=submit('second',new AbortController());
 skipped.abort();await assert.rejects(two,{name:'AbortError'});
 assert.deepEqual(entered,['first']);
 responses[0]('first reply');
 assert.deepEqual(await Promise.all([one,three]),['first reply','second reply']);
 assert.deepEqual(entered,['first','second']);
});

test('loopback local chat saves both messages once, supports cancellation, and never starts a Codex turn',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'a2acraft-local-provider-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 let blockedPrompt,entered,chatCalls=0,redirect=false;
 const srv=http.createServer(async(req,res)=>{
  let data='';for await(const chunk of req)data+=chunk;
  if(redirect){res.writeHead(302,{Location:'http://127.0.0.1:1'}).end();return;}
  let payload;
  if(req.url==='/api/tags')payload={models:[local]};
  else if(req.url==='/api/show')payload=weights;
  else if(req.url==='/api/chat'){
   const body=JSON.parse(data);assert.equal(body.model,'sample:1b:local');
   chatCalls++;entered?.();if(body.messages.at(-1).content===blockedPrompt)return;
   payload={done:true,message:{role:'assistant',content:'Synthetic local reply'}};
  }else{res.writeHead(404).end();return;}
  res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(payload));
 });
 await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{srv.close(resolve);srv.closeAllConnections();}));
 // Only this fixture server process redirects the fixed loopback port to its
 // ephemeral fixture. There is no configurable model URL in the product.
 const preload=join(directory,'fixture.mjs');
 await writeFile(preload,`import http from 'node:http';
 const request=http.request;http.request=function(opts,...rest){
 if(opts.hostname==='127.0.0.1'&&opts.port===11434)opts={...opts,port:${srv.address().port}};
 return request.call(this,opts,...rest);};`);
 const f=await moduleFixture(t,{}, {NODE_OPTIONS:'--import='+pathToFileURL(preload).href});
 await f.post('local-mode');
 const chat=f.chats[0],send={id:chat.id,text:'test message',model:local.name,requestId:'synthetic-1'};
 const list=await f.post('local/models');assert.equal(list.status,200);
 const builtIn=list.body.models.some(m=>m.name===bundledModel.name);
 assert.deepEqual(list.body.models.filter(m=>m.provider!=='bundled'),[{name:local.name}]);
 assert.equal(list.body.selectedModel,builtIn?bundledModel.name:null);
 const doubled=await Promise.all([f.post('local/send',send),f.post('local/send',send)]);
 assert.ok(doubled.every(r=>r.status===200),JSON.stringify(doubled));
 assert.equal(chatCalls,1);
 await f.restart({connect:false});
 const saved=(await f.state()).conversations.find(c=>c.id===chat.id);
 assert.deepEqual(saved.messages.map(m=>m.text),['test message','Synthetic local reply']);
 assert.equal(saved.messages[0].origin,undefined);
 assert.equal(saved.messages[1].origin,'local-ai');assert.equal(saved.messages[1].provider,'ollama');
 assert.equal(saved.localModel,local.name);
 assert.equal((await f.post('local/models')).body.selectedModel,local.name);
 assert.equal((await f.post('local/send',send)).status,200);assert.equal(chatCalls,1);
 blockedPrompt=send.text;const called=new Promise(resolve=>{entered=resolve;});
 const pending=f.post('local/send',{...send,requestId:'synthetic-stop'});await called;
 const other=f.chats[1];
 const concurrent={...send,id:other.id,text:'separate local question',requestId:'synthetic-stop'};
 assert.equal((await f.post('local/send',concurrent)).status,200);
 const together=(await f.state()).conversations;
 assert.equal(together.find(c=>c.id===chat.id).status,'running');
 assert.deepEqual(together.find(c=>c.id===other.id).messages.map(m=>m.text),[concurrent.text,'Synthetic local reply']);
 assert.equal((await f.post('connect',{allowCloud:true})).status,400);
 assert.equal((await f.post('stop',{id:chat.id})).status,200);
 assert.equal((await pending).status,400);
 assert.equal((await f.state()).conversations.find(c=>c.id===chat.id).messages.length,2);
 // A local reply never grants online approval. Reimport preserves that reply.
 blockedPrompt=undefined;
 const fixtureFile=message=>({name:'rollout-local.jsonl',text:[
  {type:'session_meta',payload:{id:'synthetic-local-history'}},
  {type:'event_msg',payload:{type:'user_message',message}}
 ].map(row=>JSON.stringify(row)).join('\n')});
 const first=(await f.post('history/codex/file',fixtureFile('synthetic imported context'))).body.conversations[0];
 const imported={...send,id:first.id,requestId:'synthetic-import'};
 assert.equal((await f.post('local/send',imported)).status,400);
 assert.equal((await f.post('local/send',{...imported,allowImportedContext:true,importRevision:'stale'})).status,400);
 assert.equal((await f.post('local/send',{...imported,allowImportedContext:true,importRevision:first.migration.sourceDigest})).status,200);
 const again=await f.post('history/codex/file',fixtureFile('edited synthetic imported context'));
 assert.equal(again.status,200);assert.notEqual(again.body.conversations[0].id,first.id);
 const preserved=(await f.state()).conversations.find(c=>c.id===first.id);
 assert.equal(preserved.migration.shareApproved,false);
 assert.equal(preserved.messages.at(-1).text,'Synthetic local reply');
 redirect=true;
 const unreachable=await f.post('local/models');assert.equal(unreachable.status,builtIn?200:400);
 if(builtIn)assert.deepEqual(unreachable.body.models,[bundledModel]);
 assert.equal((await f.post('local/send',{...send,requestId:'no-fallback'})).status,400);
 assert.equal((await f.log()).filter(call=>call.method==='turn/start').length,0);
});
