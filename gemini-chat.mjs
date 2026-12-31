export const GEMINI_CHAT_MODEL = 'gemini-3.5-flash-lite';

const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_CHAT_MODEL}:generateContent`;
const maxHistoryExchanges = 6;
const maxHistoryCharacters = 24000;

function cleanKey(value) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return /^[!-~]{8,1024}$/.test(trimmed) ? trimmed : '';
}

function httpError(status) {
  if (!Number.isInteger(status)) return new Error('Gemini API request failed.');
  const hint = {
    400: ' Check the API key and request settings.',
    401: ' Check the API key.',
    403: ' Check Gemini API access for this project.',
    404: ' Check model availability for this project.',
    429: ' Check Gemini API quota and rate limits.',
  }[status] || '';
  return new Error(`Gemini API HTTP ${status}.${hint}`);
}

export function createGeminiChat(key, request = globalThis.fetch, { macKeychain = false } = {}) {
  let credential = cleanKey(key);
  let history = new WeakMap();
  let lifetime = new AbortController();

  function replaceCredential(value) {
    const previous = lifetime;
    credential = cleanKey(value);
    history = new WeakMap();
    lifetime = new AbortController();
    previous.abort();
  }

  function check() {
    if (credential) return;
    throw new Error(macKeychain
      ? 'Set a key in View → Set Gemini API Key… (表示 → Gemini APIキーを設定…). Check that your login Keychain is unlocked.'
      : 'Set A2ACRAFT_GEMINI_API_KEY and restart A2ACraft.');
  }

  async function reply(chat, text, signal) {
    check();
    const active = lifetime.signal;
    const committed = history.get(chat);
    const user = { role: 'user', parts: [{ text }] };
    const contents = [...(committed || []), user];
    const combined = AbortSignal.any([signal, active, AbortSignal.timeout(90000)]);
    let response;
    let data;
    try {
      combined.throwIfAborted();
      response = await request(endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: combined,
        headers: { 'x-goog-api-key': credential, 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents, generationConfig: { maxOutputTokens: 3000 } }),
      });
      if (response.ok) data = await response.json();
      combined.throwIfAborted();
    } catch {
      signal.throwIfAborted();
      if (active.aborted) throw new Error('Gemini API key changed. Retry if a key is configured.');
      throw new Error(combined.aborted ? 'Gemini API timeout.' : 'Gemini API connection failed.');
    }
    if (!response.ok) throw httpError(response.status);

    const candidate = data?.candidates?.[0];
    const parts = candidate?.content?.parts;
    const answer = candidate?.finishReason === 'STOP' && Array.isArray(parts)
      ? parts.filter(part => part?.thought !== true && typeof part?.text === 'string')
        .map(part => part.text).join('').trim()
      : '';
    if (!answer) throw new Error('Gemini API returned no complete text reply.');

    return {
      answer,
      commit() {
        if (active.aborted || history.get(chat) !== committed) return;
        // Include only text sent to and received from this provider during this process.
        const model = { role: 'model', parts: [{ text: answer }] };
        const turns = [...contents, model].slice(-maxHistoryExchanges * 2);
        while (turns.reduce((size, turn) => size + turn.parts[0].text.length, 0) > maxHistoryCharacters) {
          turns.splice(0, 2);
        }
        history.set(chat, turns);
      },
    };
  }

  return { model: GEMINI_CHAT_MODEL, check, reply, replaceCredential };
}
