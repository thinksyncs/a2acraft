import assert from 'node:assert/strict';
import test from 'node:test';
import {villageAgentExchangePollDelay} from '../public/village-agent-exchange.js';

test('agent exchange polling backs off only for a limited peer scan',()=>{
  assert.equal(villageAgentExchangePollDelay(undefined),7_000);
  assert.equal(villageAgentExchangePollDelay([]),7_000);
  assert.equal(villageAgentExchangePollDelay(['limited-peer']),60_000);
});
