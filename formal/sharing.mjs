import assert from 'node:assert/strict';
import {readFile, rename, writeFile} from 'node:fs/promises';
import {DiscoveryStore} from '../discovery-store.mjs';
import {encodeDiscovery} from '../public/discovery-code.js';
import {compare, isolated} from './check.mjs';

const first = {questId: 'a'.repeat(22), discoveryId: 'f'.repeat(22), kind: 'idea'};
const codes = {
  idea: encodeDiscovery(first),
  method: encodeDiscovery({...first, kind: 'method'}),
  otherQuest: encodeDiscovery({...first, questId: 'b'.repeat(22)}),
  failSave: encodeDiscovery({...first, questId: 'c'.repeat(22)}),
  invalid: 'invalid',
  extraField: 'A2A1.' + Buffer.from(JSON.stringify({...first, text: 'fixture'})).toString('base64url'),
};

async function observe(directory, trace) {
  let fail = false, result = 'idle';
  const open = () => new DiscoveryStore(directory, undefined, {
    writeFile, readFile,
    rename: (...args) => {
      if (fail) throw Error('fixture write failure');
      return rename(...args);
    },
  }).load();
  let store = await open();
  for (const event of trace) {
    if (event === 'restart') {
      store = await open();
      result = 'idle';
      continue;
    }
    fail = event === 'failSave';
    try {
      const code = fail && store.public().count === 0 ? codes.idea : codes[event];
      result = (await store.import(code)).added ? 'added' : 'duplicate';
    } catch (error) {
      if (fail) assert.equal(error.message, 'fixture write failure');
      result = fail ? 'failed' : 'rejected';
    }
  }
  const {items, count, revision, lit} = store.public();
  for (const row of items) assert.deepEqual(Object.keys(row).sort(), ['discoveryId', 'kind', 'questId']);
  return [items.find(x => x.questId === first.questId)?.kind || '',
    items.some(x => x.questId !== first.questId), count, revision, lit, result];
}

await compare('sharing', ['first', 'second', 'count', 'revision', 'lit', 'result'], {
  duplicate: ['idea', 'idea'],
  durable: ['idea', 'restart', 'idea'],
  conflict: ['method', 'restart', 'idea'],
  separate: ['idea', 'otherQuest', 'restart', 'otherQuest'],
  invalid: ['invalid'],
  privateField: ['extraField'],
  lostWrite: ['failSave', 'restart'],
  retry: ['failSave', 'idea'],
  previousKept: ['idea', 'failSave', 'restart'],
}, (_, trace) => isolated(dir => observe(dir, trace)));
