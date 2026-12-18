import assert from 'node:assert/strict';
import {villagePopulation} from '../public/village-model.js';
import {compare} from './check.mjs';
import {session} from './session-fixture.mjs';

async function observe(_, trace) {
  const [a, b] = ['a', 'b'].map(id => ({id, title: 'New chat', status: 'empty', messages: []}));
  const app = session([a, b]);
  const send = (chat, id = chat.id) => app.submitConversation(chat, {
    requestId: id, model: 'fixture', text: 'Question ' + id,
  });
  for (const event of trace) {
    if (event === 'draft') a.draft = 'not sent';
    else if (event === 'sendA') await send(a);
    else if (event === 'sendB') await send(b);
    else if (event === 'repeatA' && a.messages.length) await send(a);
    else if (event === 'finishA' && a.status === 'running') a.status = 'completed';
    else if (event === 'againA') {
      if (a.status === 'completed') await send(a, 'another');
      else if (a.status === 'running') await assert.rejects(send(a, 'another'), /完了/);
    } else if (event === 'stopA' || event === 'stopB') {
      const chat = event === 'stopA' ? a : b;
      if (chat.status === 'running') {
        await app.interrupt(chat);
        assert.deepEqual({...app.calls.at(-1)}, {
          method: 'turn/interrupt', threadId: chat.threadId, turnId: chat.turnId,
        });
      }
    }
  }
  const phase = a.messages.length === 2 && a.status === 'running' ? 'second' : a.status;
  return [phase, b.status, villagePopulation(app.conversations),
    app.calls.filter(x => x.method === 'turn/start').length];
}

await compare('parallel', ['a', 'b', 'population', 'turns'], {
  empty: ['draft'],
  first: ['draft', 'sendA', 'repeatA'],
  busy: ['sendA', 'againA'],
  overlap: ['sendA', 'sendB'],
  stopFirst: ['sendA', 'sendB', 'stopA', 'repeatA'],
  stopSecond: ['sendB', 'sendA', 'stopB'],
  followup: ['sendA', 'finishA', 'againA', 'repeatA'],
}, observe);
