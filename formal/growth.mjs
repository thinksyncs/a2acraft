import assert from 'node:assert/strict';
import {ResidentTwinService} from '../resident-twin-service.mjs';
import {compare, isolated} from './check.mjs';

const resident = id => ({id, messages: [{role: 'user', text: 'A garden.'}]});

async function observe(directory, trace) {
  const chats = Array.from({length: 98}, (_, i) => resident('r' + i));
  const roots = ['r0', 'r1'];
  let topic = 1, signature = 1, births = 0, pending, reply;
  const open = () => new ResidentTwinService({
    directory, getChats: () => chats, canRun: () => true, onChange() {},
    findPair(sources, {excludedKeys}) {
      const key = 'topic' + topic;
      if (excludedKeys.includes(key) || !roots.every(id => sources.some(c => c.id === id))) return null;
      return {key, signature, sourceIds: roots, sources};
    },
    generate: () => reply.promise,
    persist: async (pair, dialogue, stillCurrent) => {
      if (!stillCurrent()) return null;
      const id = 'born' + (++births);
      chats.push({...resident(id), title: dialogue.title,
        residentTwin: {key: pair.key, sourceIds: roots, growth: true}});
      return id;
    },
  }).load();
  let service = await open();
  const select = (enabled, sourceIds = roots) => service.configure({enabled, sourceIds, growthTarget: 100});
  await select(true);
  for (const event of trace) {
    if (event === 'begin') {
      if (pending) assert.equal(service.run(), pending, 'concurrent requests share the same job');
      else {
        reply = Promise.withResolvers();
        pending = service.run();
        await Promise.resolve(); // enter the deferred generation before changing the inputs
      }
    } else if (event === 'finish') {
      reply.resolve({title: 'Next question ' + topic});
      await pending;
      pending = null;
      assert.ok(!service.public().lastError, 'generation failed');
    } else if (event === 'manual') chats.push(resident('manual' + chats.length));
    else if (event === 'edit') signature++;
    else if (event === 'withdraw') await select(true, ['r0', 'r2']);
    else if (event === 'newSource') topic++;
    else if (event === 'on' || event === 'off') await select(event === 'on');
    else if (event === 'restart') {
      assert.ok(!pending);
      await service.close();
      service = await open();
    }
  }
  const {population, enabled} = service.public();
  await service.close();
  return [population, enabled, births];
}

await compare('growth', ['population', 'enabled', 'births'], {
  cap: ['begin', 'finish', 'newSource', 'begin', 'finish', 'restart', 'newSource', 'begin', 'finish'],
  consumed: ['begin', 'finish', 'begin', 'finish'],
  parallel: ['begin', 'begin', 'finish'],
  lastSlot: ['manual', 'begin', 'manual', 'finish'],
  disabled: ['begin', 'off', 'finish', 'restart'],
  reenabled: ['begin', 'off', 'on', 'finish'],
  revoked: ['begin', 'withdraw', 'finish'],
  edited: ['begin', 'edit', 'finish'],
}, (_, trace) => isolated(dir => observe(dir, trace)));
