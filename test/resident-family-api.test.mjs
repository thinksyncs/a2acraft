import test from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {mkdir,readFile,rmdir} from 'node:fs/promises';
import path from 'node:path';
import {authorizeWork,moduleFixture} from './modules-fixture.mjs';
import {projectVillage} from '../public/village-model.js';
import {findGrowthPair} from '../resident-growth.mjs';

const view = async f => {
  const response = await fetch(f.origin+'/api/resident-family');
  assert.equal(response.status,200);
  return response.json();
};
const current = async f => (await view(f)).families[0];
const action = (family,act,fields={}) => ({id:family.id,revision:family.revision,action:act,...fields});
const submit = (f,input) => f.post('resident-family',input);
async function save(f,input) {
  const reply = await submit(f,input);
  assert.equal(reply.status,200,reply.body.error);
  return reply.body;
}
async function advance(f,family,act,fields) {
  const result = await save(f,action(family,act,fields));
  const next = result.families.find(item=>item.id===family.id);
  assert.equal(next.revision,family.revision+1);
  return next;
}
async function talk(f,id,text,approval={}) {
  const reply = await f.post('send',{id,text,model:'fixture-model',...approval});
  assert.equal(reply.status,200,reply.body.error);
  await f.until(state=>state.conversations.some(chat=>chat.id===id && chat.status==='completed' &&
    chat.messages.some(row=>row.role==='user' && row.text===text)));
}
const proposal = (f,epoch=0) => ({
  action:'propose',parentIds:f.chats.slice(0,2).map(chat=>chat.id),locale:'en',promise:'Keep a shared notebook.',epoch
});
async function residents(t) {
  const f = await moduleFixture(t);
  assert.equal((await f.post('resident-twin/configure',{enabled:false,sourceIds:[]})).status,200);
  await talk(f,f.chats[0].id,'At the station the library closes too early for PRIVATEALPHA.');
  await talk(f,f.chats[1].id,'At the station lockers stand empty at night for PRIVATEBETA.');
  return f;
}
function entry(family,index) {
  const focus = ['library','lockers'][index];
  const option = family.options.find(row=>row.excerpt.includes(focus));
  assert.ok(option,'an excerpt from the next parent must be selectable');
  return {messageId:option.messageId,digest:option.digest,actorId:family.parentIds[index],focus,skill:['research','design'][index]};
}
async function diary(f) {
  let [family] = (await save(f,proposal(f))).families;
  assert.equal(family.stage,'proposed');
  family = await advance(f,family,'accept',{actorId:family.parentIds[1]});
  assert.equal(family.stage,'married');
  for(const index of [0,1]) family = await advance(f,family,'write',entry(family,index));
  return family;
}
const births = async f => {
  const reply = await f.post('inbox');
  assert.equal(reply.status,200);
  return reply.body.items.filter(item=>item.type==='chat.born');
};
const turns = async f => (await f.log()).filter(entry=>entry.method==='turn/start');

test('ED-02–08 family diary creates one isolated chat, grows on fresh turns and can start a second family',async t=>{
  const f = await residents(t);
  const [a,b,c] = f.chats;
  assert.equal((await authorizeWork(f,a.id)).status,200);
  const initial = await f.state();
  const pages = await diary(f);
  assert.equal((await f.state()).residentTwin.population,2);
  const family = await advance(f,pages,'birth');
  assert.equal(family.stage,'infant');
  const state = await f.state();
  assert.equal(state.residentTwin.population,3);
  assert.equal(state.residentTwin.enabled,false);
  const child = state.conversations.find(chat=>chat.id===family.childId);
  assert.equal(child.familyOriginId,family.id);
  assert.deepEqual(child.familyTraits,family.traits);
  assert.deepEqual(child.familyTraits.interests,['library','lockers']);
  assert.deepEqual(child.familyTraits.skills,['research','design']);
  assert.equal(child.messages.length,1);
  assert.equal(child.messages[0].text,family.question);
  assert.equal(child.messages[0].residentQuestion,true);
  assert.match(family.question,/library/);
  assert.match(family.question,/lockers/);
  assert.doesNotMatch(JSON.stringify(child),/PRIVATEALPHA|PRIVATEBETA/);
  assert.equal(child.residentTwin.method,'family-diary');
  assert.deepEqual(child.residentTwin.sources.map(row=>[row.id,row.messageId]),pages.entries.map(row=>[row.id,row.messageId]));
  assert.equal(child.workPermitFor,undefined);
  assert.notEqual(child.workMode,'work');
  assert.equal(child.threadId,null);
  assert.equal(child.migration.shareApproved,false);
  assert.equal(child.migration.contextSent,false);
  assert.equal(child.apiProvider,undefined);
  assert.deepEqual(state.chatGroups.items.find(row=>row.id===child.chatGroup.id).conversationIds,[child.id]);
  for(const parent of [a,b]) {
    const {family:ignored,...actual} = state.conversations.find(row=>row.id===parent.id);
    assert.deepEqual(actual,initial.conversations.find(row=>row.id===parent.id));
  }
  assert.equal((await submit(f,action(family,'grow'))).status,400);
  assert.equal((await f.post('send',{id:child.id,text:'Read on',model:'fixture-model'})).status,400);
  assert.equal((await turns(f)).length,2,'no model calls initiated by diary or unapproved continuation');
  await talk(f,child.id,'What would you do?',{allowImportedContext:true,importedContextVersion:child.migration.sourceDigest});
  const request = JSON.stringify((await turns(f)).at(-1));
  assert.match(request,/library/);
  assert.doesNotMatch(request,/PRIVATEALPHA|PRIVATEBETA/);
  const grown = await advance(f,await current(f),'grow');
  assert.equal(grown.stage,'child');
  const youth = await advance(f,grown,'learn',{mentorId:b.id,lesson:'Drew a town map together.'});
  assert.equal(youth.stage,'youth');
  assert.equal((await submit(f,action(youth,'complete',{result:'Old turn'}))).status,400);
  await talk(f,child.id,'Plan a reading room alone.');
  const adult = await advance(f,await current(f),'complete',{result:'Found a reading room.'});
  assert.equal(adult.stage,'adult');
  const before = projectVillage((await f.state()).conversations);
  const independent = await advance(f,adult,'leave');
  assert.equal(independent.stage,'independent');
  assert.equal(independent.childId,child.id);
  const after = projectVillage((await f.state()).conversations);
  assert.equal(after.stats.population,3);
  assert.deepEqual(after.projects,before.projects);
  await talk(f,c.id,'I watch the stars.');
  const next = await save(f,{...proposal(f),parentIds:[child.id,c.id]});
  assert.equal(next.families.length,2);
  const second = next.families.find(row=>row.id!==family.id);
  assert.equal(second.stage,'proposed');
  await f.restart({connect:false});
  const restored = (await f.state()).conversations.find(chat=>chat.id===child.id);
  assert.equal(restored.family.id,second.id);
  assert.equal(restored.familyOriginId,family.id);
  assert.deepEqual(restored.familyTraits,child.familyTraits);
  assert.deepEqual((await view(f)).families.find(row=>row.id===family.id),independent);
});

test('ED-04,09 storage failure, concurrent births, lost response and restart retain a single child and notification',async t=>{
  const f = await residents(t);
  const pages = await diary(f);
  const input = action(pages,'birth');
  const file = path.join(f.dir,'data','conversations.json');
  const temporary = path.join(f.dir,'data','conversations.tmp');
  const original = await readFile(file,'utf8');
  const owner = JSON.parse(original).find(chat=>chat.id===pages.parentIds[0]);
  assert.equal(owner.family.options,undefined);
  assert.equal(owner.family.canGrow,undefined);
  await mkdir(temporary);
  try {
    const failed = await submit(f,input);
    assert.equal(failed.status,400);
    assert.match(failed.body.error,/save the diary/);
    assert.equal(await readFile(file,'utf8'),original);
    assert.deepEqual(await current(f),pages);
    assert.equal((await f.state()).residentTwin.population,2);
    assert.equal((await births(f)).length,0);
  } finally { await rmdir(temporary); }
  const attempts = await Promise.all([submit(f,input),submit(f,input)]);
  assert.deepEqual(attempts.map(reply=>reply.status).sort(),[200,400]);
  const disk = JSON.parse(await readFile(file,'utf8'));
  const children = disk.filter(row=>row.familyOriginId===pages.id);
  assert.equal(children.length,1);
  assert.equal(disk.find(row=>row.id===owner.id).family.childId,children[0].id);
  const inbox = await births(f);
  assert.deepEqual(inbox.map(item=>item.source.conversationId),[children[0].id]);
  await f.restart({connect:false});
  assert.equal((await submit(f,input)).status,400);
  assert.equal((await current(f)).childId,children[0].id);
  assert.equal((await f.state()).residentTwin.population,3);
  assert.deepEqual(await births(f),inbox);
  assert.equal((await turns(f)).length,2);
});

test('ED-01–03 decline survives reload, stale proposals, wrong actors and altered sources are rejected',async t=>{
  const f = await residents(t);
  const [a,b] = f.chats;
  const first = proposal(f);
  const [pending] = (await save(f,first)).families;
  assert.equal((await submit(f,action(pending,'accept',{actorId:a.id}))).status,400);
  assert.equal((await submit(f,{...first,parentIds:[b.id,a.id]})).status,400);
  const declined = await save(f,action(pending,'decline',{actorId:b.id}));
  assert.equal(declined.families.length,0);
  await f.restart({connect:false});
  assert.equal((await submit(f,first)).status,400);
  assert.equal((await view(f)).candidates.find(row=>row.id===a.id).epoch,1);
  const [second] = (await save(f,proposal(f,1))).families;
  const pair = await advance(f,second,'accept',{actorId:b.id});
  const firstEntry = entry(pair,0);
  assert.equal((await submit(f,action(pair,'write',{...firstEntry,digest:'stale'}))).status,400);
  const one = await advance(f,pair,'write',firstEntry);
  assert.equal((await submit(f,action(one,'birth'))).status,400);
  const reset = await advance(f,one,'reset');
  assert.deepEqual(reset.entries,[]);
  assert.equal((await f.state()).residentTwin.population,2);
});

test('ED-01 automatic dialogue and exploration keep their own origin, without a family',async t=>{
  const f = await residents(t);
  const sourceIds = proposal(f).parentIds;
  await f.post('resident-twin/configure',{enabled:true,sourceIds,locale:'en'});
  await f.post('resident-twin/run');
  const {conversations} = await f.state();
  const twin = conversations.find(chat=>chat.residentTwin);
  assert.ok(twin);
  assert.equal(twin.familyOriginId,undefined);
  const roots = conversations.filter(row=>sourceIds.includes(row.id));
  assert.ok(findGrowthPair([...roots,twin],roots));
  assert.equal(findGrowthPair([...roots,{...twin,familyOriginId:'synthetic'}],roots),null);
  const result = await view(f);
  assert.deepEqual(result.families,[]);
  assert.equal(result.candidates.some(item=>item.id===twin.id),false);
});

test('ED-11–13 letters and replies survive failed saves, races, restarts and a second household',async t=>{
  const f=await residents(t);
  const [a,b,c]=f.chats;
  let book=await advance(f,await diary(f),'birth');
  const lesson={prompt:'合言葉は？',answer:'つきのたね！'};
  book=await advance(f,book,'teachVoice',lesson);
  const recall=async page=>{
    const reply=await f.post('resident-voice',{id:page.id,revision:page.revision,prompt:lesson.prompt});
    assert.equal(reply.status,200);
    assert.equal(reply.body.answer,lesson.answer);
  };
  const child=(await f.state()).conversations.find(row=>row.id===book.childId);
  await talk(f,child.id,'First conversation.',{allowImportedContext:true,importedContextVersion:child.migration.sourceDigest});
  book=await advance(f,book,'grow');
  book=await advance(f,book,'learn',{mentorId:b.id,lesson:'Private lesson.'});
  await talk(f,child.id,'Private task.');
  book=await advance(f,book,'complete',{result:'Private achievement.'});
  book=await advance(f,book,'leave');
  const quote=book.letterOptions.find(o=>o.turn==='solo');
  assert.equal(quote.messageId,book.soloTurn.answerId);
  const letter=action(book,'letter',{actorId:child.id,parentId:a.id,stance:'keep',note:'Leave a shelf outside.',
    messageId:quote.messageId,digest:quote.digest,workPermitFor:child.id,text:'FORGED'});
  const file=path.join(f.dir,'data','conversations.json'), temporary=path.join(f.dir,'data','conversations.tmp');
  const readBook=async()=>(await view(f)).families.find(item=>item.id===book.id);
  async function commitOnce(input) {
    const before=await readBook(), original=await readFile(file,'utf8'), calls=await turns(f);
    await mkdir(temporary);
    try {
      const failed=await submit(f,input);
      assert.equal(failed.status,400);
      assert.match(failed.body.error,/save the diary/);
      assert.equal(await readFile(file,'utf8'),original);
      assert.deepEqual(await readBook(),before);
    } finally { await rmdir(temporary); }
    const attempts=await Promise.all([submit(f,input),submit(f,input)]);
    assert.deepEqual(attempts.map(x=>x.status).sort(),[200,400]);
    const next=await readBook();
    assert.equal(next.revision,before.revision+1);
    assert.equal(next.stage,'independent');
    const persisted=JSON.parse(await readFile(file,'utf8')).find(row=>row.id===a.id).family;
    assert.deepEqual(persisted.letter,next.letter);
    assert.equal(persisted.letterOptions,undefined);
    assert.equal(persisted.replyOptions,undefined);
    await f.restart();
    assert.equal((await submit(f,input)).status,400);
    assert.deepEqual(await readBook(),next);
    assert.deepEqual(await turns(f),calls,'saving and replaying must never prompt any model');
    return next;
  }
  const before=(await f.state()).conversations;
  const sealed=await commitOnce(letter);
  await recall(sealed);
  assert.ok(!sealed.letter.text.includes(lesson.answer));
  assert.equal(sealed.letter.quote.excerpt,quote.excerpt);
  assert.equal(sealed.letter.reply,undefined);
  assert.doesNotMatch(JSON.stringify(sealed.letter),/PRIVATEALPHA|PRIVATEBETA|Private|FORGED|workPermit/);
  assert.equal(sealed.letter.checkpoint,before.find(row=>row.id===a.id).messages.length);
  for(const chat of (await f.state()).conversations) {
    const old=before.find(row=>row.id===chat.id);
    assert.deepEqual(chat.messages,old.messages);
    assert.equal(chat.workPermitFor,old.workPermitFor);
  }

  // A failed turn can leave visible text behind. A later success must not validate it.
  const send=()=>f.post('send',{id:a.id,text:sealed.letter.text,model:'fixture-model'});
  await f.update({failTurnNumber:1});
  assert.equal((await send()).status,200);
  const failed=await f.until(s=>s.conversations.find(row=>row.id===a.id).status==='failed');
  assert.match(failed.conversations.find(row=>row.id===a.id).messages.at(-1).text,/Fixture partial/);
  // Let the next turn finish before its start acknowledgement. There is
  // then a final answer in the transcript with no matching user row.
  const timeout = process.env.DIARY_TEST_RPC_TIMEOUT === '1';
  const unrelated='Delayed unrelated request.';
  await f.update({holdTurnStartReplies:true});
  const pending=f.post('send',{id:a.id,text:unrelated,model:'fixture-model'});
  let orphan;
  try {
    const early=await f.until(s=>s.conversations.some(row=>row.id===a.id&&row.status==='completed'&&
      row.messages.at(-1)?.text==='Fixture result 2'));
    const parent=early.conversations.find(row=>row.id===a.id);
    assert.ok(!parent.messages.some(m=>m.text===unrelated));
    orphan=parent.messages.at(-1);
    assert.deepEqual((await readBook()).replyOptions,[],'a reply without its own request must not match a failed letter');
    if(timeout) {
      const error=await pending;
      assert.notEqual(error.status,200);
      assert.ok(error.body.error.includes('turn/start'),error.body.error);
    }
  } finally {
    await f.update({holdTurnStartReplies:false});
    await pending;
  }
  if(!timeout)assert.equal((await pending).status,200);
  await talk(f,a.id,'Unrelated topic.');
  assert.deepEqual((await readBook()).replyOptions,[]);
  await f.restart();
  assert.deepEqual((await readBook()).replyOptions,[]);
  const evidence=JSON.parse(await readFile(file,'utf8')).find(row=>row.id===a.id).messages;
  assert.equal(evidence.some(m=>m.text===unrelated),!timeout);
  const digest=createHash('sha256').update(JSON.stringify([a.id,orphan.id,orphan.text])).digest('hex');
  const invalid=action(sealed,'answerLetter',{actorId:a.id,messageId:orphan.id,digest});
  assert.equal((await submit(f,invalid)).status,400);
  assert.equal((await readBook()).letter.reply,undefined);
  await f.update({failTurnNumber:0});
  // A turn can complete with a progress update but no final answer.
  await f.update({commentaryOnly:true,holdTurnCompletions:true});
  assert.equal((await send()).status,200);
  assert.deepEqual((await readBook()).replyOptions,[]);
  await f.update({holdTurnCompletions:false});
  await f.until(s=>s.conversations.find(row=>row.id===a.id).status==='completed');
  assert.deepEqual((await readBook()).replyOptions,[]);
  await f.update({commentaryOnly:false});
  // A valid letter with a late acknowledgement must become selectable
  // only once both sides are durably associated with the same turn.
  await f.update({holdTurnStartReplies:true});
  const retry=send();
  let complete;
  try {
    complete=await f.until(s=>s.conversations.some(row=>row.id===a.id&&row.status==='completed'&&
      row.messages.at(-1)?.text==='Fixture result 2'&&row.messages.at(-1).id!==orphan.id));
    assert.deepEqual((await readBook()).replyOptions,[]);
  } finally {
    await f.update({holdTurnStartReplies:false});
    assert.equal((await retry).status,200);
  }
  const answer=complete.conversations.find(row=>row.id===a.id).messages.at(-1);
  await talk(f,c.id,'Watch the stars.');
  const {families}=await save(f,{...proposal(f),parentIds:[child.id,c.id]});
  const other=families.find(row=>row.id!==book.id);
  const [option]=(await readBook()).replyOptions;
  assert.equal(option.messageId,answer.id);
  assert.equal(option.excerpt,answer.text);
  const saved=await commitOnce(action(sealed,'answerLetter',{actorId:a.id,messageId:option.messageId,
    digest:option.digest,excerpt:'FORGED'}));
  await recall(saved);
  assert.equal(saved.letter.reply.excerpt,answer.text);
  const persistedParent=JSON.parse(await readFile(file,'utf8')).find(row=>row.id===a.id);
  const user=persistedParent.messages.find(row=>row.id===saved.letter.reply.userId);
  assert.ok(user.replyTurnId);
  assert.equal(user.replyTurnId,answer.replyTurnId);
  assert.notEqual(orphan.replyTurnId,answer.replyTurnId);
  assert.deepEqual((await view(f)).families.find(row=>row.id===other.id),other);
  assert.deepEqual((await births(f)).map(row=>row.source.conversationId),[child.id]);

  if(process.env.DIARY_SOAK_MINUTES) {
    const {soak}=await import('../scripts/diary_eval/soak.mjs');
    const check=async index=>{
      await talk(f,a.id,'Unrelated follow-up '+index);
      await recall(saved);
      assert.deepEqual(await readBook(),saved);
      assert.equal((await submit(f,invalid)).status,400);
      assert.deepEqual((await births(f)).map(row=>row.source.conversationId),[child.id]);
      const rows=JSON.parse(await readFile(file,'utf8'));
      assert.deepEqual(rows.find(row=>row.id===a.id).family.letter,saved.letter);
      assert.equal(rows.filter(row=>row.familyOriginId===saved.id).length,1);
    };
    await soak(Number(process.env.DIARY_SOAK_MINUTES),check);
    await f.restart();
    await check('after restart');
  }
});

test('HP-01–06 local lessons survive restart without starting a provider or growing the child',async t=>{
  const f=await residents(t), pages=await diary(f);
  const sample={prompt:'合言葉は？',answer:'つきのたね！'};
  const ask=book=>f.post('resident-voice',{id:book.id,revision:book.revision,prompt:sample.prompt});
  const count=(await turns(f)).length;
  assert.equal((await ask(pages)).status,400);
  assert.equal((await submit(f,action(pages,'teachVoice',sample))).status,400);
  const born=await advance(f,pages,'birth');
  const original=await ask(born);
  assert.equal(original.status,200);
  assert.notEqual(original.body.answer,sample.answer);
  const taught=await advance(f,born,'teachVoice',sample);
  assert.equal((await submit(f,action(born,'resetVoice'))).status,400);
  assert.equal((await submit(f,action(taught,'teachVoice',{...sample,answer:'X'}))).status,400);
  assert.equal((await ask(taught)).body.answer,sample.answer);
  assert.equal((await turns(f)).length,count);
  await f.restart({connect:false});
  const saved=await current(f);
  assert.equal(saved.revision,taught.revision);
  assert.equal(saved.stage,'infant');
  assert.equal(saved.canGrow,false);
  assert.equal((await ask(saved)).body.answer,sample.answer);
  const reset=await advance(f,saved,'resetVoice');
  assert.deepEqual((await ask(reset)).body,original.body);
});

test('HP-07–11 a parent can answer without training, growing or disclosing the child',async t=>{
  const f=await residents(t), [a,b,c]=f.chats;
  const born=await advance(f,await diary(f),'birth');
  const taught=await advance(f,born,'teachVoice',{prompt:'合言葉は？',answer:'つきのたね！'});
  const actorId=born.childId, prompt='そらはなぜあおい？';
  const child=async()=> (await f.state()).conversations.find(chat=>chat.id===actorId);
  const before=(await child()).messages, count=(await turns(f)).length;
  const ask=(book,q)=>f.post('resident-voice',{id:book.id,revision:book.revision,prompt:q});
  assert.equal((await ask(taught,'合言葉は!')).body.suggestParent,false);
  assert.equal((await ask(taught,prompt)).body.suggestParent,true);
  const choose=action(taught,'askParent',{actorId,parentId:a.id,prompt});
  for(const changes of [{actorId:b.id},{parentId:c.id},{prompt:'合言葉は！'},{revision:born.revision}]){
    assert.equal((await submit(f,{...choose,...changes})).status,400);
  }
  const [pending]=(await save(f,choose)).families;
  assert.equal((await submit(f,choose)).status,400);
  assert.equal((await submit(f,{...choose,revision:pending.revision,parentId:b.id})).status,400);
  assert.equal((await ask(pending,prompt)).body.suggestParent,false);
  const {text}=pending.consultation;
  assert.ok(text.includes(prompt));
  assert.doesNotMatch(text,/PRIVATE|library|lockers|つきのたね|Keep a shared/);
  assert.equal((await turns(f)).length,count);
  await f.update({gptParent:true});
  await f.restart();
  assert.deepEqual(await current(f),pending);
  const gpt={model:'gpt-fixture'};
  assert.equal((await f.post('send',{id:a.id,text,model:'fixture-model'})).status,400);
  assert.equal((await turns(f)).length,count);
  await talk(f,b.id,text,gpt);
  await talk(f,a.id,text+' Edited',gpt);
  assert.equal((await current(f)).parentAdvice,null);
  await talk(f,a.id,text,gpt);
  const answered=await current(f);
  assert.match(answered.parentAdvice?.excerpt??'',/Fixture result/);
  assert.equal(answered.parentLessonStatus,'unsupported');
  assert.equal((await submit(f,action(answered,'learnParent',{actorId,...answered.parentAdvice}))).status,400);
  assert.deepEqual(await current(f),answered);
  assert.deepEqual(answered.voiceLessons,taught.voiceLessons);
  assert.deepEqual((await child()).messages,before);
  assert.equal(answered.stage,'infant');
  assert.equal(answered.canGrow,false);
  await f.restart();
  assert.deepEqual(await current(f),answered);
  const closed=await advance(f,answered,'closeParent',{actorId});
  assert.ok(!closed.consultation&&!closed.parentAdvice);
  const again=await advance(f,closed,'askParent',{actorId,parentId:a.id,prompt});
  assert.notEqual(again.consultation.id,pending.consultation.id);
  assert.equal(again.parentAdvice,null);
  assert.equal((await turns(f)).length,count+3);
});

test('HP-12–13 a single confirmed excerpt is replayed, saved once and remembered after restart',async t=>{
  const f=await residents(t), [a,b]=f.chats;
  const born=await advance(f,await diary(f),'birth');
  const prompt='そらはなぜあおい？', actorId=born.childId, answer='あおいひかりがちらばるからだよ。';
  const ask=book=>f.post('resident-voice',{id:book.id,revision:book.revision,prompt});
  const original=(await ask(born)).body;
  assert.notEqual(original.answer,answer);
  await f.update({gptParent:true,parentReply:answer+'別の話。'});
  await f.restart();
  const pending=await advance(f,born,'askParent',{actorId,parentId:a.id,prompt});
  assert.equal((await submit(f,action(pending,'learnParent',{actorId}))).status,400);
  await talk(f,a.id,pending.consultation.text,{model:'gpt-fixture'});
  const answered=await current(f), {messageId,digest}=answered.parentAdvice;
  assert.equal(answered.parentLessonStatus,'ready');
  assert.equal(answered.parentAdvice.excerpt,answer);
  assert.equal((await ask(answered)).body.answer,original.answer);
  assert.equal(answered.voiceLessons,undefined);
  const count=(await turns(f)).length;
  const accept=action(answered,'learnParent',{actorId,messageId,digest,prompt:'偽の問い',answer:'うそ'});
  for(const bad of [{actorId:b.id},{revision:born.revision},{messageId:'other'},{digest:'other'}])
    assert.equal((await submit(f,{...accept,...bad})).status,400);
  assert.deepEqual(await current(f),answered);

  const temporary=path.join(f.dir,'data','conversations.tmp');
  await mkdir(temporary);
  try {
    const failure=await submit(f,accept);
    assert.notEqual(failure.status,200);
    assert.match(failure.body.error,/Could not save/);
    assert.deepEqual(await current(f),answered);
  } finally {await rmdir(temporary);}
  await f.restart();
  assert.deepEqual(await current(f),answered);
  const [saved]=(await save(f,accept)).families;
  assert.equal((await submit(f,accept)).status,400);
  assert.equal(saved.revision,answered.revision+1);
  assert.deepEqual(saved.voiceLessons,[[prompt,answer]]);
  assert.ok(!saved.consultation&&!saved.parentAdvice);
  assert.deepEqual(saved.traits,born.traits);
  assert.equal(saved.stage,born.stage);
  await f.restart({connect:false});
  assert.deepEqual(await current(f),saved);
  assert.deepEqual((await ask(saved)).body,{answer,suggestParent:false,source:'parent'});
  assert.equal((await turns(f)).length,count);
  const reset=await advance(f,saved,'resetVoice');
  assert.deepEqual((await ask(reset)).body,original);
});

test('HP-12 a pending parent answer cannot replace a manually taught normalized question',async t=>{
  const f=await residents(t), [a]=f.chats;
  const born=await advance(f,await diary(f),'birth'), actorId=born.childId;
  await f.update({gptParent:true,parentReply:'あおいひかり。'});
  await f.restart();
  const pending=await advance(f,born,'askParent',{actorId,parentId:a.id,prompt:'そら？'});
  await advance(f,pending,'teachVoice',{prompt:'ソラ！',answer:'ひろいね。'});
  await talk(f,a.id,pending.consultation.text,{model:'gpt-fixture'});
  const answered=await current(f);
  assert.equal(answered.parentLessonStatus,'known');
  assert.equal((await submit(f,action(answered,'learnParent',{actorId,...answered.parentAdvice}))).status,400);
  assert.deepEqual(await current(f),answered);
  const closed=await advance(f,answered,'closeParent',{actorId});
  assert.deepEqual(closed.voiceLessons,[['ソラ！','ひろいね。']]);
});

test('HP-15–18 consultation, confirmed knowledge and alias approval have independent effects',async t=>{
  const f=await residents(t),[a,b]=f.chats;
  const born=await advance(f,await diary(f),'birth'), actorId=born.childId;
  const prompt='あさのかねはいつなる？', answer='あさのろくじだよ。', alias='あさのかねはなんじ？', other='よるのかねはいつなる？';
  const ask=async (book,text)=>(await f.post('resident-voice',{id:book.id,revision:book.revision,prompt:text})).body;
  const baseline=await ask(born,other);
  assert.equal(baseline.source,'unknown');
  const request={actorId,parentId:a.id,prompt};
  const draft=await advance(f,born,'askParent',request);
  const closed=await advance(f,draft,'closeParent',{actorId});
  assert.deepEqual(closed.consultationCounts,{opened:1,replied:0,taught:0,linked:0});
  assert.equal(closed.voiceSources,undefined);
  await f.update({gptParent:true,parentReply:answer});
  await f.restart();
  const question=await advance(f,closed,'askParent',request);
  const reply=async book=>{
    await talk(f,a.id,book.consultation.text,{model:'gpt-fixture'});
    return current(f);
  };
  const ready=await reply(question);
  assert.equal(ready.consultationCounts.replied,0);
  assert.equal(ready.voiceLessons,undefined);
  const taught=await advance(f,ready,'learnParent',{actorId,...ready.parentAdvice});
  const [record]=taught.voiceSources;
  assert.equal(record.kind,'parent');
  assert.equal(record.parentId,a.id);
  assert.equal(record.messageId,ready.parentAdvice.messageId);
  assert.equal(record.consultationId,question.consultation.id);
  assert.deepEqual(await ask(taught,other),baseline);
  assert.equal((await ask(taught,alias)).suggestParent,true);
  const comparison={...request,prompt:alias,compareDigest:record.digest};
  for(const invalid of [{parentId:b.id},{compareDigest:'forged'},{prompt}]){
    assert.equal((await submit(f,action(taught,'askParent',{...comparison,...invalid}))).status,400);
  }
  let book=taught;
  for(const verdict of ['DIFFERENT','UNSURE','SAME. Other text','SAME\nDIFFERENT']){
    await f.update({parentReply:verdict});
    book=await advance(f,book,'askParent',{...comparison,prompt:other});
    book=await reply(book);
    assert.equal(book.parentLessonStatus,verdict==='DIFFERENT'?'different':'unclear');
    for(const operation of ['learnParent','approveAlias'])
      assert.equal((await submit(f,action(book,operation,{actorId,...book.parentAdvice}))).status,400);
    book=await advance(f,book,'closeParent',{actorId});
    assert.deepEqual(await ask(book,other),baseline);
    assert.deepEqual(book.voiceSources,taught.voiceSources);
  }
  await f.update({parentReply:'SAME'});
  const comparing=await advance(f,book,'askParent',comparison);
  assert.ok(comparing.consultation.text.includes(alias)&&comparing.consultation.text.includes(prompt));
  assert.ok(!comparing.consultation.text.includes(answer));
  const pending=await reply(comparing);
  assert.equal(pending.parentLessonStatus,'alias');
  assert.equal((await ask(pending,alias)).source,'unknown');
  const accept=action(pending,'approveAlias',{actorId,...pending.parentAdvice,prompt:other});
  for(const bad of [{digest:'forged'},{messageId:'other'},{actorId:b.id},{revision:book.revision}])
    assert.equal((await submit(f,{...accept,...bad})).status,400);
  const [linked]=(await save(f,accept)).families;
  assert.equal((await submit(f,accept)).status,400);
  assert.deepEqual(linked.voiceLessons,[[prompt,answer]]);
  assert.deepEqual(linked.consultationCounts,{opened:7,replied:6,taught:1,linked:1});
  assert.equal(linked.voiceSources[0].aliases[0].prompt,alias);
  const sent=(await turns(f)).length;
  await f.restart({connect:false});
  assert.deepEqual(await current(f),linked);
  assert.deepEqual(await ask(linked,alias),{answer,source:'alias',suggestParent:false});
  assert.deepEqual(await ask(linked,other),baseline);
  assert.equal((await turns(f)).length,sent);
  const manual=await advance(f,linked,'teachVoice',{prompt,answer:'あさのはちじだよ。'});
  assert.equal((await ask(manual,prompt)).source,'manual');
  assert.equal((await ask(manual,alias)).source,'unknown');
  assert.deepEqual(manual.voiceSources,[{kind:'manual',prompt}]);
  assert.deepEqual(manual.traits,born.traits);
  assert.equal(manual.stage,'infant');
});

test('HP-19–21 own completed turns can alter the next topic without changing a lesson or birth traits',async t=>{
  const f=await residents(t),[a,b]=f.chats;
  const born=await advance(f,await diary(f),'birth'),actorId=born.childId;
  const child=(await f.state()).conversations.find(row=>row.id===actorId);
  assert.deepEqual(born.experienceOptions,[]);
  const taught=await advance(f,born,'teachVoice',{prompt:'ひみつは？',answer:'おほしさま。'});
  await f.update({gptParent:true,parentReply:'I watched Saturn and the moon. I counted stars.'});
  await talk(f,actorId,'First observation',{allowImportedContext:true,importedContextVersion:child.migration.sourceDigest});
  const grown=await advance(f,taught,'grow');
  const [passage,second]=grown.experienceOptions;
  assert.ok(passage.excerpt.includes('Saturn'));
  const note={actorId,...passage,choice:'more',focus:'Saturn',excerpt:'FORGED'};
  for(const bad of [{actorId:a.id},{digest:'other'},{userId:'other'},{focus:'Venus'},{choice:'teach'}])
    assert.equal((await submit(f,action(grown,'rememberExperience',{...note,...bad}))).status,400);
  const temporary=path.join(f.dir,'data','conversations.tmp');
  await mkdir(temporary);
  try{
    assert.equal((await submit(f,action(grown,'rememberExperience',note))).status,400);
    assert.deepEqual(await current(f),grown);
  }finally{await rmdir(temporary);}
  const commit=action(grown,'rememberExperience',note);
  const results=await Promise.all([submit(f,commit),submit(f,commit)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
  const active=await current(f);
  assert.deepEqual(active.currentTopics[0],{topic:'Saturn',source:'experience',score:1});
  assert.equal(active.experiences[0].excerpt,passage.excerpt);
  assert.deepEqual(active.voiceLessons,taught.voiceLessons);
  assert.deepEqual(active.traits,born.traits);
  assert.equal(active.stage,'child');
  assert.equal((await submit(f,action(active,'rememberExperience',{...note,...second,focus:'stars'}))).status,400);
  const youth=await advance(f,active,'learn',{mentorId:b.id,lesson:'Using a telescope.'});
  await f.update({parentReply:'I looked at the library.'});
  await talk(f,actorId,'My own task');
  const adult=await advance(f,youth,'complete',{result:'Compared readings.'});
  const rest=await advance(f,adult,'rememberExperience',{...adult.experienceOptions[0],actorId,choice:'rest',focus:'library'});
  assert.deepEqual(rest.currentTopics.map(o=>o.topic),['Saturn','lockers']);
  const home=await advance(f,rest,'leave');
  await f.update({parentReply:'I began birdwatching.'});
  await talk(f,actorId,'After leaving home');
  const next=await current(f);
  const observed=await advance(f,home,'rememberExperience',{...next.experienceOptions[0],actorId,choice:'more',focus:'birdwatching'});
  assert.equal(observed.currentTopics[0].topic,'birdwatching');
  assert.deepEqual(observed.traits,born.traits);
  await f.restart({connect:false});
  assert.deepEqual(await current(f),observed);
  const reset=await advance(f,observed,'resetVoice');
  assert.deepEqual(reset.experiences,observed.experiences);
  assert.deepEqual(reset.currentTopics,observed.currentTopics);
  assert.ok(!reset.voiceSources&&!reset.voiceLessons);
  const fresh=await advance(f,reset,'teachVoice',{prompt:'ひみつは？',answer:'おほしさま。'});
  const cleared=await advance(f,fresh,'resetExperience',{actorId});
  assert.deepEqual(cleared.currentTopics,born.currentTopics);
  assert.deepEqual(cleared.voiceLessons,taught.voiceLessons);
  assert.equal(cleared.stage,'independent');
});

test('village counts the diary child’s own choice once, excluding birth traits and taught words',async t=>{
  const f=await residents(t);
  const born=await advance(f,await diary(f),'birth'),actorId=born.childId;
  const child=(await f.state()).conversations.find(c=>c.id===actorId);
  const voices=async()=>{
    const result=await f.post('village/council',{action:'view'});
    assert.equal(result.status,200);
    return result.body.topics[0].people;
  };
  const taught=await advance(f,born,'teachVoice',{prompt:'なにをしんじる？',answer:'しんたくをしんじます。'});
  assert.deepEqual(await voices(),[]);
  await f.update({gptParent:true,parentReply:'I read a story about prayer today.'});
  await talk(f,actorId,'First observation',{allowImportedContext:true,importedContextVersion:child.migration.sourceDigest});
  const grown=await advance(f,taught,'grow');
  assert.deepEqual(await voices(),[]);
  const selected=await advance(f,grown,'rememberExperience',{actorId,...grown.experienceOptions[0],choice:'more',focus:'prayer'});
  const [p]=await voices();
  assert.equal(p.id,actorId);
  assert.equal(p.own,1);
  assert.equal(p.convinced,false);
  assert.deepEqual(p.evidence.map(e=>e.source),['diary']);
  const reset=await advance(f,selected,'resetExperience',{actorId});
  assert.deepEqual(reset.traits,born.traits);
  assert.deepEqual(await voices(),[]);
});
