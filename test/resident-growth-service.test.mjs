import test from 'node:test';
import assert from 'node:assert/strict';
import {findTwinPair} from '../resident-twin.mjs';
import {projectVillage} from '../public/village-model.js';
import {moduleFixture} from './modules-fixture.mjs';

const originals = [
  ['market', 'Collect the morning market vegetables at the east pier.'],
  ['ferry', 'The ferry carrying the morning market vegetables arrives at the east pier at eight.'],
  ['keeper', 'Polish the lighthouse lens before sunset so its light can reach ships through fog.'],
  ['weather', 'Light the lighthouse early because dense sea fog is forecast offshore this evening.'],
  ['archive', 'The private lighthouse log is for CANARYBIRD only.'],
];
const jsonl = originals.flatMap(([id, message]) => [
  {type:'session_meta', payload:{id, name:id}},
  {type:'event_msg', payload:{type:'user_message', message}},
]).map(JSON.stringify).join('\n');

test('growth stops at 100 map residents including manual buildings, resumes after restart and honors every selected root', async t => {
  const f = await moduleFixture(t);
  await f.post('local-mode');
  const imports = (await f.post('history/codex/file', {name:'harbor.jsonl', text:jsonl, locale:'en'})).body.conversations;
  assert.equal(imports.length, 5);
  const sourceIds = imports.slice(0, 4).map(chat => chat.id);
  const state = () => f.state();
  const configure = async (settings = {}) => {
    const response = await f.post('resident-twin/configure', {enabled:true, sourceIds, locale:'en', ...settings});
    assert.equal(response.status, 200); return response.body;
  };
  const run = async () => {
    const response = await f.post('resident-twin/run');
    assert.equal(response.status, 200); return response.body;
  };
  const population = async () => (await state()).residentTwin.population;
  assert.equal(await population(), 5);
  assert.equal((await f.post('village/configure', {conversationId:f.chats[0].id, kind:'software', stage:'auto'})).status, 200);
  assert.equal(await population(), 6);
  const invalid = await f.post('resident-twin/configure', {enabled:true, locale:'en', sourceIds, growthTarget:101});
  assert.equal(invalid.status, 400);
  assert.equal((await configure()).growthTarget, 0);
  assert.equal((await run()).state.population, 7);
  assert.equal((await run()).state.population, 8);
  assert.equal((await run()).chatId, null, 'ordinary generation stops after related originals');
  assert.equal((await configure({growthTarget:100})).growthTarget, 100);
  assert.ok((await run()).chatId);

  // Neither original pair can participate through a descendant once a root
  // from each family is withdrawn from the selection.
  await configure({sourceIds:[sourceIds[0], sourceIds[2]]});
  assert.equal((await run()).chatId, null);
  await configure({enabled:false});
  await f.restart({connect:false});
  const paused = (await state()).residentTwin;
  assert.equal(paused.enabled, false);
  assert.equal(paused.growthTarget, 100);
  assert.equal((await run()).chatId, null);
  await configure();
  while (await population() < 99) {
    assert.ok((await run()).chatId, 'every eligible step produces a grounded conversation');
  }
  const atCap = await Promise.all([run(), run(), run()]);
  assert.ok(atCap.every(result => result.state.population === 100));
  assert.equal((await run()).chatId, null);
  const final = await state();
  const residents = projectVillage(final.conversations, final.village.overrides);
  assert.equal(residents.stats.population, 100);
  assert.equal(final.residentTwin.population, 100);
  const children = final.conversations.filter(chat => chat.residentTwin);
  assert.equal(children.length, 94);
  assert.equal(new Set(children.map(chat => chat.title)).size, children.length);
  assert.equal(new Set(children.map(chat => chat.residentTwin.question)).size, children.length);
  assert.equal(new Set(children.map(chat => chat.residentTwin.key)).size, children.length);
  assert.doesNotMatch(JSON.stringify(children), /CANARYBIRD/);
  assert.deepEqual(new Set(children.filter(chat => chat.residentTwin.growth).map(chat => chat.residentTwin.growth.generation)), new Set([2, 3]));
  const byId = new Map(final.conversations.map(chat => [chat.id, chat]));
  for (const child of children) {
    for (const ref of child.residentTwin.sources) {
      assert.ok(byId.get(ref.id)?.messages.some(message => message.id === ref.messageId));
    }
    if (child.residentTwin.growth) {
      assert.ok(child.residentTwin.growth.rootIds.every(root => sourceIds.includes(root)));
      assert.match(child.residentTwin.question, /\?$/u);
      assert.equal(child.residentTwin.method, 'local-exploration');
    }
  }
  assert.ok(f.chats.every(slot => byId.has(slot.id)));
  assert.equal((await f.log()).filter(call => call.method === 'turn/start').length, 0);
  await f.restart({connect:false});
  assert.equal((await run()).state.population, 100);
  assert.equal((await run()).chatId, null);
  await f.post('village/configure', {conversationId:f.chats[1].id, kind:'software', stage:'auto'});
  assert.equal(await population(), 101);
  assert.equal((await run()).chatId, null);
});

test('growth gives each supported original a chance before existing pairs fill a crowded village', () => {
  const roots = Array.from({length:30}, (_, index) => ({
    id:'stall-' + index, messages:[{id:'note-' + index, role:'user', text:'A lantern festival will be held at fairground entrance ' + index + '.'}],
  }));
  roots.push(
    {id:'jewel', messages:[{id:'ring', role:'user', text:'The sapphire paperweight glows.'}]},
    {id:'stone', messages:[{id:'box', role:'user', text:'Sapphire rings sparkle.'}]},
  );
  const excludedKeys = [], represented = new Set();
  for (let step = 0; step < 16; step++) {
    const pair = findTwinPair(roots, {excludedKeys, represented, requireMessageIds:true});
    assert.ok(pair);
    for (const id of pair.sourceIds) {
      assert.equal(represented.has(id), false);
      represented.add(id);
    }
    excludedKeys.push(pair.key);
  }
  assert.equal(represented.size, 32);
});
