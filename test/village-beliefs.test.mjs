import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {observeVillage,councilView,newCouncil,intervene} from '../public/village-beliefs.js';
import {VillageCouncil} from '../village-council.mjs';
import {villageLifeAt,paintVillageLife} from '../public/village-life.js';

function pair(n,text='神託を信じます。',ask={},answer={}){
  return [
    {role:'user',id:'q'+n,text:'神託を信じます。',villageTurnId:String(n),...ask},
    {role:'assistant',id:'a'+n,createdAt:n,villageTurnId:String(n),text,...answer}
  ];
}
const chat=(id,...pairs)=>({id,messages:pairs.flat()});
const view=(chats,state=newCouncil(),other={})=>councilView(observeVillage({chats,...other}),state,JSON.stringify);
const apply=(state,v,action,fields={})=>intervene(state,v,
  {action,topic:'guidance',stamp:v.topics[0].stamp,revision:v.revision,...fields});

test('a vote requires a direct confirmed voice and a single clear direction',()=>{
  const ignore=[
    ...['神託','神託を信じますか？','「神託を信じます」と言われた。','神託を信じます。自分で試す。',
      'If I trust the oracle.','I trust the oracle?','> I trust the oracle.','Nothing here.'].map((s,i)=>pair(i,s)),
    ...['localRecord','sentAs','parentConsultId','scheduleId','teamsDraftId','partyQuestId','steer'].map((k,i)=>pair(i+10,undefined,{[k]:true})),
    ...[{unconfirmedTurn:true},{villageTurnId:'mismatch'},{channel:'commentary'},{residentQuestion:true},
      {recipient:'tool'},{localRecord:true},{origin:'resident-twin'}].map((r,i)=>pair(i+30,undefined,{},r)),
    pair(50,undefined,{villageTurnId:undefined},{villageTurnId:undefined})
  ];
  const inputs=[chat('a',...ignore),{...chat('b',pair(60)),migration:{}},{...chat('c',pair(70)),project:{}}];
  assert.deepEqual(view(inputs).topics[0].people,[]);
  const [p]=view([chat('a',pair(1,'私はやっぱり神託を信じたいです。'),pair(1),pair(2,'しんたくをしんじます。'))]).topics[0].people;
  assert.equal(p.own,2);
  assert.equal(p.evidence.length,2);
});

test('faith can form, disappear and give way to conflict, without changing input history',()=>{
  const a=chat('a',pair(1),pair(2)),b=chat('b',pair(3,'I trust the oracle.'));
  const start=newCouncil(),first=view([a,b]);
  const boosted=apply(start,first,'oracle',{sign:1});
  assert.equal(view([a,b],boosted).topics[0].positive,1);
  b.messages.push(...pair(4,'祈ってよかった。'));
  assert.equal(view([a,b]).topics[0].positive,2);
  for(let i=5;i<=13;i++)b.messages.push(...pair(i,'自分の目で確かめたい。'));
  const before=structuredClone([a,b]);
  const split=view([a,b],boosted),t=split.topics[0];
  assert.equal(t.positive,1);
  assert.equal(t.negative,1);
  assert.equal(t.people[1].evidence.length,6);
  assert.equal(t.people[1].own,-3);
  const peaceful=apply(boosted,split,'mediate');
  assert.equal(view([b,a],peaceful).topics[0].status,'truce');
  assert.equal(view([a],peaceful).topics[0].status,'calm');
  const late=view([b,a,chat('late',pair(15))],peaceful).topics[0];
  assert.equal(late.status,'conflict');
  assert.equal(late.people.find(p=>p.id==='late').nudge,0);
  assert.deepEqual([a,b],before);
  assert.throws(()=>apply(boosted,split,'oracle',{sign:1}));
  assert.throws(()=>apply(boosted,split,'reveal',{actor:'a',sign:7}));
  assert.throws(()=>apply(boosted,split,'unknown'));
});

test('meetings and jobs are deduplicated per speaker or worker and exclude partial results',()=>{
  const chats=[chat('a'),chat('b'),chat('c')];
  const meeting={id:'m',participants:['a','b'],status:'completed',updatedAt:1,
    turns:['a','b','a'].map(conversationId=>({conversationId,text:conversationId==='a'?'協力したい。':'I work alone.'}))};
  const job={id:'run',status:'completed',completedAt:2,steps:['a','a','c'].map(conversationId=>({conversationId,status:'completed'}))};
  const rows=view(chats,newCouncil(),{encounters:[meeting,meeting,{...meeting,id:'rejected',status:'interrupted'}],
    items:[{runs:[job,job,{...job,id:'bad',status:'failed'},{...job,id:'paused',steps:[{status:'paused',conversationId:'a'}]}]}]});
  assert.equal(rows.topics[0].people.length,0);
  assert.deepEqual(rows.topics[1].people.map(p=>[p.id,p.own,p.evidence.map(e=>e.source)]),
    [['a',2,['job','meeting']],['b',-1,['meeting']],['c',1,['job']]]);
  assert.equal(rows.topics[1].status,'conflict');
});

test('the square keeps daily scenes and draws the spring beyond the truce',()=>{
  const chats=[chat('a',pair(1),pair(2)),chat('b',pair(3,'自分で決める。')),chat('c',pair(4),pair(5))];
  const v=view(chats);
  const state=apply(newCouncil(),v,'miracle');
  const draw=(time,data)=>{
    const scene=villageLifeAt(time,false,data),colors=new Set();
    paintVillageLife(new Proxy({},{get:(obj,k)=>obj[k]??(()=>{}),set:(obj,k,x)=>{obj[k]=x;colors.add(x);return true;}}),scene);
    return {scene,colors};
  };
  const split=draw(0,v);
  assert.equal(split.scene.story,'debate');
  assert.ok(split.colors.has('#ebae64')&&split.colors.has('#fff5ab'));
  assert.equal(draw(0,view(chats,state)).scene.story,'peace');
  chats[1].messages.push(...pair(6,'自分で確かめます。'));
  const active=view(chats,state);
  assert.equal(draw(0,active).scene.story,'debate');
  assert.equal(draw(16000,active).scene.story,'garden');
  assert.ok(draw(16000,active).colors.has('#68ddea'));
  assert.throws(()=>apply(state,active,'miracle'));
});

test('damaged saved decisions are rejected without overwriting the original file',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'council-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'village-council.json'),broken=newCouncil();
  broken.topics[0].influence=[['a',1],['a',-1]];
  await writeFile(file,JSON.stringify(broken));
  await assert.rejects(new VillageCouncil(dir,()=>({})).load(),/village-council.json/);
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')),broken);
});
