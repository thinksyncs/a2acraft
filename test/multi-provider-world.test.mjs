import assert from 'node:assert/strict';
import test from 'node:test';
import {session} from '../formal/session-fixture.mjs';
import {createGeminiChat} from '../gemini-chat.mjs';
import {createResponsesChat} from '../responses-chat.mjs';
import {projectVillage} from '../public/village-model.js';

function mockProviders() {
  const requests = [];
  const responsesChat = createResponsesChat('fixture-openai', async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    const body = JSON.parse(options.body);
    requests.push({provider: 'responses', messages: body.input.map(turn => turn.content)});
    return Response.json({
      status: 'completed',
      output: [{type: 'message', content: [{type: 'output_text', text: 'OpenAI fixture reply'}]}],
    });
  });
  const geminiChat = createGeminiChat('AIza-fixture-gemini', async (url, options) => {
    assert.equal(new URL(url).origin, 'https://generativelanguage.googleapis.com');
    const body = JSON.parse(options.body);
    requests.push({
      provider: 'gemini',
      messages: body.contents.flatMap(turn => turn.parts.map(part => part.text)),
    });
    return Response.json({
      candidates: [{finishReason: 'STOP', content: {role: 'model', parts: [{text: 'Gemini fixture reply'}]}}],
    });
  });
  return {responsesChat, geminiChat, requests};
}

function conversation(id, title, messages = []) {
  return {id, title, status: 'idle', messages};
}

function turn(service, text, requestId = 'first-turn') {
  return {model: service.model, text, requestId, confirmed: true};
}

test('OpenAI and Gemini keep separate conversations in the same saved village', async () => {
  const providers = mockProviders();
  const openai = conversation('openai-chat', 'Weather notes');
  const gemini = conversation('gemini-chat', 'Bird notes');
  const app = session([openai, gemini], {...providers, mode: 'local'});

  await app.setConversationApiProvider(openai, 'responses');
  await app.setConversationApiProvider(gemini, 'gemini');
  assert.deepEqual(providers.requests, []);
  assert.equal(projectVillage(app.conversations).stats.population, 0);
  assert.deepEqual(app.saved.at(-1).map(chat => chat.apiProvider), ['responses', 'gemini']);

  const openaiTurn = turn(providers.responsesChat, 'Describe a clear morning');
  const geminiTurn = turn(providers.geminiChat, 'Name a songbird');
  await assert.rejects(app.submitLocalConversation(openai, geminiTurn, 'gemini'), /mode changed/);
  await assert.rejects(app.submitLocalConversation(gemini, openaiTurn, 'responses'), /mode changed/);
  assert.deepEqual(providers.requests, []);

  await Promise.all([
    app.submitLocalConversation(openai, openaiTurn, 'responses'),
    app.submitLocalConversation(gemini, geminiTurn, 'gemini'),
  ]);
  await app.submitLocalConversation(openai, openaiTurn, 'responses');
  await app.submitLocalConversation(gemini, geminiTurn, 'gemini');

  assert.equal(providers.requests.length, 2);
  assert.deepEqual(Object.fromEntries(providers.requests.map(({provider, messages}) => [provider, messages])), {
    responses: ['Describe a clear morning'],
    gemini: ['Name a songbird'],
  });
  assert.deepEqual(app.calls, []);
  const saved = app.saved.at(-1);
  assert.deepEqual(saved.map(chat => [chat.apiProvider, chat.messages.at(-1).origin, chat.messages.at(-1).provider]), [
    ['responses', 'responses', 'openai'],
    ['gemini', 'gemini', 'google'],
  ]);
  const restartedProviders = mockProviders();
  const reopened = session(structuredClone(saved), {...restartedProviders, mode: 'local'});
  const village = projectVillage(reopened.conversations);
  assert.equal(village.stats.population, 2);
  assert.deepEqual(village.residents.map(resident => [resident.conversationId, resident.name, resident.messageCount]), [
    ['openai-chat', 'Weather notes', 2],
    ['gemini-chat', 'Bird notes', 2],
  ]);
  const restoredGemini = reopened.conversations[1];
  await reopened.submitLocalConversation(restoredGemini, geminiTurn, 'gemini');
  assert.deepEqual(restartedProviders.requests, []);
  await reopened.submitLocalConversation(restoredGemini, turn(restartedProviders.geminiChat, 'A fresh turn', 'after-restart'), 'gemini');
  assert.deepEqual(restartedProviders.requests, [{provider: 'gemini', messages: ['A fresh turn']}]);
  await reopened.setConversationApiProvider(reopened.conversations[0], null);
  assert.deepEqual(reopened.saved.at(-1).map(chat => chat.apiProvider), [null, 'gemini']);
  assert.equal(projectVillage(reopened.saved.at(-1)).stats.population, 2);
});

test('each API receives only its committed turns in the selected conversation', async () => {
  const providers = mockProviders();
  const openai = conversation('a', 'Day notes', [{role: 'assistant', text: 'Imported private transcript'}]);
  const gemini = conversation('b', 'Night notes');
  const app = session([openai, gemini], {...providers, mode: 'local'});

  await app.setConversationApiProvider(openai, 'responses');
  await app.setConversationApiProvider(gemini, 'gemini');
  await app.submitLocalConversation(openai, turn(providers.responsesChat, 'First OpenAI turn'), 'responses');
  await app.submitLocalConversation(gemini, turn(providers.geminiChat, 'First Gemini turn'), 'gemini');
  await app.submitLocalConversation(openai, turn(providers.responsesChat, 'Another OpenAI turn', 'second'), 'responses');
  await app.submitLocalConversation(gemini, turn(providers.geminiChat, 'Another Gemini turn', 'second'), 'gemini');

  await app.setConversationApiProvider(openai, 'gemini');
  await assert.rejects(app.submitLocalConversation(openai, {
    ...turn(providers.geminiChat, 'Unconfirmed', 'unconfirmed'),
    confirmed: false,
  }, 'gemini'), /rejected/);
  await app.submitLocalConversation(openai, turn(providers.geminiChat, 'First Gemini turn here', 'switched'), 'gemini');
  assert.deepEqual(providers.requests, [
    {provider: 'responses', messages: ['First OpenAI turn']},
    {provider: 'gemini', messages: ['First Gemini turn']},
    {provider: 'responses', messages: ['First OpenAI turn', 'OpenAI fixture reply', 'Another OpenAI turn']},
    {provider: 'gemini', messages: ['First Gemini turn', 'Gemini fixture reply', 'Another Gemini turn']},
    {provider: 'gemini', messages: ['First Gemini turn here']},
  ]);
  const savedOpenAI = app.saved.at(-1)[0];
  assert.deepEqual(savedOpenAI.messages.filter(m => m.provider).map(m => m.provider), ['openai', 'openai', 'google']);
  assert.equal(gemini.apiProvider, 'gemini');
});

test('an unavailable Gemini key leaves the conversation on the previously selected provider', async () => {
  const providers = mockProviders();
  const chat = conversation('weather', 'Weather');
  const geminiChat = createGeminiChat('', async () => assert.fail('Missing key must stop before a request'));
  const app = session([chat], {...providers, geminiChat, mode: 'local'});

  await app.setConversationApiProvider(chat, 'responses');
  await assert.rejects(app.setConversationApiProvider(chat, 'gemini'), /A2ACRAFT_GEMINI_API_KEY/);
  assert.equal(chat.apiProvider, 'responses');
  assert.equal(app.saved.at(-1)[0].apiProvider, 'responses');
  assert.deepEqual(providers.requests, []);

  await app.submitLocalConversation(chat, turn(providers.responsesChat, 'Is it sunny?'), 'responses');
  assert.deepEqual(providers.requests, [{provider: 'responses', messages: ['Is it sunny?']}]);
  assert.equal(chat.messages.at(-1).provider, 'openai');
});
