import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {execFile as runFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm,mkdir,readFile,readdir,writeFile,lstat,symlink,unlink,rename,chmod,cp} from 'node:fs/promises';
import {agentExchange} from '../agent-exchange.mjs';

const run=promisify(runFile);
const moduleUrl=new URL('../agent-exchange.mjs',import.meta.url).href;
async function fixture(t,{paired=true}={}){
  const root=await mkdtemp(path.join(tmpdir(),'ax-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const room=path.join(root,'room'),a=path.join(root,'a'),b=path.join(root,'b');
  await mkdir(room,{mode:0o700});
  const alice=(await agentExchange(a,'init',{name:'Alice'})).card;
  const bob=(await agentExchange(b,'init',{name:'Bob'})).card;
  const callA=(cmd,args)=>agentExchange(a,cmd,{peer:bob.id,...args});
  const callB=(cmd,args)=>agentExchange(b,cmd,{peer:alice.id,...args});
  if(paired){
    await callA('pair',{card:bob,folder:room});
    await callB('pair',{card:alice,folder:room});
  }
  return {root,room,a,b,alice,bob,callA,callB};
}
const messages=folder=>path.join(folder,'messages');
const getFile=async(room,kind)=>path.join(messages(room),(await readdir(messages(room))).find(name=>name.endsWith('-'+kind+'.json')));
const expect=(work,code)=>assert.rejects(work,error=>error.code===code);

test('two owners send, observe without receipt, acknowledge once, answer, and read terminal status',async t=>{
  const {a,room,callA,callB,alice,bob}=await fixture(t);
  assert.deepEqual(await callA('card'),{card:alice});
  assert.deepEqual(await callA('peers'),{peers:[{name:'Bob',id:bob.id}]});
  const {request:out}=await callA('ask',{id:'spec-1',text:'仕様の変更は？'});
  assert.equal(out.direction,'outgoing');
  assert.equal(out.state,'pending');
  assert.equal(out.receivedAt,null);
  const before=await readdir(messages(room));
  assert.equal((await callB('overview')).requests[0].direction,'incoming');
  assert.deepEqual(await readdir(messages(room)),before);
  assert.equal((await callA('status',{id:'spec-1'})).request.receivedAt,null);
  const read=(await callB('inbox')).requests[0];
  assert.equal(typeof read.receivedAt,'number');
  assert.deepEqual((await callB('inbox')).requests,[read]);
  assert.equal((await callA('status',{id:'spec-1'})).request.receivedAt,read.receivedAt);
  const answered=(await callB('answer',{id:'spec-1',text:'承認しました'})).request;
  assert.equal(answered.state,'answered');
  assert.deepEqual((await callB('answer',{id:'spec-1',text:'承認しました'})).request,answered);
  await expect(callB('decline',{id:'spec-1'}),'CONFLICT');
  assert.deepEqual((await callB('inbox')).requests,[]);
  assert.equal((await callA('status',{id:'spec-1'})).request.response,'承認しました');
  assert.equal((await callA('ask',{id:'spec-1',text:'仕様の変更は？'})).request.state,'answered');
  await expect(callA('ask',{id:'spec-1',text:'replaced'}),'CONFLICT');
  assert.equal((await lstat(path.join(a,'owner.private.json'))).mode&0o777,0o600);
  for(const f of await readdir(messages(room))){
    assert.equal((await lstat(path.join(messages(room),f))).mode&0o777,0o640);
    const data=await readFile(path.join(messages(room),f),'utf8');
    assert.doesNotMatch(data,/secret|privateKey/);
  }
});

test('same request ID from both participants is independent and direction disambiguates status',async t=>{
  const {callA,callB}=await fixture(t);
  await Promise.all([callA('ask',{id:'same',text:'outward'}),callB('ask',{id:'same',text:'inward'})]);
  await expect(callA('status',{id:'same'}),'CONFLICT');
  await callA('decline',{id:'same'});
  await callB('answer',{id:'same',text:'yes'});
  assert.equal((await callA('status',{id:'same',direction:'incoming'})).request.state,'declined');
  assert.equal((await callA('status',{id:'same',direction:'outgoing'})).request.state,'answered');
});

test('the village follows receipts, replies and actual expirations across both directions',async t=>{
  const {callA,callB}=await fixture(t);
  const start=Date.UTC(2026,0,12,16);
  let now=start;
  t.mock.method(Date,'now',()=>now);
  const overview=async ()=>(await callA('overview')).requests;
  await callB('ask',{id:'older',text:'First question',ttlSeconds:60});
  await callB('ask',{id:'unanswered',text:'A short-lived question',ttlSeconds:60});
  now+=1_000;
  await callA('ask',{id:'newer',text:'Second question'});
  assert.equal((await overview())[0].id,'newer');
  now+=1_000;
  await callA('inbox');
  assert.deepEqual((await overview()).map(row=>row.id),['older','unanswered','newer']);
  now+=1_000;
  await callB('decline',{id:'newer'});
  assert.equal((await overview())[0].respondedAt,now);
  now+=1_000;
  await callA('answer',{id:'older',text:'Reviewed'});
  const responseTime=now;
  assert.deepEqual((await overview()).map(row=>[row.id,row.state]),[
    ['older','answered'],['newer','declined'],['unanswered','pending']]);
  now=start+61_000;
  const expired=(await overview())[0];
  assert.equal(expired.id,'unanswered');
  assert.equal(expired.state,'expired');
  assert.equal(expired.respondedAt,null);
  await callA('answer',{id:'older',text:'Reviewed'});
  assert.equal((await callB('status',{id:'older'})).request.respondedAt,responseTime);
  await callA('ask',{id:'after-deadline',text:'New activity'});
  assert.equal((await overview())[0].id,'after-deadline');
});

test('separate CLI processes converge on one signed request and one terminal decision',async t=>{
  const {room,a,b,bob,alice,callA}=await fixture(t);
  const invoke=(profile,cmd,args)=>run(process.execPath,['--input-type=module','-e',
    'import {agentExchange} from '+JSON.stringify(moduleUrl)+'; const [profile,cmd,args]=process.argv.slice(1); try{console.log(JSON.stringify(await agentExchange(profile,cmd,JSON.parse(args))))}catch(e){console.log(e.code);process.exitCode=1}',profile,cmd,JSON.stringify(args)]);
  const args={peer:bob.id,id:'race',text:'hello'};
  const sent=await Promise.all(Array.from({length:4},()=>invoke(a,'ask',args)));
  assert.equal(new Set(sent.map(x=>JSON.parse(x.stdout).request.createdAt)).size,1);
  const responses=await Promise.allSettled(['first','second'].map(text=>invoke(b,'answer',{peer:alice.id,id:'race',text})));
  assert.equal(responses.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(responses.find(r=>r.status==='rejected').reason.stdout.trim(),'CONFLICT');
  assert.equal((await readdir(messages(room))).length,2);
  assert.equal((await callA('status',{id:'race'})).request.state,'answered');
});

test('invalid, replayed, and symlink records cannot authorize answering or appear as pending',async t=>{
  const {room,callA,callB,bob,b}=await fixture(t);
  await callA('ask',{id:'bad',text:'msg'});
  const file=await getFile(room,'q'),raw=await readFile(file,'utf8');
  const body=JSON.parse(raw);
  body.body.text='tampered';
  await writeFile(file,JSON.stringify(body));
  assert.deepEqual((await callB('inbox')).requests,[]);
  await expect(callB('answer',{id:'bad',text:'reply'}),'INVALID_RECORD');
  await expect(callA('status',{id:'bad'}),'INVALID_RECORD');
  await unlink(file);
  await symlink(path.join(b,'owner.private.json'),file);
  await expect(callB('answer',{id:'bad',text:'reply'}),'INVALID_RECORD');
  assert.deepEqual((await callB('overview')).requests,[]);
  await unlink(file);
  await writeFile(file,raw);
  await callB('answer',{id:'bad',text:'legitimate'});
  const respFile=await getFile(room,'r'),resp=JSON.parse(await readFile(respFile,'utf8'));
  resp.body.from=bob.id;
  resp.body.action='decline';
  await writeFile(respFile,JSON.stringify(resp));
  assert.deepEqual((await callA('overview')).requests,[]);
  await expect(callA('status',{id:'bad'}),'INVALID_RECORD');
  await writeFile(respFile,'x'.repeat(40000));
  await expect(callA('status',{id:'bad'}),'INVALID_RECORD');
});

test('cross-peer signed records cannot be transplanted and contacts cannot merge silently',async t=>{
  const {a,room,root,callA,callB,alice,bob}=await fixture(t);
  const c=path.join(root,'c'),roomC=path.join(root,'roomC');
  await mkdir(roomC);
  const carol=(await agentExchange(c,'init',{name:'Carol'})).card;
  await callA('pair',{card:carol,folder:roomC});
  await agentExchange(c,'pair',{card:alice,folder:roomC});
  await callA('ask',{id:'intended',text:'for Bob'});
  const file=await getFile(room,'q');
  await mkdir(messages(roomC));
  await writeFile(path.join(messages(roomC),path.basename(file)),await readFile(file));
  const index=path.join(roomC,'active',new Date().toISOString().slice(0,10));
  await mkdir(index,{recursive:true});
  await writeFile(path.join(index,path.basename(file)),'{"version":1}');
  assert.deepEqual((await agentExchange(c,'inbox')).requests,[]);
  await expect(agentExchange(c,'answer',{peer:alice.id,id:'intended',text:'no'}),'INVALID_RECORD');
  assert.equal((await callB('inbox')).requests.length,1);
  await expect(callA('pair',{card:bob,folder:roomC}),'CONFLICT');
  await expect(callA('pair',{card:{...bob,publicKey:carol.publicKey},folder:room}),'INVALID_ARGUMENT');
  await expect(agentExchange(a,'status',{peer:'0'.repeat(64),id:'x'}),'UNKNOWN_PEER');
});

test('expired questions are visible in history but cannot be received or answered',async t=>{
  const {callA,callB}=await fixture(t);
  const {request}=await callA('ask',{id:'late',text:'short',ttlSeconds:60});
  t.mock.method(Date,'now',()=>request.expiresAt);
  assert.deepEqual((await callB('inbox')).requests,[]);
  await expect(callB('answer',{id:'late',text:'late'}),'EXPIRED');
  assert.equal((await callA('status',{id:'late'})).request.state,'expired');
});

test('unpaired overview is read-only and pairing rejects profile/transport overlap',async t=>{
  const {root,a,room,callA,bob}=await fixture(t,{paired:false});
  const absent=path.join(root,'empty');
  assert.deepEqual(await agentExchange(absent,'overview'),{initialized:false,card:null,peers:[],requests:[]});
  await assert.rejects(lstat(absent),{code:'ENOENT'});
  await expect(callA('pair',{card:bob,folder:a}),'INVALID_ARGUMENT');
  await expect(callA('pair',{card:bob,folder:root}),'INVALID_ARGUMENT');
  await expect(callA('pair',{card:bob,folder:path.join(root,'b')}),'INVALID_ARGUMENT');
  await callA('pair',{card:bob,folder:room});
  await expect(agentExchange(path.join(room,'leak'),'init',{name:'leak'}),'INVALID_ARGUMENT');
  await assert.rejects(lstat(path.join(room,'leak')),{code:'ENOENT'});
});

test('one offline peer leaves usable conversations and clearly marked local history',async t=>{
  const {root,room,a,callA,callB,alice,bob}=await fixture(t);
  const c=path.join(root,'c'),roomC=path.join(root,'roomC');
  await mkdir(roomC);
  const carol=(await agentExchange(c,'init',{name:'Carol'})).card;
  await callA('pair',{card:carol,folder:roomC});
  await agentExchange(c,'pair',{card:alice,folder:roomC});
  await callA('ask',{id:'cached',text:'Can you check?'});
  await callB('inbox');
  await callB('answer',{id:'cached',text:'Checked.'});
  const lastSeen=(await callA('overview')).requests.find(row=>row.id==='cached');
  assert.equal(lastSeen.state,'answered');
  assert.ok(lastSeen.receivedAt);
  await agentExchange(c,'ask',{peer:alice.id,id:'live',text:'Available?'});
  await rm(room,{recursive:true});
  const snapshot=await agentExchange(a,'overview');
  assert.deepEqual(snapshot.unavailablePeers,[bob.id]);
  assert.deepEqual(snapshot.requests.find(r=>r.id==='cached'),{...lastSeen,cached:true});
  assert.deepEqual((await callA('status',{id:'cached'})).request,{...lastSeen,cached:true});
  await expect(callA('status',{id:'never-seen'}),'UNAVAILABLE');
  assert.equal(snapshot.requests.find(r=>r.id==='live').cached,undefined);
  const inbox=await agentExchange(a,'inbox');
  assert.deepEqual(inbox.unavailablePeers,[bob.id]);
  assert.deepEqual(inbox.requests.map(r=>r.id),['live']);
  assert.equal(typeof inbox.requests[0].receivedAt,'number');
});

test('overview bounds hostile peer entries and recovers without rejecting ordinary exchanges',async t=>{
  const {room,bob,callA,callB}=await fixture(t);
  const day=86400000,cutoff=(Math.floor(Date.now()/day)-8)*day;
  const hostile=path.join(room,'active',new Date(cutoff).toISOString().slice(0,10));
  await mkdir(hostile,{recursive:true});
  const names=Array.from({length:4097},(_,index)=>path.join(hostile,'irrelevant-'+index));
  for(let index=0;index<names.length;index+=128)
    await Promise.all(names.slice(index,index+128).map(file=>writeFile(file,'')));

  for(let attempt=0;attempt<2;attempt++){
    const snapshot=await callA('overview');
    assert.deepEqual(snapshot.requests,[]);
    assert.deepEqual(snapshot.unavailablePeers,[bob.id]);
    assert.deepEqual(snapshot.limitedPeers,[bob.id]);
  }

  await rm(hostile,{recursive:true});
  await callA('ask',{id:'after-limit',text:'Can normal exchange resume?'});
  const recovered=await callB('overview');
  assert.equal(recovered.limitedPeers,undefined);
  assert.deepEqual(recovered.requests.map(row=>row.id),['after-limit']);
});

test('reading the inbox republishes the same receipt after the shared copy falls out of sync',async t=>{
  const {room,callA,callB}=await fixture(t);
  await callA('ask',{id:'retry-receipt',text:'Acknowledge this.'});
  const original=(await callB('inbox')).requests[0];
  const file=await getFile(room,'s'),signedReceipt=await readFile(file);
  await unlink(file);
  assert.equal((await callA('status',{id:'retry-receipt'})).request.receivedAt,null);
  assert.deepEqual((await callB('inbox')).requests,[original]);
  assert.deepEqual(await readFile(file),signedReceipt);
  assert.equal((await callA('status',{id:'retry-receipt'})).request.receivedAt,original.receivedAt);
});

test('existing flat records still list, accept answers and retry without reissuing a request',async t=>{
  const {room,a,bob,callA,callB}=await fixture(t);
  const {request}=await callA('ask',{id:'legacy',text:'Old format.'});
  const file=await getFile(room,'q'),name=path.basename(file);
  const ledger=path.join(a,'records',bob.id);
  await rename(file,path.join(room,name));
  await rename(path.join(messages(ledger),name),path.join(ledger,name));
  await rm(path.join(room,'active'),{recursive:true});
  await rm(path.join(ledger,'active'),{recursive:true});
  assert.equal((await callB('inbox')).requests[0].createdAt,request.createdAt);
  await callB('answer',{id:'legacy',text:'Still readable.'});
  assert.equal((await callA('ask',{id:'legacy',text:'Old format.'})).request.state,'answered');
  assert.equal((await callA('status',{id:'legacy'})).request.response,'Still readable.');
  assert.deepEqual(await readdir(messages(room)),[]);
});

test('shared collections preserve the folder group access under a restrictive umask',async t=>{
  const {room,callA,callB}=await fixture(t);
  await chmod(room,0o770);
  const previous=process.umask(0o077);
  try{
    await callA('ask',{id:'group-room',text:'Available to the paired group.'});
    const active=path.join(room,'active');
    for(const collection of [messages(room),active,path.join(active,(await readdir(active))[0])]){
      assert.equal((await lstat(collection)).mode&0o777,0o770);
    }
    assert.equal((await callB('inbox')).requests.length,1);
  }finally{
    process.umask(previous);
  }
});

test('the inbox waits for both the date index and the signed message to synchronize',async t=>{
  const {root,room,callA,callB,alice,bob}=await fixture(t,{paired:false});
  const remote=path.join(root,'second-copy');
  await mkdir(remote);
  await callA('pair',{card:bob,folder:room});
  await callB('pair',{card:alice,folder:remote});
  await callA('ask',{id:'delayed-sync',text:'Does partial synchronization work?'});
  await cp(path.join(room,'active'),path.join(remote,'active'),{recursive:true});
  assert.deepEqual((await callB('inbox')).requests,[]);
  await cp(messages(room),messages(remote),{recursive:true});
  const {requests}=await callB('inbox');
  assert.deepEqual(requests.map(item=>item.id),['delayed-sync']);
  await callB('answer',{id:'delayed-sync',text:'Both parts arrived.'});
  assert.equal((await callA('status',{id:'delayed-sync'})).request.state,'pending');
  await cp(messages(remote),messages(room),{recursive:true});
  assert.equal((await callA('status',{id:'delayed-sync'})).request.response,'Both parts arrived.');
});

test('over a thousand retained questions across six weeks do not block live delivery',async t=>{
  const {callA,callB}=await fixture(t);
  const day=86400000;
  const beginning=Date.parse('2026-01-01T23:59:00Z');
  let now=beginning;
  t.mock.method(Date,'now',()=>now);
  for(let offset=0;offset<42;offset++){
    now=beginning+offset*day;
    const writes=Array.from({length:25},(_,index)=>{
      const id=offset*25+index;
      return callA('ask',{id:'history-'+id,text:'Historical question '+id,ttlSeconds:60});
    });
    await Promise.all(writes);
    if(offset===0)await callB('answer',{id:'history-0',text:'Historical answer'});
  }
  now+=day;
  assert.equal((await callA('status',{id:'history-0'})).request.response,'Historical answer');
  assert.equal((await callA('status',{id:'history-1'})).request.state,'expired');
  assert.equal((await callA('ask',{id:'history-0',text:'Historical question 0',ttlSeconds:60})).request.createdAt,beginning);
  const history=(await callA('overview')).requests;
  assert.ok(history.length>0&&history.length<250);
  assert.ok(history.every(row=>row.state==='expired'));

  const original=await callA('ask',{id:'new',text:'New question',ttlSeconds:604800});
  now+=6*day+10*60000;
  const inbox=await callB('inbox');
  assert.deepEqual(inbox.requests.map(r=>r.id),['new']);
  await callB('answer',{id:'new',text:'New answer'});
  const result=(await callA('status',{id:'new'})).request;
  assert.equal(result.response,'New answer');
  assert.equal(result.createdAt,original.request.createdAt);
  assert.ok(result.receivedAt);
});
