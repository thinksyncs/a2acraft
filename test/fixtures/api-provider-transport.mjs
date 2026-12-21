// Loaded only by the hosted browser test. No OpenAI or Gemini requests are sent outside the fixture.
import assert from 'node:assert/strict';
const fetchOriginal = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== 'api.openai.com' && url.hostname !== 'generativelanguage.googleapis.com')
    return fetchOriginal(input, options);

  assert.equal(url.protocol, 'https:');
  assert.equal(url.search, '');
  assert.equal(options.method, 'POST');
  const headers = new Headers(options.headers);
  const body = JSON.parse(options.body);
  if (url.hostname === 'api.openai.com') {
    assert.equal(url.pathname, '/v1/responses');
    assert.equal(headers.get('authorization'), 'Bearer sk-synthetic-mode-selection');
    assert.equal(body.store, false);
    assert.deepEqual(body.input, [{role:'user', content:'Orchard draft'}]);
    return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'OpenAI fixture reply'}]}]});
  }
  assert.match(url.pathname, /^\/v1beta\/models\/gemini-[\w.-]+:generateContent$/);
  assert.equal(headers.get('x-goog-api-key'), 'synthetic-mode-selection');
  assert.deepEqual(body.contents, [{role:'user',parts:[{text:'Harbor draft'}]}]);
  return Response.json({candidates:[{finishReason:'STOP',content:{role:'model',parts:[{text:'Gemini fixture reply'}]}}]});
};
