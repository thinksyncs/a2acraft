import test from 'node:test';
import assert from 'node:assert/strict';
import {findTwinPair, generateTwinDialogue} from '../resident-twin.mjs';
import {findGrowthPair, growthDialogue} from '../resident-growth.mjs';

function original(id, text) {
  return {id, messages:[{id:id + '-note', role:'assistant', text}]};
}

const gemstoneChats = [
  original('a', 'Garnet comes from a volcanic seam. Sapphire hangs from the ring.'),
  original('b', 'Garnet brightens our necklace. Sapphire sparkles inside the box.'),
  ...Array.from({length:5}, (_, i) => original('garnet-' + i, 'Garnet.')),
];

async function saveBirth(pair, id, {legacy = false} = {}) {
  const dialogue = pair.growth
    ? growthDialogue(pair, 'en')
    : await generateTwinDialogue(pair, {locale:'en', available:async () => false});
  const messages = dialogue.lines.map(({sourceId, text}, index) => ({
    id:id + '-' + index, role:'assistant', text,
    origin:'resident-twin', residentSpeaker:{id:sourceId},
  }));
  messages.push({...messages.at(-1), id:id + '-question', text:dialogue.question, residentQuestion:true});
  const sources = pair.sources.map(source => {
    const {id, name, messageId, evidenceDigest, focus} = source;
    return legacy ? {id, name, messageId} : {id, name, messageId, evidenceDigest, focus};
  });
  return {id, title:dialogue.title, messages, residentTwin:{
    key:pair.key, topic:pair.topic, method:dialogue.method, sources, question:dialogue.question,
    sourceIds:pair.sourceIds, ...(pair.growth && {growth:pair.growth}),
  }};
}

for (const legacy of [true, false]) {
  const version = legacy ? 'legacy' : 'new';
  test(version + ' births cite the exact source sentences when the broader conversation has multiple topics', async () => {
    const pair = findTwinPair(gemstoneChats);
    assert.equal(pair.topic, 'sapphire');
    const seed = await saveBirth(pair, 'seed', {legacy});
    const child = findGrowthPair([...gemstoneChats, seed], gemstoneChats);
    assert.ok(child);
    assert.deepEqual(child.anchors.map(a => a.excerpt), pair.sources.map(a => a.excerpt));
    for (const anchor of child.anchors) assert.match(anchor.excerpt, /sapphire/i);
  });

  test(version + ' births stop using a source whose cited statement was replaced in the same message', async () => {
    const pair = findTwinPair(gemstoneChats);
    const seed = await saveBirth(pair, 'seed', {legacy});
    const revised = [original('a', 'Sapphire is weighed before shipment.'), ...gemstoneChats.slice(1)];
    assert.equal(findGrowthPair([...revised, seed], revised), null);
  });
}

test('branches from families discussing the same topic have distinguishable village titles', async () => {
  const roots = [
    original('a', 'The festival uses violet balloons on Monday.'),
    original('b', 'The festival stocks fresh vegetables on Tuesday.'),
    original('c', 'The festival employs ushers on Wednesday.'),
    original('d', 'The festival requires lanterns on Thursday.'),
  ];
  const firstFamily = findTwinPair(roots.slice(0, 2));
  const secondFamily = findTwinPair(roots.slice(2));
  assert.equal(firstFamily.topic, secondFamily.topic);
  const chats = [...roots, await saveBirth(firstFamily, 'ab'), await saveBirth(secondFamily, 'cd')];
  const one = findGrowthPair(chats, roots);
  const firstChild = await saveBirth(one, 'ab-child');
  const two = findGrowthPair([...chats, firstChild], roots);
  assert.notEqual(one.growth.seedId, two.growth.seedId);
  assert.equal(one.growth.perspective, two.growth.perspective);
  const secondChild = await saveBirth(two, 'cd-child');
  assert.notEqual(firstChild.title, secondChild.title);
});
