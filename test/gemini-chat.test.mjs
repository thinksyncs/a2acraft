import assert from 'node:assert/strict';
import test from 'node:test';
import { createGeminiChat, GEMINI_CHAT_MODEL } from '../gemini-chat.mjs';

const fixtureKey = 'gemini-fixture-key';
const signal = () => new AbortController().signal;
const answer = (text = 'Orchard notes.', finishReason = 'STOP') => Response.json({
  candidates: [{ finishReason, content: { role: 'model', parts: [{ text }] } }],
});
const requestTexts = payload => payload.contents.map(turn => turn.parts[0].text);

test('Gemini sends only text over the Google HTTPS endpoint and renders visible completed parts', async () => {
  const calls = [];
  const api = createGeminiChat(fixtureKey, async (url, options) => {
    calls.push({ url, options });
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [
      { text: 'internal summary', thought: true },
      { text: ' Orchard' }, { text: ' notes. ' },
      { functionCall: { name: 'never-called' } },
    ] } }] });
  });
  api.check();
  assert.equal(calls.length, 0);
  const turn = await api.reply({ messages: [{ text: 'imported transcript' }] }, 'Inspect the orchard.', signal());
  assert.equal(turn.answer, 'Orchard notes.');
  assert.equal(api.model, 'gemini-3.5-flash-lite');
  assert.equal(calls.length, 1);
  const [{ url, options }] = calls;
  assert.equal(url, `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_CHAT_MODEL}:generateContent`);
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.deepEqual(options.headers, { 'x-goog-api-key': fixtureKey, 'Content-Type': 'application/json' });
  assert.deepEqual(JSON.parse(options.body), {
    contents: [{ role: 'user', parts: [{ text: 'Inspect the orchard.' }] }],
    generationConfig: { maxOutputTokens: 3000 },
  });
});

test('only committed exchanges from the same chat are retained, in alternating user and model turns', async () => {
  const payloads = [];
  const api = createGeminiChat(fixtureKey, async (_, options) => {
    payloads.push(JSON.parse(options.body));
    return answer();
  });
  const orchard = {};
  const bridge = {};
  await api.reply(orchard, 'Discarded draft.', signal());
  (await api.reply(orchard, 'Orchard one.', signal())).commit();
  (await api.reply(bridge, 'Bridge one.', signal())).commit();
  await api.reply(orchard, 'Orchard two.', signal());
  assert.deepEqual(payloads.map(requestTexts), [
    ['Discarded draft.'], ['Orchard one.'], ['Bridge one.'], ['Orchard one.', 'Orchard notes.', 'Orchard two.'],
  ]);
  assert.deepEqual(payloads.at(-1).contents.map(turn => turn.role), ['user', 'model', 'user']);
});

test('Gemini keeps at most six exchanges and a bounded history per chat', async () => {
  const payloads = [];
  const api = createGeminiChat(fixtureKey, async (_, options) => {
    payloads.push(JSON.parse(options.body));
    return answer();
  });
  const chat = {};
  for (let index = 0; index < 8; index++) (await api.reply(chat, `Turn ${index}`, signal())).commit();
  assert.deepEqual(requestTexts(payloads.at(-1)).filter(text => text.startsWith('Turn ')),
    ['Turn 1', 'Turn 2', 'Turn 3', 'Turn 4', 'Turn 5', 'Turn 6', 'Turn 7']);

  const large = {};
  for (let index = 0; index < 4; index++) (await api.reply(large, 'a'.repeat(8000), signal())).commit();
  await api.reply(large, 'Probe', signal());
  const texts = requestTexts(payloads.at(-1));
  assert.equal(texts.filter(text => text.length === 8000).length, 2);
  assert.ok(texts.slice(0, -1).join('').length <= 24000);
});

test('rotating or removing the Gemini key invalidates in-flight replies and old context', async () => {
  const requests = [];
  let complete;
  const api = createGeminiChat(fixtureKey, async (_, options) => {
    requests.push(options);
    if (requests.length === 3) return new Promise(resolve => { complete = resolve; });
    return answer();
  });
  const chat = {};
  (await api.reply(chat, 'Old turn', signal())).commit();
  const uncommitted = await api.reply(chat, 'Never store', signal());
  const pending = api.reply(chat, 'In flight', signal());
  api.replaceCredential('gemini-fixture-new-key');
  assert.equal(requests[2].signal.aborted, true);
  complete(answer());
  await assert.rejects(pending, /key changed/);
  uncommitted.commit();
  await api.reply(chat, 'New turn', signal());
  assert.equal(requests[3].headers['x-goog-api-key'], 'gemini-fixture-new-key');
  assert.deepEqual(requestTexts(JSON.parse(requests[3].body)), ['New turn']);
  api.replaceCredential(null);
  await assert.rejects(api.reply(chat, 'Must not leave this device', signal()), /A2ACRAFT_GEMINI_API_KEY/);
  assert.equal(requests.length, 4);
});

test('missing or invalid keys, cancellations and unusable Gemini responses are safe to report', async () => {
  let calls = 0;
  const invalid = createGeminiChat('line\nbreak', async () => { calls++; return answer(); }, { macKeychain: true });
  assert.throws(() => invalid.check(), /Set Gemini API Key/);
  assert.equal(calls, 0);

  const cancelled = new AbortController();
  const ready = createGeminiChat(fixtureKey, async () => { calls++; return answer(); });
  cancelled.abort();
  await assert.rejects(ready.reply({}, 'Prompt', cancelled.signal), { name: 'AbortError' });
  assert.equal(calls, 0);

  for (const [response, expected] of [
    [answer('truncated text', 'MAX_TOKENS'), /no complete text reply/],
    [Response.json({ promptFeedback: { blockReason: 'SAFETY' } }), /no complete text reply/],
    [Response.json({ error: fixtureKey }, { status: 401 }), /HTTP 401/],
    [Response.json({ error: fixtureKey }, { status: 403 }), /HTTP 403/],
    [Response.json({ error: fixtureKey }, { status: 429 }), /HTTP 429/],
  ]) {
    const api = createGeminiChat(fixtureKey, async () => response);
    await assert.rejects(api.reply({}, 'Prompt', signal()), error => {
      assert.match(error.message, expected);
      assert.equal(error.message.includes(fixtureKey), false);
      return true;
    });
  }
  const broken = createGeminiChat(fixtureKey, async () => { throw new Error(fixtureKey); });
  await assert.rejects(broken.reply({}, 'Prompt', signal()), { message: 'Gemini API connection failed.' });
});
