import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {harvest, fileProgress} from '../public/village-harvest.js';
import {moduleFixture, authorizeWork} from './modules-fixture.mjs';

const v='2'.repeat(64);
const shop=(id,title)=>({id,title,workMode:'work',workPermitFor:id,status:'completed',
  activity:{id:'current',workRevisions:[v]},workRevisions:[v]});

test('WV-03/04 separate earlier work, new work, failure, revocation and an empty claim',()=>{
  const c=shop('A','Notes');
  assert.ok(fileProgress(c).fresh);
  assert.equal(harvest([c,c]).counts.shop,1);
  for(const change of [{status:'running'},{status:'cancelled'},{error:'failed'},
    {activity:{id:'older',workRevisions:['e'.repeat(64)]}},{activity:null}]){
    const p=fileProgress({...c,...change});
    assert.equal(p.fresh,false);
    assert.ok(p.workshop);
  }
  for(const change of [{project:{id:'P'}},{workMode:'chat'},{workPermitFor:'B'},
    {workRevisions:['']},{workRevisions:[]},{workRevisions:null}]){
    const edited={...c,...change,messages:[{role:'assistant',text:'Done, PR merged'}]};
    assert.equal(harvest([edited],{village:{overrides:[{conversationId:'A',stage:'complete'}]}}).rows.length,0);
  }
});

test('WV-04 require every step, count people once, and bind a merge to its job and repository',()=>{
  const step=conversationId=>({conversationId,status:'completed'});
  const run=(id,...actors)=>({id,status:'completed',completedAt:5,stepReceipts:actors.map(step)});
  const a=run('a','r','r'), b=run('b','r','s');
  const state={todos:{items:[{id:'t',runs:[a,b,a,b,{...a,id:'x',stepCount:3},
    {...a,id:'fail',status:'failed'},run('empty'),{...b,id:'y',stepReceipts:[step('r'),{status:'running',conversationId:'s'}]}]}]}};
  assert.deepEqual(harvest([],state).counts,{shop:0,field:1,bridge:1,light:0});
  const url='https://github.com/test/birds/pull/1';
  const job={kind:'publish',id:'j',url,repoId:'r'};
  const github={state:'merged',mergeSha:'1'.repeat(40),headSha:'a'.repeat(40),fetchedAt:100};
  const pr={url,github,jobId:'j',repoId:'r'};
  const count=p=>harvest([],{projects:{items:[{id:'p',jobs:[job,job],pullRequests:[p,p]}]}}).counts.light;
  assert.equal(count(pr),1);
  for(const patch of [{repoId:'other'},{jobId:'other'},{url:url+'1'}]) assert.equal(count({...pr,...patch}),0);
  for(const patch of [{state:'open'},{state:'closed'},{stale:true},{error:'failed'},{headSha:null},{mergeSha:''}])
    assert.equal(count({...pr,github:{...github,...patch}}),0);
});

test('WV-06/07 one inspectable common term, no reading of prompts or unpermitted records',()=>{
  const a=shop('A','ＹＯＬＯＺＵ export'), b=shop('B','yolozu comparison');
  Object.defineProperty(a,'messages',{get(){throw Error('should not read conversations');}});
  assert.equal(harvest([a,a]).link,undefined);
  assert.equal(harvest([a,{...b,workPermitFor:'A'}]).link,undefined);
  assert.equal(harvest([shop('x','新しい会話'),shop('y','新しい会話 2')]).link,undefined);
  const {link}=harvest([a,b,shop('C','YOLOZU inspect')]);
  assert.equal(link.term,'yolozu');
  assert.deepEqual(link.pair.map(x=>x.id),['A','B']);
});

test('WV-01–05/07 actual HTTP turn, real file, repeat reads, restart, revoke, and a solo and team job',async t=>{
  const f=await moduleFixture(t,{localWork:true,holdTurnCompletions:true,turnDelay:30});
  const [a,b]=f.chats;
  const id=a.id;
  const ok=async(route,input)=>{
    const result=await f.post(route,input);
    assert.equal(result.status,200,JSON.stringify(result.body).slice(0,180));
    return result.body;
  };
  const inspect=async()=>{
    const s=await f.state();
    return harvest(s.conversations,s);
  };
  await ok('resident-twin/configure',{enabled:false,sourceIds:[]});
  assert.equal((await authorizeWork(f,id)).status,200);
  assert.equal((await inspect()).rows.length,0);
  await ok('send',{id,text:'Make field notes',model:'fixture-model'});
  const find=s=>s.conversations.find(c=>c.id===id);
  await f.until(s=>find(s).status==='running');
  assert.equal((await inspect()).rows.length,0);
  // Simulate the provider's file effect, keeping real work permissions, inventory and persistence.
  await writeFile(join(f.dir,'data','workspace','chats',id,'birds.txt'),'wagtail');
  await f.update({holdTurnCompletions:false});
  const saved=await f.until(s=>fileProgress(find(s)).fresh);
  assert.equal(find(saved).status,'completed');
  const expected=await inspect();
  assert.equal(expected.counts.shop,1);
  const log=async()=> (await f.log()).filter(x=>['turn/start','thread/start','thread/resume'].includes(x.method));
  const before=await log();
  assert.equal(before.filter(x=>x.method==='turn/start').length,1);
  for(let i=0;i<12;i++) assert.deepEqual(await inspect(),expected);
  const files=await ok('resident-work/list',{id});
  const file=files.files.find(x=>x.name==='birds.txt');
  assert.equal(file.fromWork,true);
  assert.equal((await ok('resident-work/open',{id,version:file.version})).content,'wagtail');
  assert.deepEqual(await log(),before);
  await f.restart();
  assert.equal((await inspect()).counts.shop,1);
  await ok('conversation-mode',{id,mode:'chat'});
  assert.equal((await inspect()).counts.shop,0);
  assert.notEqual((await f.post('resident-work/open',{id,version:file.version})).status,200);
  for(const assignee of [{type:'chat',conversationId:b.id},{type:'party'}]){
    const item=await ok('todos/save',{title:'Field notes',description:'Record the birds.',assignee});
    await ok('todos/start',{id:item.id,model:'fixture-model'});
    await f.until(s=>s.todos.items.some(x=>x.id===item.id&&x.status==='done'));
  }
  assert.deepEqual((await inspect()).counts,{shop:0,bridge:1,field:1,light:0});
  await f.restart();
  assert.deepEqual((await inspect()).counts,{shop:0,bridge:1,field:1,light:0});
});
