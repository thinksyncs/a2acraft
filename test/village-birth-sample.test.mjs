import test from 'node:test';
import assert from 'node:assert/strict';
import {setLocale} from '../public/i18n.js';
import {restoreVillageBirthSample, storeVillageBirthSampleRead, villageDemoChats} from '../public/village-demo.js';
import {villageResidentIdentity} from '../public/village-model.js';

test('the birth rehearsal has one map resident, two traceable sources and a durable sample receipt', async () => {
 const data = new Map();
 const storage = {getItem:key=>data.get(key) ?? null, setItem:(key,value)=>data.set(key,value), removeItem:key=>data.delete(key)};
 let reportId;
 for (const locale of ['ja','en']) {
  await setLocale(locale);
  const parents = villageDemoChats();
  assert.equal(parents.some(parent=>parent.residentTwin), false);
  const {chat, inbox} = restoreVillageBirthSample(parents, storage);
  assert.equal(chat.title,locale === 'ja' ? '川辺の読書散歩' : 'A riverside reading walk');
  const [report] = inbox.items;
  assert.equal(inbox.items.length, 1);
  assert.equal(report.source.conversationId, villageResidentIdentity(chat).conversationId);
  assert.equal(report.type,'chat.born');
  assert.equal(inbox.unreadCount,locale === 'ja' ? 1 : 0);
  assert.ok(!reportId || reportId === report.id);
  reportId = report.id;
  for (const [index, source] of chat.residentTwin.sources.entries()) {
   const parent = parents.find(row=>row.id === source.id);
   assert.equal(chat.messages[index].residentSpeaker.id,parent.id);
   assert.equal(chat.messages[index].text,parent.messages.find(message=>message.id === source.messageId).text);
  }
  assert.equal(chat.residentTwin.sources.length, 2);
  assert.equal(chat.messages.at(-1).text, chat.residentTwin.question);
  report.readAt = 123;
  storeVillageBirthSampleRead(storage, inbox);
  assert.equal(restoreVillageBirthSample(parents, storage).inbox.items[0].readAt, 123);
  storeVillageBirthSampleRead(storage, {items:[{id:'other',readAt:null}]});
  assert.equal(data.size,1);
 }
 const parents = villageDemoChats(), {inbox} = restoreVillageBirthSample(parents, storage);
 inbox.items[0].readAt = null;
 storeVillageBirthSampleRead(storage, inbox);
 assert.equal(restoreVillageBirthSample(parents, storage).inbox.unreadCount,1);
});
