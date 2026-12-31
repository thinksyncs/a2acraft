import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {observeVillage,councilView,newCouncil,intervene} from '../public/village-beliefs.js';
import {VillageCouncil} from '../village-council.mjs';

function village(){
  const chats=['a','b','c'].map(id=>({id,messages:[]}));
  const input={chats,encounters:[],items:[]};
  let at=0;
  function say(id,sign){
    const n=++at;
    const text=sign===1?'神託を信じたいです。':'自分で決めたい。';
    chats.find(c=>c.id===id).messages.push({id:'q'+n,role:'user',villageTurnId:String(n)},
      {id:'r'+n,role:'assistant',text,villageTurnId:String(n),createdAt:n});
  }
  const view=(s=newCouncil())=>councilView(observeVillage(input),s,JSON.stringify);
  const act=(action,fields={},s=newCouncil(),index=0)=>{
    const v=view(s),t=v.topics[index];
    return intervene(s,v,{topic:t.id,stamp:t.stamp,revision:s.revision,action,...fields});
  };
  return {input,view,act,say};
}

test('one event counts once for a whole group, with a stable representative and independent topics',()=>{
  const {input,view,act,say}=village();
  say('a',1);say('a',1);say('b',-1);
  const initial=view().topics[0].petition;
  const meet={id:'crossing',updatedAt:4,participants:['b','a'],status:'completed',turns:[
    {conversationId:'a',text:'神託を信じます。'},{conversationId:'b',text:'自分で判断します。'}]};
  input.encounters=[meet,meet,{...meet,id:'other',status:'failed'}];
  const run=(id,workers,n)=>({id,status:'completed',completedAt:n,steps:workers.map(conversationId=>({conversationId,status:'completed'}))});
  input.items=[{runs:[run('solo',['b'],1),run('pair',['a','c'],2),run('pair2',['c','a'],3),
    run('team',['c','a','a'],4),run('team',['c','a','a'],4)]}];
  const v=view(),[guidance,work]=v.topics;
  assert.equal(guidance.petition.id,initial.id);
  assert.equal(guidance.petition.waited,1);
  assert.equal(work.petition.actor,'a');
  assert.equal(work.petition.waited,1);
  input.chats.reverse();input.items[0].runs.reverse();
  assert.deepEqual(view(),v);
  const workHeard=act('listen',{actor:'a',petitionId:work.petition.id},newCouncil(),1);
  assert.equal(view(workHeard).topics[1].answer.waited,1);
  assert.deepEqual(view(workHeard).topics[0],guidance);
});

test('no answer by proxy or withdrawal, a testimony ending the rift allows a genuinely new petition',()=>{
  const {view,act,say}=village();
  say('b',-1);say('b',-1);say('a',1);
  const nudged=act('reveal',{actor:'a',sign:1});
  assert.equal(view(nudged).topics[0].petition,null);
  say('a',1);
  const first=view(nudged).topics[0].petition;
  assert.ok(first);
  for(const state of [act('oracle',{sign:0},nudged),act('reveal',{actor:'b',sign:-1},nudged)]){
    assert.deepEqual(view(state).topics[0].petition,first);
    assert.equal(view(state).topics[0].answer,null);
  }
  for(const [action,fields] of [['reveal',{actor:'a',sign:-1}],['oracle',{sign:1}],['mediate'],['miracle']]){
    const t=view(act(action,fields)).topics[0];
    assert.equal(t.answer.action,action);
    assert.equal(t.petition,null);
  }
  const response=act('listen',{actor:'a',petitionId:first.id});
  say('b',1);say('b',1);
  assert.equal(view().topics[0].petition,null);
  assert.equal(view(response).topics[0].status,'calm');
  say('b',-1);
  const second=view(response).topics[0].petition;
  assert.equal(second.waited,0);
  assert.notEqual(first.id,second.id);
  assert.throws(()=>act('listen',{actor:'a',petitionId:first.id},response));
  say('a',-1);
  assert.equal(view(response).topics[0].petition,null);
});

test('long silence is bounded, strong beliefs survive and work does not spread doubt',()=>{
  const {view,say}=village();
  say('a',1);say('a',1);say('a',1);
  for(let i=0;i<200;i++)say('b',-1);
  const t=view().topics[0];
  assert.equal(t.petition.waited,4);
  assert.equal(t.people[0].doubt,true);
  assert.equal(t.people[0].convinced,true);
  assert.equal(t.people[0].own,3);
  assert.equal(t.people[1].doubt,false);
  assert.equal(view().topics[1].petition,null);
});

test('an older saved truce is honored and a corrupt answer is never silently discarded',async t=>{
  const {input,say}=village();
  say('a',1);say('a',1);say('b',-1);
  const {createHash}=await import('node:crypto');
  const members=observeVillage(input)[0].members;
  const legacy=newCouncil();
  legacy.revision=1;legacy.last={action:'mediate',topic:'guidance'};
  legacy.topics[0].truce=createHash('sha256').update(JSON.stringify([members,[]])).digest('hex');
  const dir=await mkdtemp(join(tmpdir(),'petitions-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'village-council.json');
  await writeFile(file,JSON.stringify(legacy));
  const store=await new VillageCouncil(dir,()=>input).load();
  assert.equal(store.view().topics[0].status,'truce');
  assert.equal(store.view().topics[0].petition,null);
  assert.equal(await readFile(file,'utf8'),JSON.stringify(legacy));
  legacy.topics[0].answer={id:'invalid',waited:9,actor:'a',action:'listen'};
  await writeFile(file,JSON.stringify(legacy));
  await assert.rejects(new VillageCouncil(dir,()=>input).load(),/village-council.json/);
  assert.equal(await readFile(file,'utf8'),JSON.stringify(legacy));
});
