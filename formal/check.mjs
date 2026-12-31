import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export async function isolated(observe) {
  const directory = await mkdtemp(join(tmpdir(), 'a2acraft-formal-'));
  try { return await observe(directory); }
  finally { await rm(directory, {recursive: true, force: true}); }
}

// Only checked-in, synthetic traces go to the CLI. A primitive per line
// keeps diagnostics, missing events and changes to the CLI format visible.
export async function compare(model, fields, cases, observe) {
  const queries = ['reachable.size()', 'events.size()'];
  for (const [name, trace] of Object.entries(cases)) {
    const steps = JSON.stringify(trace);
    queries.push(`${steps}.foldl(true, (ok, e) => ok and events.contains(e))`,
      `val trace_${name} = after(${steps})`,
      ...fields.map(field => `trace_${name}.${field}`));
  }
  const output = execFileSync('quint', [
    'repl', '-q', '--backend=typescript', '-r', `${model}.qnt::${model}`, ...queries,
  ], {encoding: 'utf8', timeout: 30000});
  const results = output.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const states = results.shift(), events = results.shift();
  assert.ok(states > 1 && events > 1);
  console.log(`${model}: ${states} states × ${events} events = ${states * events} checks`);
  assert.equal(results.length, Object.keys(cases).length * (fields.length + 1));
  for (const [name, trace] of Object.entries(cases)) {
    assert.equal(results.shift(), true, `Unknown event in ${name}`);
    const expected = results.splice(0, fields.length);
    const actual = await observe(name, trace);
    assert.deepEqual(actual, expected, `${model}.${name} · ${trace.join(' → ')} (${fields.join(', ')})`);
    console.log('ok', name);
  }
}
