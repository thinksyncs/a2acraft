import assert from 'node:assert/strict';
import {ResidentTwinService} from '../resident-twin-service.mjs';
import {generateTwinDialogue, resolveTwinAnchor} from '../resident-twin.mjs';
import {compare, isolated} from './check.mjs';
import {session} from './session-fixture.mjs';

const notes = ['朝市では果物を売ります。', '朝市の野菜は新鮮です。', '灯台の階段を直そう。', '灯台は海のそばです。'];
const topics = new Map([['朝市', ['s0', 's1']], ['灯台', ['s2', 's3']]]);

async function observe(directory, trace) {
  let chats = notes.map((text, i) => ({
    id: 's' + i, title: '記録', messages: [{id: 'm' + i, role: 'user', text}],
  }));
  const open = () => new ResidentTwinService({
    directory, getChats: () => chats, canRun: () => true, onChange() {},
    persist: session(chats).persistResidentDialogue,
    generate: (pair, options) => generateTwinDialogue(pair, {...options, available: async () => false}),
  }).load();
  let service = await open();
  const source = id => chats.find(c => c.id === id);
  for (const event of trace) {
    if (event === 'run') await service.run();
    else if (event === 'concurrent') await Promise.all([service.run(), service.run()]);
    else if (event === 'off' || event === 'on') {
      await service.configure({enabled: event === 'on', sourceMode: 'automatic', sourceIds: []});
    } else if (event === 'reverse') chats.reverse();
    else if (event === 'edit') {
      source('s0').messages[0].text = '朝市では苺を売ります。';
      source('s2').messages[0].text = '灯台の壁を直そう。';
    } else if (event === 'restart') {
      await service.close();
      chats = structuredClone(chats);
      service = await open();
    }
    assert.equal(service.public().lastError, null);
  }
  const {enabled, population, automaticSourceIds} = service.public();
  await service.close();
  assert.deepEqual(automaticSourceIds.sort(), ['s0', 's1', 's2', 's3']);
  const seen = new Set();
  let links = 0;
  for (const chat of chats.filter(c => c.residentTwin)) {
    const {topic, sources, sourceIds, question} = chat.residentTwin;
    assert.ok(topics.has(topic) && !seen.has(topic), 'unexpected or duplicate topic ' + topic);
    seen.add(topic);
    assert.deepEqual([...sourceIds], topics.get(topic));
    assert.deepEqual(Array.from(sources, ref => ref.id), topics.get(topic));
    assert.ok(question && chat.messages.at(-1).residentQuestion);
    assert.equal(chat.messages.at(-1).text, question);
    for (const ref of sources) {
      const original = source(ref.id), message = original.messages[0];
      assert.equal(ref.messageId, message.id);
      const anchor = resolveTwinAnchor(original, ref, chat);
      if (anchor) {
        assert.equal(anchor.excerpt, message.text);
        assert.ok(chat.messages.some(m => m.residentSpeaker.id === ref.id && m.text.includes(anchor.excerpt)));
        links++;
      }
    }
  }
  return [enabled, seen.size, population, links];
}

await compare('twins', ['enabled', 'births', 'population', 'links'], {
  both: ['run', 'run'],
  single: ['concurrent'],
  repeat: ['run', 'reverse', 'run', 'restart', 'run'],
  disabled: ['off', 'restart', 'run', 'concurrent'],
  resume: ['run', 'off', 'run', 'on', 'run'],
  changed: ['run', 'edit', 'restart', 'run', 'run'],
  stale: ['run', 'run', 'edit', 'edit', 'reverse', 'run'],
  fresh: ['edit', 'concurrent', 'run', 'restart'],
}, (_, trace) => isolated(dir => observe(dir, trace)));
