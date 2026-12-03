import test from 'node:test';
import assert from 'node:assert/strict';
import {findTwinPair,generateTwinDialogue} from '../resident-twin.mjs';

const chat = (id, text, extra={}) => ({id,title:'Same project',characterName:id,messages:[
  {id:id+'-user',role:'user',text}],...extra});
const tram = chat('alice','富山の路面電車の時刻表から、乗り換え時間の短い駅を調べたい。');
const museum = chat('bob','路面電車の週末の時刻表を使って、美術館に間に合う出発時刻を考えたい。');
const fish = chat('chris','川でアユの産卵場所を観察しました。');

test('related residents are selected from recent visible statements with stable evidence and a deterministic pair key',()=>{
  const pair = findTwinPair([fish,museum,tram]);
  assert.deepEqual(pair.sourceIds,['alice','bob']);
  assert.ok(['路面電車','時刻表'].includes(pair.topic));
  assert.deepEqual(pair.sources.map(s=>s.messageId),['alice-user','bob-user']);
  assert.equal(findTwinPair([museum,fish,tram]).key,pair.key);
  assert.equal(findTwinPair([museum,fish,tram],{excludedKeys:[pair.key]}),null);
  const revised = findTwinPair([tram, chat('bob', museum.messages[0].text+'列車をもう一本。')]);
  assert.ok(revised);
  assert.equal(findTwinPair([tram,fish]),null);
  const changed = findTwinPair([tram, chat('bob',museum.messages[0].text.replace('美術館','市役所'))]);
  assert.equal(changed.key,pair.key);
  assert.notEqual(changed.signature,pair.signature);
});

test('different language and synonym can provide evidence for a common subject',()=>{
  const pair = findTwinPair([chat('A','静岡の出発時刻を運行ダイヤで見たい。'),chat('B','The timetable for the evening ferry is hard to read.')]);
  assert.ok(pair);assert.equal(pair.topic,'運行ダイヤ');
  assert.deepEqual(pair.sources.map(source=>source.messageId),['A-user','B-user']);
});

test('titles, generic work terms, prior twins, tool-only records and duplicate original threads never seed a conversation',()=>{
  const one=chat('a','Please review this project and check the results.'),two=chat('b','Please check this project and review the results.');
  assert.equal(findTwinPair([one,two]),null);
  assert.equal(findTwinPair([tram,{...museum,residentTwin:{}}]),null);
  assert.equal(findTwinPair([tram,{...museum,migration:{source:'resident-twin'}}]),null);
  assert.equal(findTwinPair([{...tram,threadId:'existing'},{...museum,migration:{sourceThreadId:'existing'}}]),null);
  assert.equal(findTwinPair([tram,{...museum,messages:[{role:'assistant',channel:'analysis',text:tram.messages[0].text},{role:'tool',text:'時刻表についての処理'}]}]),null);
  assert.equal(findTwinPair([tram,chat('B','# AGENTS.md instructions for work\n路面電車の時刻表を見せて')]),null);
});

test('selected excerpts redact supported credentials, exclude attachments, and cap prompt inputs',async()=>{
  const token='ghp_'+'x'.repeat(36);
  const pair=findTwinPair([chat('a','The invoice covers transport. '+token),chat('b','This invoice includes the facility rental.')]);
  assert.ok(pair);assert.ok(!JSON.stringify(pair.sources).includes(token));
  const result=await generateTwinDialogue(pair,{locale:'en',available:async()=>false,complete:()=>assert.fail('no engine')});
  assert.equal(result.method,'local-excerpts');
  assert.deepEqual(result.lines.map(l=>l.sourceId),pair.sourceIds);
  for(const [i,line] of result.lines.entries()) assert.ok(line.text.includes(pair.sources[i].excerpt));
  assert.match(result.question,/invoice/iu);
});

test('model turns hear the previous speaker and the resulting question is derived from the dialogue',async()=>{
  const pair=findTwinPair([tram,museum]);const inputs=[];
  const replies=['路面電車の乗り換えには何分かかりますか？','美術館に間に合うには週末の時刻表で出発時刻を確認します。','週末の時刻表で乗り換えと美術館到着を両立できる便はありますか？'];
  const result=await generateTwinDialogue(pair,{available:async()=>true,complete:async({messages})=>{
    inputs.push(messages);return replies[inputs.length-1];
  }});
  assert.equal(result.method,'bundled');assert.equal(inputs.length,3);
  assert.ok(inputs[1][1].content.includes(replies[0]));
  assert.ok(inputs[2][1].content.includes(replies[1]));
  assert.equal(result.question,replies[2]);
  assert.ok(!inputs[0][1].content.includes(fish.messages[0].text));
});

test('invalid model output falls back to attributed excerpts; cancellation never creates a fallback chat',async()=>{
  const pair=findTwinPair([tram,museum]);
  const bad=await generateTwinDialogue(pair,{available:async()=>true,complete:async()=>''});
  assert.equal(bad.method,'local-excerpts');
  const abort=new AbortController();
  await assert.rejects(generateTwinDialogue(pair,{signal:abort.signal,available:async()=>true,complete:async()=>{
    abort.abort();return '中断済みの文章です。';
  }}),{name:'AbortError'});
});

test('the second resident never adopts facts belonging only to the first and invented times cannot seed a question', async()=>{
  const pair=findTwinPair([tram,museum]);
  const replies=['乗り換え時間が短い駅を調べます。','富山駅で乗り換えて美術館に行きたいです。','美術館には9:15に着きますか？'];
  const result=await generateTwinDialogue(pair,{available:async()=>true,complete:async()=>replies.shift()});
  assert.equal(result.method,'bundled');
  assert.ok(result.lines[1].text.includes(museum.messages[0].text));
  assert.ok(!result.lines[1].text.includes('富山駅'));
  assert.match(result.question,/乗り換え.*美術館/);
  assert.ok(!result.question.includes('9:15'));
});

test('cancelling the model availability check prevents even an excerpt-based result',async()=>{
  const pair=findTwinPair([tram,museum]),abort=new AbortController();
  await assert.rejects(generateTwinDialogue(pair,{signal:abort.signal,available:async()=>{
    abort.abort();return false;
  }}),{name:'AbortError'});
});
