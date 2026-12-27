// Exercise the app's request builders with synthetic chats and in-process transports.
// A transcript match says nothing about an external model's memory or answer quality.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, realpath, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {familyView, transitionFamily} from '../resident-family.mjs';
import {localMessages} from '../local-inference.mjs';
import {prepareImportedHistoryInput} from '../imported-history-context.mjs';
import {createResponsesChat} from '../responses-chat.mjs';
import {createGeminiChat} from '../gemini-chat.mjs';

const words = ['図書館','ロッカー'];
const answer = '了解';

// Replay one transcript in three separate chat objects. Only the first chat
// belongs to the live family, the second has no family and the third has
// different metadata but exactly the same opening question.
function* examples() {
  const rows = words.map((word,i) => ({id:'p'+i,
    messages:[{id:'m'+i,role:'user',text:word+'と非公開の話'+i}]}));
  const context = {familyId:'book',childId:'c',now:1};
  function advance(action,fields={}) {
    const {id,revision} = rows[0].family || {};
    const update = transitionFamily(rows,{id,revision,action,...fields},context);
    rows[0].family = update.family;
    return update.child;
  }
  advance('propose',{parentIds:['p0','p1'],promise:'非公開の約束'});
  advance('accept',{actorId:'p1'});
  for (const [i,focus] of words.entries()) {
    const {messageId,digest} = familyView(rows).families[0].options[0];
    advance('write',{actorId:'p'+i,focus,skill:i?'design':'research',messageId,digest});
  }
  const {question,traits} = advance('birth');
  for (const word of words) assert.ok(question.includes(word));
  const family = {id:'c',familyTraits:traits,familyOriginId:'book',residentTwin:{question,method:'family-diary'},
    migration:{method:'resident-twin',contextSent:false,shareApproved:false},
    messages:[{role:'assistant',id:'q',text:question,origin:'resident-twin',residentQuestion:true}]};
  rows.push(family);
  const regular = {id:'c',messages:[{role:'assistant',id:'q',text:question}]};
  const altered = structuredClone(family);
  altered.familyTraits = {...traits,skills:['build','review'],interests:['影','鉛筆'],
    outlook:traits.outlook==='inventor'?'explorer':'inventor'};
  const chats = [family,regular,altered];
  for (let depth=0;depth<=12;depth++) {
    const prompt = '確認'+depth;
    yield {chats,question,prompt,depth};
    for (const chat of chats) {
      const ids=chat.familyOriginId?{replyTurnId:'t'+depth}:{};
      chat.messages.push({id:'u'+depth,role:'user',text:prompt,...ids},{id:'a'+depth,role:'assistant',text:answer,...ids});
      chat.status = 'completed';
    }
    if (depth===0) {
      advance('grow');
      advance('learn',{mentorId:'p0',lesson:'共同作業マーカー'});
      assert.equal(rows[0].family.lesson,'共同作業マーカー');
    }
  }
}

function checkPrivacy(value) {
  assert.doesNotMatch(JSON.stringify(value),/非公開|共同作業マーカー|鉛筆|"(?:inventor|helper|explorer|research|design|review|build)"/);
}

test('ED-05,08 local input includes the opening question only while it fits the history window',()=>{
  for (const {chats,question,prompt,depth} of examples()) {
    const [family,regular,altered] = chats.map(chat=>localMessages(chat,prompt));
    assert.deepEqual(family,regular,`ordinary chat at depth ${depth}`);
    assert.deepEqual(family,altered,`changed traits at depth ${depth}`);
    checkPrivacy(family);
    assert.equal(family.some(m=>m.content===question),depth<12,`local history at depth ${depth}`);
    if (depth===0) {
      const long = {...chats[0],messages:[chats[0].messages[0],
        {role:'user',text:'長'.repeat(6200)},{role:'assistant',text:'文'.repeat(6200)}]};
      assert.ok(!JSON.stringify(localMessages(long,prompt)).includes(question));
    }
  }
});

for (const [name,factory] of [['Responses',createResponsesChat],['Gemini',createGeminiChat]]) {
  test(`ED-05,08 ${name} only sees turns committed to this provider, with or without family traits`,async()=>{
    const bodies = [];
    const api = factory('synthetic-fixture',async (_,request)=>{
      const body = JSON.parse(request.body);
      bodies.push(body);
      return Response.json(body.input
        ? {status:'completed',output:[{type:'message',content:[{type:'output_text',text:answer}]}]}
        : {candidates:[{finishReason:'STOP',content:{parts:[{text:answer}]}}]});
    });
    for (const {chats,prompt,depth} of examples()) {
      bodies.length = 0;
      for (const chat of chats) {
        const result = await api.reply(chat,prompt,new AbortController().signal);
        result.commit();
      }
      assert.equal(bodies.length,chats.length);
      const [family,regular,altered] = bodies;
      assert.deepEqual(family,regular,`ordinary chat at depth ${depth}`);
      assert.deepEqual(family,altered,`changed traits at depth ${depth}`);
      checkPrivacy(family);
      for (const word of words) assert.ok(!JSON.stringify(family).includes(word));
      const texts = (family.input ?? family.contents).map(turn=>turn.content ?? turn.parts[0].text);
      const expected = [];
      for (let i=Math.max(0,depth-6);i<depth;i++) expected.push('確認'+i,answer);
      assert.deepEqual(texts,[...expected,prompt],`committed history at depth ${depth}`);
    }
  });
}

test('ED-05,08 Codex imports the child transcript once after approval, without inherited metadata',async t=>{
  // macOS can expose TMPDIR through /var, a symlink to /private/var.
  const cwd = await mkdtemp(join(await realpath(tmpdir()),'diary-context-'));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  for (const {chats:[family,regular,altered],question,depth} of examples()) {
    if (![0,1,11,12].includes(depth)) continue;
    const approved = chat=>({...chat,migration:{...chat.migration,shareApproved:true}});
    const first = await prepareImportedHistoryInput(approved(family),{cwd});
    assert.deepEqual(first,await prepareImportedHistoryInput(approved(altered),{cwd}));
    assert.deepEqual(await prepareImportedHistoryInput(regular,{cwd}),[]);
    checkPrivacy(first);
    assert.ok(first.some(item=>item.text.includes(question)),`first import at depth ${depth}`);
    const sent = approved(family);
    sent.migration.contextSent = true;
    assert.deepEqual(await prepareImportedHistoryInput(sent,{cwd}),[]);
  }
});

test('ED-13 local, Responses and Gemini persist matching IDs for each diary exchange',async()=>{
  const {session}=await import('../formal/session-fixture.mjs');
  for (const mode of ['local','responses','gemini']) {
    const parent={id:'B',messages:[]};
    const owner={id:'A',family:{letter:{parentId:parent.id}}};
    const service={model:'fixture',reply:async()=>({answer,commit(){}})};
    const app=session([owner,parent],{mode,localInference:{reply:async()=>answer},
      responsesChat:service,geminiChat:service});
    const ids=new Set();
    for (const requestId of ['first','again']) {
      const payload={text:'Same letter',model:'fixture',requestId,confirmed:true};
      await app.submitLocalConversation(parent,payload,mode==='local'?false:mode);
      const [request,response]=app.saved.at(-1).find(c=>c.id===parent.id).messages.slice(-2);
      assert.equal(request.role,'user');
      assert.equal(response.text,answer);
      assert.ok(request.replyTurnId,mode);
      assert.equal(request.replyTurnId,response.replyTurnId,mode);
      ids.add(request.replyTurnId);
    }
    assert.equal(ids.size,2,mode);
  }
});
