import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {DiscoveryStore} from '../discovery-store.mjs';
import {EncounterRunner} from '../encounter-runner.mjs';
import {ResidentTwinService} from '../resident-twin-service.mjs';
import {SchedulerStore} from '../schedules.mjs';
import {compare, isolated} from './check.mjs';
import {teamForm} from './team-form.mjs';

// Use the same admission predicates as the server without starting it.
const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
const guards = ['hasScheduledRun', 'sharedExecutionBusy', 'modelBusyForGeneration'].map(name => {
  const source = server.split('function ' + name + '(')[1];
  assert.ok(source, name);
  return 'function ' + name + '(' + source.slice(0, source.indexOf('}\n') + 1);
}).join('\n');

async function observe(directory, trace) {
  const form = teamForm();
  const chat = id => ({id, messages: [{role: 'user', text: 'Garden'}]});
  const chats = Array.from({length: 99}, (_, i) => chat('r' + i));
  const pair = {key: 'garden', signature: 'v1', sourceIds: ['r0', 'r1'], sources: chats.slice(0, 2)};
  let online = true, entry, starts = 0, schedules, town, encounters, book;
  async function open() {
    schedules = await new SchedulerStore(directory, () => {}).load();
    book = await new DiscoveryStore(directory).load();
    encounters = await new EncounterRunner({
      read: async () => entry, write: async data => { entry = structuredClone(data); },
      turn: async ({phase}) => phase === 'opening' ? 'Rain?' : '{"message":"Not today","task":null}',
      createTask: () => assert.fail('no task was proposed'),
    }).load();
    town = await new ResidentTwinService({
      directory, getChats: () => chats, canRun: () => true, onChange() {},
      findPair: () => pair, generate: async () => ({title: 'Rain'}),
      persist: async (_, dialogue, current) => {
        if (!current()) return null;
        const id = 'r' + chats.length;
        chats.push({...chat(id), title: dialogue.title, residentTwin: {key: pair.key}});
        return id;
      },
    }).load();
  }
  await open();
  await town.configure({enabled: true, growthTarget: 100, sourceIds: pair.sourceIds});
  const {code} = await book.copy([{questId: 'q', regionId: 'village'}], 'q');
  await schedules.configure({enabled: true});
  await schedules.save({action: 'chat', title: 'Garden', text: 'Weather', model: 'fixture',
    dueAt: 1, target: {type: 'chat', id: 'r8'}});
  const claim = await schedules.claim();
  const busy = name => runInNewContext(guards + '\nBoolean(' + name + '())', {
    schedules, encounters, parties: {}, conversationWorkspaces: {pending: new Set()},
    closing: false, persistenceError: false, projects: null, scheduledStarting: false,
    teamsWaiter: false, generationWaiter: false, startingTodo: false,
    boardBusy: () => false, anyConversationBusy: () => false,
  }, {timeout: 1000});

  for (const event of trace) {
    if (event === 'run' && online) {
      const result = await schedules.accepted({id: claim.id, generation: claim.generation,
        attemptId: claim.attempt.id, conversationId: 'r8', activityId: 'work'});
      if (result) starts++;
    } else if (event === 'grow') {
      const {state} = await town.run();
      assert.ok(!state.lastError);
    } else if (event === 'discover') await book.import(code);
    else if (event === 'switch') await form.act('redB');
    else if (event === 'send') await form.act(!online || busy('sharedExecutionBusy') ? 'blocked' : 'submit');
    else if (event === 'contact' && online && !busy('modelBusyForGeneration')) {
      await encounters.start({participants: pair.sourceIds, model: 'fixture'});
      await encounters.task;
    } else if (event === 'restart') {
      await town.close();
      await open();
      online = false;
      await form.act('render');
    } else if (event === 'connect') online = true;
  }
  await town.close();
  const rows = encounters.public().encounters;
  assert.ok(rows.length <= 1);
  return [schedules.public().items[0].status, starts, ...form.snapshot(), town.population(),
    book.public().count, rows[0]?.status === 'completed' ? 'closed' : rows[0]?.status || 'idle'];
}

await compare('village', ['task.phase', 'task.starts', 'card.draftA', 'card.draftB',
  'card.sent', 'town.population', 'book.count', 'meet.phase'], {
  reserved: ['send', 'contact', 'grow', 'discover'],
  running: ['run', 'grow', 'discover', 'contact', 'send', 'run'],
  restarted: ['run', 'grow', 'discover', 'restart', 'discover', 'grow', 'contact', 'send'],
  stale: ['restart', 'connect', 'switch', 'send'],
  combined: ['discover', 'run', 'restart', 'grow', 'connect', 'run', 'contact',
    'switch', 'send', 'send', 'restart', 'discover', 'grow'],
  independent: ['switch', 'restart', 'connect', 'send', 'contact', 'restart', 'connect', 'contact'],
}, (_, trace) => isolated(dir => observe(dir, trace)));
