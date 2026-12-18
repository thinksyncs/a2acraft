// Compare the real runner to the model at the boundaries we can observe.
// Only the dialogue, persistence and dispatch adapters are synthetic.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {EncounterRunner} from '../encounter-runner.mjs';

const proposal = ['contact', 'propose'];
const saving = [...proposal, 'agree', 'write'];
const cases = {
  success: [...saving, 'commit', 'launch', 'receipt'],
  noTask: ['contact', 'noTask'],
  declined: [...proposal, 'decline'],
  blocked: [...saving, 'commit', 'blocked'],
  disabled: [...saving, 'off', 'commit'],
  reenabled: [...saving, 'off', 'on', 'commit'],
  lateReceipt: [...saving, 'commit', 'launch', 'off', 'receipt'],
  restart: [...saving, 'commit', 'restart', 'reverseContact'],
};

async function observe(name) {
  const request = {participants: ['gardener', 'maker'], model: 'fixture'};
  const task = {title: 'Garden', description: 'Compare two designs.', assignee: 'self'};
  let snapshot, recovery, saves = 0, starts = 0;
  const adapters = {
    read: async () => structuredClone(snapshot),
    write: async state => { snapshot = structuredClone(state); },
    now: () => 1000,
    turn: async ({phase}) => {
      if (phase === 'opening') return 'How should we water the garden?';
      if (phase === 'reply') return JSON.stringify({message: 'Rainwater.', task: name === 'noTask' ? null : task});
      return JSON.stringify({message: 'Decision', accept: name !== 'declined'});
    },
    createTask: async ({encounterId: id, onCreated}) => {
      if (name === 'disabled' || name === 'reenabled') await runner.configure(false);
      if (name === 'reenabled') await runner.configure(true);
      saves++;
      await onCreated(id);
      if (name === 'restart') recovery = structuredClone(snapshot);
      if (name === 'blocked' || name === 'restart') return {id, started: false};
      starts++;
      if (name === 'lateReceipt') await runner.configure(false);
      return {id, started: true};
    },
  };
  let runner = await new EncounterRunner(adapters).load();
  await runner.configure(true);
  await runner.start(request);
  await runner.task;
  if (name === 'restart') {
    assert.ok(recovery);
    snapshot = recovery;
    runner = await new EncounterRunner(adapters).load();
    await runner.start({...request, participants: [...request.participants].reverse()});
    await runner.task;
  }
  const {enabled, encounters} = runner.public();
  assert.equal(encounters.length, 1, name);
  const row = encounters[0];
  const phase = row.status === 'completed' ? (row.task ? 'done' : 'closed') : row.status;
  if (saves) assert.equal(row.task.status, starts ? 'started' : 'created', name);
  return [phase, enabled, Boolean(row.task), saves, starts];
}

// Ask Quint for primitive values so output comparison needs no record parser.
const fields = ['phase', 'enabled', 'agreed', 'saves', 'starts'];
const queries = Object.values(cases).flatMap(trace => {
  const steps = JSON.stringify(trace);
  return [`${steps}.foldl(true, (ok, e) => ok and events.contains(e))`,
    ...fields.map(field => `after(${steps}).${field}`)];
});
const output = execFileSync('quint', [
  'repl', '-q', '--backend=typescript', '-r', 'encounters.qnt::encounters', ...queries,
], {encoding: 'utf8', timeout: 30000});
const results = output.trim().split(/\r?\n/).map(line => JSON.parse(line));
assert.equal(results.length, queries.length);
for (const [name, trace] of Object.entries(cases)) {
  assert.equal(results.shift(), true, `Unknown event in ${name}`);
  assert.deepEqual(await observe(name), results.splice(0, fields.length), trace.join(' → '));
  console.log('ok', name);
}
