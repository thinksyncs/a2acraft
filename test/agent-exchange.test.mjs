import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {execFile as runFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm,mkdir,readFile,readdir,writeFile,lstat,symlink,unlink} from 'node:fs/promises';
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
const getFile=async(room,kind)=>path.join(room,(await readdir(room)).find(name=>name.endsWith('-'+kind+'.json')));
const expect=(work,code)=>assert.rejects(work,error=>error.code===code);

test('two owners send, observe without receipt, acknowledge once, answer, and read terminal status',async t=>{
  const {a,room,callA,callB,alice,bob}=await fixture(t);
  assert.deepEqual(await callA('card'),{card:alice});
  assert.deepEqual(await callA('peers'),{peers:[{name:'Bob',id:bob.id}]});
  const {request:out}=await callA('ask',{id:'spec-1',text:'仕様の変更は？'});
  assert.equal(out.direction,'outgoing');
  assert.equal(out.state,'pending');
  assert.equal(out.receivedAt,null);
  const before=await readdir(room);
  assert.equal((await callB('overview')).requests[0].direction,'incoming');
  assert.deepEqual(await readdir(room),before);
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
  for(const f of await readdir(room)){
    assert.equal((await lstat(path.join(room,f))).mode&0o777,0o640);
    const data=await readFile(path.join(room,f),'utf8');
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
  assert.equal((await readdir(room)).filter(name=>name.startsWith('ax-')).length,2);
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
  await writeFile(path.join(roomC,path.basename(file)),await readFile(file));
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
  assert.equal(snapshot.requests.find(r=>r.id==='live').cached,undefined);
  const inbox=await agentExchange(a,'inbox');
  assert.deepEqual(inbox.unavailablePeers,[bob.id]);
  assert.deepEqual(inbox.requests.map(r=>r.id),['live']);
  assert.equal(typeof inbox.requests[0].receivedAt,'number');
});
