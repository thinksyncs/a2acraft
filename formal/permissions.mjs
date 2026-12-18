import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {SchedulerStore} from '../schedules.mjs';
import {checkPlan} from '../policy.mjs';
import {verifyThreadPermissions} from '../codex-launch.mjs';
import {compare, isolated} from './check.mjs';

// Exercise the server's actual admission guard without starting a server.
// Fail if the function moves instead of silently replacing it with a test double.
const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
const guard = server.match(/^function scheduleContinues\(item\)\{[^]*?^\}/m)?.[0];
assert.ok(guard, 'locate the scheduled-turn guard');

function preflight(event) {
  const account = {type: event === 'apiKey' ? 'apiKey' : 'chatgpt'};
  const primary = {usedPercent: event === 'quota' ? 95 : 94,
    resetsAt: Date.now() / 1000 + (event === 'expired' ? -60 : 3600)};
  if (!checkPlan(account, event === 'unknown' ? null : {rateLimits: {primary}}).ok) return false;

  // Pure policy inputs only. These paths are never opened.
  const cwd = '/fixture/assigned';
  const response = {
    cwd: event === 'otherRoot' ? '/fixture/other' : cwd,
    activePermissionProfile: {id: event === 'otherProfile' ? 'different' : 'reader'},
    approvalPolicy: event === 'approval' ? 'on-request' : 'never',
    sandbox: {type: event === 'broader' ? 'workspaceWrite' : 'readOnly', networkAccess: event === 'network'},
  };
  try {
    return verifyThreadPermissions(response, {cwd, readOnly: true, expectedProfile: 'reader'});
  } catch (error) {
    assert.equal(error.code, 'execution_scope');
    return false;
  }
}

async function observe(directory, trace) {
  const open = () => new SchedulerStore(directory, () => {}).load();
  let schedules = await open(), claimed, prior, starts = 0, preflightDue = false;
  await schedules.save({action: 'chat', title: 'Fixture', text: 'One idea', model: 'fixture',
    dueAt: 1, target: {type: 'chat', id: 'A'}});
  const identity = row => ({id: row.id, generation: row.generation, attemptId: row.attempt.id});
  const item = () => schedules.public().items[0];
  for (const event of trace) {
    if (event === 'on' || event === 'off') await schedules.configure({enabled: event === 'on'});
    else if (event === 'claim') {
      const next = await schedules.claim();
      if (next) {
        claimed = next;
        preflightDue = true;
      }
    } else if (event === 'restart') {
      schedules = await open();
    } else if (event === 'unconfirmed' || event === 'rearm') {
      const input = {id: item().id, generation: item().generation, confirmed: event === 'rearm'};
      if (!input.confirmed) await assert.rejects(schedules.rearm(input));
      else {
        prior = claimed;
        await schedules.rearm(input);
        claimed = undefined;
      }
    } else if (event === 'oldReceipt') {
      assert.equal(await schedules.accepted(identity(prior)), null);
    } else if (preflightDue) {
      preflightDue = false;
      const scheduledStops = new Set(event === 'stopped' ? [claimed.attempt.id] : []);
      const allowed = runInNewContext(`(${guard})(item)`, {
        schedules, scheduledStops, item: claimed, closing: false,
      }, {timeout: 1000});
      if (allowed && preflight(event)) {
        starts++;
        await schedules.accepted({...identity(claimed), conversationId: 'A', activityId: 'one'});
      } else if (item().status === 'starting') {
        await schedules.finish({...identity(claimed), status: 'blocked'});
      }
    }
  }
  return [item().status, schedules.public().enabled, item().generation, starts];
}

const claim = ['on', 'claim'];
const cases = {
  disabled: ['claim'],
  success: [...claim, 'valid'],
  repeated: [...claim, 'valid', 'claim', 'valid'],
  revoked: [...claim, 'off', 'valid'],
  interrupted: [...claim, 'restart', 'claim', 'valid'],
  uncertain: [...claim, 'valid', 'restart', 'unconfirmed', 'claim'],
  confirmed: [...claim, 'valid', 'restart', 'rearm', 'claim', 'oldReceipt', 'valid'],
};
for (const reason of ['quota', 'unknown', 'expired', 'apiKey', 'broader', 'otherRoot',
  'otherProfile', 'network', 'approval', 'stopped']) cases[reason] = [...claim, reason];

await compare('permissions', ['phase', 'enabled', 'generation', 'starts'], cases,
  (_, trace) => isolated(dir => observe(dir, trace)));
