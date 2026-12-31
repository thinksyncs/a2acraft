import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,rmdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {moduleFixture} from './modules-fixture.mjs';

async function ok(f,route,data) {
  const {status,body}=await f.post(route,data);
  assert.equal(status,200,body.error);
  return body;
}
const route='village/council';
const view=f=>ok(f,route,{action:'view'});
const request=(v,action,fields={})=>({action,revision:v.revision,topic:'guidance',stamp:v.topics[0].stamp,...fields});
const turns=async f=>(await f.log()).filter(x=>x.method==='turn/start').length;
async function talk(f,id,text,answer) {
  await f.update({parentReply:answer});
  await ok(f,'send',{id,text,model:'fixture-model'});
  await f.until(s=>s.conversations.some(c=>c.id===id&&c.status==='completed'&&c.messages.some(x=>x.text===text)));
}

test('real server: encounter, ordinary answers, one-shot intervention and durable peace',async t=>{
  const f=await moduleFixture(t,{gptParent:true,encounterReplies:{
    OPENING:'私は神託を信じます。',REPLY:JSON.stringify({message:'自分で確かめたい。',task:null})
  }});
  await ok(f,'resident-twin/configure',{enabled:false,sourceIds:[]});
  for(const path of ['/','/village-beliefs.js','/village-council.js','/village-council.css']){
    const asset=await fetch(f.origin+path);
    assert.equal(asset.status,200,path);
    if(path==='/')assert.match(await asset.text(),/id="village-council"/);
  }
  const [a,b,c]=f.chats.map(x=>x.id);
  const empty=await view(f);
  assert.equal(empty.revision,0);
  assert.equal(empty.topics[0].people.length,0);
  await ok(f,'encounters/settings',{enabled:true});
  await ok(f,'encounters/contact',{conversationIds:[a,b],model:'fixture-model'});
  await f.until(s=>s.encounters.encounters.some(e=>e.status==='completed'));
  const meeting=await view(f);
  assert.equal(meeting.topics[0].status,'conflict');
  assert.deepEqual(meeting.topics[0].people.map(p=>p.evidence[0].source),['meeting','meeting']);
  await talk(f,a,'PRIVATE-1','祈りが届いた。');
  await talk(f,b,'PRIVATE-2','自分で判断します。');
  await talk(f,c,'PRIVATE-3','I trust the oracle.');
  assert.equal((await view(f)).topics[0].positive,1);
  await talk(f,c,'PRIVATE-4','神託に従います。');
  const v=await view(f),before=await f.state(),rpc=await turns(f);
  assert.equal(v.topics[0].positive,2);
  assert.equal((await f.post(route,request(meeting,'mediate'))).status,400);
  assert.equal((await f.post(route,request(v,'reveal',{actor:'missing',sign:1}))).status,400);
  const file=join(f.dir,'data','village-council.json');
  await mkdir(file+'.tmp');
  assert.notEqual((await f.post(route,request(v,'miracle'))).status,200);
  assert.deepEqual(await view(f),v);
  await rmdir(file+'.tmp');
  const both=await Promise.all([1,2].map(()=>f.post(route,request(v,'oracle',{sign:1}))));
  assert.deepEqual(both.map(r=>r.status).sort(),[200,400]);
  const guided=await view(f);
  assert.equal(guided.revision,1);
  assert.equal(guided.topics[0].status,'conflict');
  const personal=await ok(f,route,request(guided,'reveal',{actor:c,sign:-1}));
  assert.equal(personal.topics[0].positive,1);
  assert.equal(personal.topics[0].people.find(p=>p.id===a).nudge,1);
  const peace=await ok(f,route,request(personal,'mediate'));
  assert.equal(peace.topics[0].status,'truce');
  assert.deepEqual(peace.topics[0].people,personal.topics[0].people);
  const after=await f.state();
  assert.deepEqual(after.conversations,before.conversations);
  assert.deepEqual(after.todos,before.todos);
  assert.equal(await turns(f),rpc);
  await talk(f,a,'A separate issue','一緒に働きたい。');
  assert.equal((await view(f)).topics[0].status,'truce');
  await talk(f,b,'A new observation','自分で決めます。');
  const renewed=await view(f);
  assert.equal(renewed.topics[0].status,'conflict');
  const final=await ok(f,route,request(renewed,'miracle'));
  assert.equal(final.spring,true);
  assert.equal(final.topics[0].status,'truce');
  assert.equal(final.revision,4);
  assert.doesNotMatch(await readFile(file,'utf8')+JSON.stringify(final),/PRIVATE|神託|自分で|trust the oracle/);
  await f.restart({connect:false});
  assert.deepEqual(await view(f),final);
  assert.equal(await turns(f),rpc+2);
});

test('a completed solo TODO is experience, not a second vote from the generated answer',async t=>{
  const f=await moduleFixture(t,{gptParent:true,parentReply:'一緒に働きたい。'});
  await ok(f,'resident-twin/configure',{enabled:false,sourceIds:[]});
  const id=f.chats[0].id;
  const item=await ok(f,'todos/save',{title:'Count tools',description:'Count the spades.',assignee:{type:'chat',conversationId:id}});
  await ok(f,'todos/start',{id:item.id,model:'fixture-model'});
  await f.until(s=>s.todos.items.some(item=>item.status==='done'));
  const work=(await view(f)).topics[1];
  assert.equal(work.people.length,1);
  assert.equal(work.people[0].own,-1);
  assert.equal(work.people[0].evidence[0].source,'job');
});

test('residents petition off screen and remember a delayed acknowledgement without a command',async t=>{
  const f=await moduleFixture(t,{gptParent:true});
  await ok(f,'resident-twin/configure',{enabled:false,sourceIds:[]});
  const [a,b,c]=f.chats.map(x=>x.id);
  let seq=0;
  const trust=id=>talk(f,id,'private trust '+(++seq),'私は神託を信じます。');
  const check=()=>talk(f,b,'private doubt '+(++seq),'自分の目で確かめたい。');
  await check();await trust(a);
  assert.equal((await view(f)).topics[0].petition,null);
  await trust(a);
  const first=await view(f);
  const petition=first.topics[0].petition;
  assert.equal(petition.actor,a);
  assert.equal(petition.waited,0);
  const listen=v=>request(v,'listen',{actor:a,petitionId:petition.id});
  const file=join(f.dir,'data','village-council.json');
  await assert.rejects(readFile(file),{code:'ENOENT'});
  await talk(f,c,'Unrelated subject','一緒に働きたい。');
  assert.deepEqual((await view(f)).topics[0],first.topics[0]);
  // Three new events between visits. The other believer is not the petitioner.
  await trust(c);await check();await trust(c);
  const third=await view(f);
  assert.equal(third.topics[0].petition.waited,3);
  assert.equal(third.topics[0].positive,2);
  await check();
  const late=await view(f);
  const topic=late.topics[0];
  assert.equal(topic.positive,1);
  assert.equal(topic.petition.waited,4);
  assert.equal(topic.petition.id,petition.id);
  assert.deepEqual(topic.people.filter(p=>p.doubt).map(p=>p.id),[a]);
  const actor=topic.people.find(p=>p.id===a);
  assert.deepEqual([actor.own,actor.nudge,actor.stance],[2,0,1]);
  assert.deepEqual(await view(f),late);
  const before=await f.state(),rpc=await turns(f);
  for(const wrong of [listen(first),{...listen(late),actor:c},{...listen(late),petitionId:'wrong'},
      {...listen(late),sign:1}]){
    assert.equal((await f.post(route,wrong)).status,400);
  }
  await mkdir(file+'.tmp');
  assert.equal((await f.post(route,listen(late))).status,400);
  await rmdir(file+'.tmp');
  assert.deepEqual(await view(f),late);
  const replies=await Promise.all([1,2].map(()=>f.post(route,listen(late))));
  assert.deepEqual(replies.map(r=>r.status).sort(),[200,400]);
  const heard=await view(f),answered=heard.topics[0];
  assert.equal(heard.revision,1);
  assert.equal(answered.positive,2);
  assert.equal(answered.status,'conflict');
  assert.equal(answered.petition,null);
  assert.deepEqual(answered.answer,{id:petition.id,actor:a,waited:4,action:'listen'});
  assert.deepEqual(answered.people.find(p=>p.id===a).evidence,actor.evidence);
  assert.deepEqual(heard.topics[1],late.topics[1]);
  assert.equal((await f.post(route,listen(heard))).status,400);
  assert.doesNotMatch(await readFile(file,'utf8'),/private|神託|自分|turn:|fixture/);
  const after=await f.state();
  assert.deepEqual(after.conversations,before.conversations);
  assert.deepEqual(after.todos,before.todos);
  assert.equal(await turns(f),rpc);
  await check();
  const later=await view(f);
  assert.deepEqual(later.topics[0].answer,answered.answer);
  assert.equal(later.topics[0].petition,null);
  await f.restart({connect:false});
  assert.deepEqual(await view(f),later);
  assert.equal(await turns(f),rpc+1);
});
