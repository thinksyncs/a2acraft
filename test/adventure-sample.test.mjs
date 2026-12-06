import test from 'node:test';
import assert from 'node:assert/strict';
import {adventureProgress} from '../public/adventure-world.js';
import {createSampleReceiptStore, recordSampleVillageResult, sampleVillageAdventure} from '../public/adventure-sample.js';
import {projectVillageWorkRecords} from '../public/village-work-records.js';

const guide = {id:'guide', characterName:'Rei', title:'Guide', status:'completed', messages:[
  {id:'original', role:'user', text:'Earlier question'}, {id:'answer', role:'assistant', text:'Earlier answer'},
]};

test('the sample grants its first region and a traceable work result only on acceptance', () => {
  const chat = structuredClone(guide);
  const receipt = {startedAt:10, locale:'en'};
  assert.equal(sampleVillageAdventure(null, chat), null);
  for (const stale of [{startedAt:-1}, {...receipt,acceptedAt:'12'}, {...receipt,acceptedAt:5}, {...receipt,guideId:'missing'}]) {
    assert.equal(sampleVillageAdventure(stale, chat), null);
  }
  const offered = sampleVillageAdventure(receipt, chat);
  assert.equal(offered.candidate.title, 'Write a meeting note for the forest trip');
  assert.equal(adventureProgress(offered).level, 1);
  recordSampleVillageResult([chat], offered.journal[0]);
  assert.deepEqual(chat, guide);

  const accepted = sampleVillageAdventure({...receipt, acceptedAt:12}, chat);
  assert.equal(adventureProgress(accepted).nextRegionId, 'forest');
  assert.equal(accepted.candidate, null);
  const [result] = accepted.journal;
  recordSampleVillageResult([chat], result);
  recordSampleVillageResult([chat], result);
  assert.deepEqual(chat.messages.slice(0, 2), guide.messages);
  assert.equal(chat.messages.length, 4);
  const record = projectVillageWorkRecords({}, [chat]).find(row => row.title === result.title);
  assert.equal(record.status, 'completed');
  assert.equal(record.conversationId, chat.id);
  assert.equal(record.updatedAt, 12);
  assert.ok(record.evidence.some(item => item.detail === result.output));
});

test('collecting a sample during a conversation keeps the outstanding request last', () => {
  const chat = structuredClone(guide);
  chat.status = 'running';
  chat.messages.push({id:'outstanding', role:'user', text:'Unrelated question'});
  const [result] = sampleVillageAdventure({startedAt:20, acceptedAt:20, locale:'ja'}, chat).journal;
  recordSampleVillageResult([chat], result);
  assert.equal(chat.messages.at(-1).id, 'outstanding');
  assert.equal(chat.messages.at(-2).text, result.output);
  assert.equal(chat.status, 'running');
});

test('late starts and discards from other demo tabs cannot erase a collected result', () => {
  const data = new Map();
  const storage = {getItem:key=>data.get(key), setItem:(key,value)=>data.set(key,value), removeItem:key=>data.delete(key)};
  const owner = createSampleReceiptStore(storage);
  const staleStart = createSampleReceiptStore(storage);
  const offered = {startedAt:10, offerId:'one', locale:'ja', guideId:'demo1'};
  assert.equal(owner.replace(offered), true);
  const staleDiscard = createSampleReceiptStore(storage);
  const accepted = {...offered, acceptedAt:20};
  assert.equal(owner.replace(accepted), true);
  assert.equal(staleStart.replace({...offered, offerId:'two'}), false);
  assert.equal(staleDiscard.replace(null), false);
  assert.deepEqual(staleDiscard.current, accepted);
  assert.deepEqual(createSampleReceiptStore(storage).current, accepted);
});

test('a blocked browser store still permits playing and collecting within the page', () => {
  const storage = {getItem:()=>null, setItem:()=>{throw Error('storage unavailable');}};
  const tab = createSampleReceiptStore(storage);
  const offer = {startedAt:9,locale:'en'};
  assert.equal(tab.replace(offer), true);
  assert.equal(tab.refresh(), false);
  assert.equal(tab.replace({...offer, acceptedAt:10}), true);
  assert.equal(tab.replace(null), false);
  assert.equal(tab.current.acceptedAt,10);
});

test('an accepted record for a missing demo guide cannot lock the start button', () => {
  const data=new Map([['a2acraft-demo-village-adventure-v1-accepted',JSON.stringify({startedAt:1,acceptedAt:2,guideId:'gone'})]]);
  const storage={getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)};
  const store=createSampleReceiptStore(storage);
  assert.equal(store.current,null);
  const valid={startedAt:5,guideId:'demo1',locale:'ja'};
  assert.equal(store.replace(valid),true);
  assert.equal(store.replace({...valid,acceptedAt:6}),true);
  assert.equal(createSampleReceiptStore(storage).current.guideId,'demo1');
});
