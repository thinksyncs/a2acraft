import test from 'node:test';
import assert from 'node:assert/strict';
import {projectVillage} from '../public/village-model.js';
import {familyView, transitionFamily} from '../resident-family.mjs';

const person = (id, text) => ({id, characterName:id, status:'completed', messages:[{id:'source-' + id, role:'user', text}]});
const initial = () => [person('A','今日は遅い。図書館がもう閉まっている。'), person('B','駅のロッカーは夜も使える。')];
const context = {now:5, familyId:'book', childId:'C'};
const proposal = {action:'propose', parentIds:['A','B'], promise:'夜でも本を読めるようにしよう'};
const start = rows => transitionFamily(rows, proposal, context).family;

function act(rows, action, fields = {}, ids = context) {
  const owner = rows.find(c => c.family?.id === ids.familyId);
  const {id, revision} = owner.family;
  const output = transitionFamily(rows, {action, id, revision, ...fields}, ids);
  owner.family = output.family;
  if (output.child) rows.push({
    ...person(ids.childId, output.child.question), familyOriginId:id, familyTraits:output.child.traits,
    residentTwin:{method:'family-diary'}, migration:{source:'resident-twin'},
    messages:[{id:'q',role:'assistant',text:output.child.question,residentQuestion:true,origin:'resident-twin'}],
  });
  return output.family;
}
function write(rows, actorId, focus, skill, ids = context) {
  const family = familyView(rows).families.find(f => f.id === ids.familyId);
  const {digest, messageId} = family.options.find(o => o.excerpt.includes(focus));
  return act(rows, 'write', {actorId, focus, skill, messageId, digest}, ids);
}
function pages() {
  const rows = initial();
  rows[0].family = start(rows);
  act(rows, 'accept', {actorId:'B'});
  write(rows, 'A', '図書館', 'research');
  write(rows, 'B', 'ロッカー', 'build');
  return rows;
}
function turn(c, suffix, extra = {}) {
  c.messages.push({id:'u'+suffix, role:'user', text:'夜の本棚を考えて。', ...extra},
    {id:'a'+suffix, role:'assistant', text:'受付は駅にしよう。'});
}
const canGrow = rows => familyView(rows).families[0].canGrow;

test('ED-01,02 no automatic, imported, empty, related, same-thread or busy marriage', () => {
  for (const change of [{migration:{}}, {residentTwin:{}}, {messages:[]}, {status:'running'},
    {familyOriginId:'orphan'}, {project:{}}, {threadId:'same'}]) {
    const rows = initial();
    rows[0].threadId = 'same';
    Object.assign(rows[1],change);
    assert.throws(() => start(rows));
  }
  const rows = initial();
  assert.throws(() => transitionFamily(rows,{...proposal,parentIds:['A','A']},context));
  for (const child of rows) child.familyOriginId = 'origin'+child.id;
  for (const id of ['A','B']) {
    rows.push({...person('parent'+id, '音楽'),family:{
      id:'origin'+id, childId:id, parentIds:['parent'+id, 'shared'],stage:'independent',entries:[],
    }});
  }
  rows.push(person('shared','祭り'));
  assert.throws(() => start(rows));
  rows.at(-2).family.parentIds[1]='unrelated';
  rows.push(person('unrelated','花火'));
  assert.equal(start(rows).stage,'proposed');
});

test('ED-03 exact second sentence survives new messages, but edited source blocks birth', () => {
  const rows = pages();
  assert.equal(rows[0].family.entries[0].excerpt,'図書館がもう閉まっている。');
  for (let i=0;i<35;i++) turn(rows[0],i);
  const changed = structuredClone(rows);
  changed[0].messages[0].text='今日は遅い。別の図書館に行く。';
  assert.throws(() => act(changed,'birth'),/出典/);
  assert.equal(changed.length,2);
  act(changed,'reset');
  assert.equal(changed[0].family.entries.length,0);
  assert.equal(act(rows,'birth').stage,'infant');
});

test('ED-03,08 only visible, redacted passages and exact selected words enter the diary', () => {
  const rows = initial();
  const token = 'sk-'+'A'.repeat(24);
  rows[0].messages.push({id:'commentary',role:'assistant',channel:'commentary',text:'PRIVATE'},
    {id:'tools',role:'tool',text:'PRIVATE'}, {id:'note',role:'user',text:'Read café. '+token});
  rows[0].family=start(rows);
  act(rows,'accept',{actorId:'B'});
  const [{options}] = familyView(rows).families;
  assert.ok(!JSON.stringify(options).includes(token));
  assert.doesNotMatch(JSON.stringify(options),/PRIVATE/);
  const option = options.find(o=>o.messageId === 'note');
  const form = {...option, actorId:'A', focus:'café', skill:'review'};
  for (const wrong of [{actorId:'B'},{skill:'shell'},{focus:'other'}, {focus:' '},{messageId:'source-A'}]) {
    assert.throws(()=>act(rows,'write',{...form,...wrong}));
  }
  act(rows,'write',{...form,excerpt:'forged'});
  assert.equal(rows[0].family.entries[0].excerpt,'Read café.');
  rows[1].messages[0].text='Same CAFÉ or another library?';
  assert.throws(()=>write(rows,'B','CAFÉ','design'));
  rows[1].messages[0].text='Read café.';
  assert.throws(()=>write(rows,'B','Read','design'));
});

test('ED-04,05 both parents contribute to a stable and separate question', () => {
  const rows=pages(), before=structuredClone(rows);
  const {id,revision}=rows[0].family;
  const input={action:'birth',id,revision,workPermitFor:'A',model:'ignored'};
  const result=transitionFamily(rows,input,context);
  assert.deepEqual(rows,before);
  assert.deepEqual(result,transitionFamily(rows,input,context));
  assert.deepEqual(result.child.traits.interests,['図書館','ロッカー']);
  assert.deepEqual(result.child.traits.skills,['research','build']);
  assert.match(result.child.question,/図書館.*ロッカー.*？/u);
  assert.doesNotMatch(JSON.stringify(result.child),/もう閉まって|夜も使える|workPermit|ignored/);
  assert.throws(()=>transitionFamily(rows,input,{...context,childId:'A'}));
  for (const color of ['hair','eyes']) assert.match(result.child.traits[color],/^#[a-f0-9]{6}$/);
  const perspectives = new Set(Array.from({length:20},(_,i) =>
    transitionFamily(rows,input,{...context,childId:'child-'+i}).child.traits.outlook));
  assert.equal(perspectives.size,3);
});

test('ED-06 scheduled, partial, stale, failed and unfinished turns cannot advance a child', () => {
  const rows=pages();
  act(rows,'birth');
  const child=rows[2];
  for (const extra of [{scheduleId:'x'},{partyQuestId:'a'},{sentAs:{}},{steer:true}]) {
    turn(child,child.messages.length,extra);
    assert.equal(canGrow(rows),false);
  }
  turn(child,10);
  child.messages.at(-1).channel='commentary';
  assert.throws(()=>act(rows,'grow'));
  child.messages.at(-1).channel='final';
  for (const status of ['running','cancelled','failed']) {
    child.status=status;
    assert.equal(canGrow(rows),false);
    assert.throws(()=>act(rows,'grow'));
  }
  child.status='completed';
  assert.deepEqual(act(rows,'grow').firstTurn,{userId:'u10',answerId:'a10'});
  turn(child,11);
  const lesson={mentorId:'B',lesson:'本棚の図面を描いた'};
  child.status='running';
  assert.throws(()=>act(rows,'learn',lesson));
  child.status='completed';
  assert.throws(()=>act(rows,'learn',{...lesson,mentorId:'other'}));
  act(rows,'learn',lesson);
  child.messages.push({role:'assistant',text:'再試行',id:'retry'});
  assert.equal(canGrow(rows),false);
  assert.throws(()=>act(rows,'complete',{result:'skip'}));
  assert.throws(()=>act(rows,'leave'));
  turn(child,12);
  assert.throws(()=>act(rows,'complete',{result:' '}));
  assert.deepEqual(act(rows,'complete',{result:'予約手順を設計した'}).soloTurn,{userId:'u12',answerId:'a12'});
  assert.throws(()=>act(rows,'birth'));
});

test('ED-07 independent child can pass inherited colour to a grandchild without losing provenance', () => {
  const rows=pages();
  const original=act(rows,'birth');
  const child=rows[2];
  turn(child,1);
  act(rows,'grow');
  act(rows,'learn',{mentorId:'A',lesson:'調査'});
  turn(child,2);
  act(rows,'complete',{result:'駅の地図を描いた'});
  rows.push(person('D','町の公園を歩こう。'));
  const ids={now:50, familyId:'second',childId:'E'};
  const propose=()=>transitionFamily(rows,{...proposal,parentIds:['C','D']},ids).family;
  assert.throws(propose);
  act(rows,'leave');
  child.family=propose();
  act(rows,'accept',{actorId:'D'},ids);
  write(rows,'C','本棚','design',ids);
  write(rows,'D','公園','research',ids);
  const second=act(rows,'birth',{},ids);
  assert.equal(second.traits.hair,original.traits.hair);
  assert.equal(child.familyOriginId,'book');
  assert.deepEqual(familyView(rows).families.map(f=>f.childId),['C','E']);
});

test('ED-07 a diary about building software is not evidence of an actual project', () => {
  const chat = {id:'born', familyOriginId:'book', title:'Diary · build × software',
    messages:[{id:'question',role:'assistant',residentQuestion:true,text:'Can we build software together?'}]};
  const village = projectVillage([chat]);
  assert.equal(village.stats.population,1);
  assert.equal(village.stats.projects,0);
  chat.messages.push({id:'task',role:'user',text:'Build a calendar app.'});
  assert.equal(projectVillage([chat]).stats.projects,1);
});
