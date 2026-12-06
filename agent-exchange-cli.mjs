import { homedir } from 'node:os';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readJson } from './agent-exchange-store.mjs';

const version = 1;
const maxInputBytes = 64 * 1024;
const string = { type: 'string' };
const peerId = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const requestId = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' };
const body = { type: 'string', minLength: 1, maxLength: 4000 };
const name = { type: 'string', minLength: 1, maxLength: 80 };
function object(properties, required = Object.keys(properties)) {
  return { type: 'object', properties, required, additionalProperties: false };
}
const card = object({ version: { const: 1 }, id: peerId, name, publicKey: string });
const replyDecision = object({ decision: { enum: ['answer', 'decline'] }, text: body });
function action(description, inputSchema) { return { description, inputSchema }; }
export const exchangeCommandSchemas = {
  init: action('Create an identity in this private profile.', object({ name })),
  card: action('Read the public card to give a chosen contact.', object({})),
  pair: action('Trust a verified contact card and map it to an existing private shared folder.', object({ card, folder: string })),
  peers: action('List paired identities and display names.', object({})),
  ask: action('Send a question. Reuse its ID when retrying the same question.', object({ peer: peerId, id: requestId, text: body, ttlSeconds: { type: 'integer', minimum: 60, maximum: 604800, default: 86400 } }, ['peer', 'id', 'text'])),
  inbox: action('Read incoming pending questions and acknowledge receipt.', object({})),
  answer: action('Return a text answer to an incoming question.', object({ peer: peerId, id: requestId, text: body })),
  decline: action('Decline an incoming question, optionally with a reason.', object({ peer: peerId, id: requestId, text: { type: 'string', maxLength: 4000 } }, ['peer', 'id'])),
  status: action('Read one question, its receipt and any response. Specify direction for matching incoming and outgoing IDs.', object({ peer: peerId, id: requestId, direction: { enum: ['incoming', 'outgoing'] } }, ['peer', 'id'])),
  overview: action('Read profile, peers and questions without acknowledging receipt.', object({}))
};
const options = Object.fromEntries(['profile','name','peer','id','text','ttl-seconds','folder','card-file','direction'].map(key => [key, { type: 'string' }]));
const hints = {
  CARD_NOT_FOUND: 'Wait for the other operator to share their public card through your agreed channel. Confirm the file path and retry the same pair command.',
  INVALID_ARGUMENT: 'Run describe for field names, limits and valid action arguments.',
  NOT_INITIALIZED: 'Run init with a display name in the intended private profile.',
  ALREADY_INITIALIZED: 'Run card to read the existing identity, or select a different --profile.',
  UNKNOWN_PEER: 'Run peers. To add a contact, verify their public card and run pair.',
  NOT_FOUND: 'Check peer and question ID with overview. For a remote folder, allow time for sync.',
  CONFLICT: 'Check overview. Use an existing ID only for the same question and specify direction on ambiguous status.',
  EXPIRED: 'Read status. Start a new question with a fresh ID if it is still needed.',
  INVALID_RECORD: 'Check the paired contact and folder. Have both parties inspect the record before retrying.',
  UNAVAILABLE: 'Check that the local profile and paired folder are available with the expected access.',
  LIMIT: 'Check the input and profile limits before retrying.'
};
function invalid(message) { return Object.assign(new Error(message), { code: 'INVALID_ARGUMENT' }); }
function describe() {
  return {
    usage: 'agent-exchange-cli.mjs [--profile DIR] COMMAND [--field VALUE ...], or one JSON object on stdin',
    input: { command: 'ask', args: { peer: '<ID from peers>', id: 'question-1', text: 'Which test passed?' } },
    output: { success: '{version:1,ok:true,command,result}', failure: '{version:1,ok:false,command,error:{code,message,next}}' },
    commands: exchangeCommandSchemas,
    scopedReply: {
      usage: 'respond --peer PEER --id ID',
      description: 'The host selects a verified incoming inbox row and fixes its peer and ID in argv. Pipe only the model decision and message to stdin.',
      stdin: replyDecision
    },
    setup: ['Each operator uses a private profile. Run init, then card. Share only the public card and verify its ID through a trusted channel.',
      'Both operators run pair with the other card and their local path to the same private shared or synced folder. The folder must exist; give only this pair access.',
      'Send ask. The recipient runs inbox then answer or decline. The sender reads status. A receipt means the recipient read the inbox.'],
    flags: { '--card-file': 'For pair, accepts a raw public card or the complete JSON output of card.', '--ttl-seconds': 'Sets ttlSeconds for ask.' }
  };
}

export function defaultExchangeProfile() {
  const id = 'com.thinksyncs.chatui.tauri';
  if (process.env.CHAT_UI_DATA_DIR) return path.resolve(process.env.CHAT_UI_DATA_DIR, 'agent-exchange');
  const home = homedir();
  const base = process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') :
    process.platform === 'win32' ? process.env.APPDATA || path.join(home, 'AppData', 'Roaming') :
      process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  return path.join(base, id, 'data', 'agent-exchange');
}
function json(source) {
  try { return JSON.parse(source); } catch { throw invalid('Expected a UTF-8 JSON object.'); }
}
function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
async function stdinObject() {
  const buffers = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > maxInputBytes) throw invalid('JSON input exceeds 64 KiB.');
    buffers.push(chunk);
  }
  const source = Buffer.concat(buffers).toString('utf8').trim();
  return source ? json(source) : undefined;
}
async function readCard(file) {
  let value;
  try { value = await readJson(path.resolve(file)); }
  catch { throw invalid('--card-file requires a readable, regular public card JSON file.'); }
  if (value === undefined) throw Object.assign(new Error('Public card file has not arrived at the specified path.'), { code: 'CARD_NOT_FOUND' });
  return value?.version === version && value.ok === true && value.command === 'card' ? value.result?.card : value;
}

async function runCli() {
  let command = null;
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { ...options, help: { type: 'boolean', short: 'h' } } });
    const { profile, help, ...fields } = values;
    if (profile !== undefined && !profile.trim()) throw invalid('Provide a non-empty --profile path.');
    if (positionals.length > 1) throw invalid('Provide a single command and use flags or JSON for its fields.');
    command = help ? 'describe' : positionals[0] ?? null;
    let args;
    if (!command && !process.stdin.isTTY) {
      const input = await stdinObject();
      if (input !== undefined) {
        if (!plainObject(input) || typeof input.command !== 'string' || Object.keys(input).some(key => !['command','args'].includes(key))) {
          throw invalid('Provide an object with command and optional args.');
        }
        command = input.command;
        args = input.args;
      }
    }
    command ??= 'describe';
    if (command === 'help') command = 'describe';
    let result;
    if (command === 'describe') result = describe();
    else if (command === 'respond') {
      if (positionals[0] !== 'respond' || Object.keys(fields).length !== 2 ||
          !fields.peer || !fields.id || process.stdin.isTTY) {
        throw invalid('Use respond --peer PEER --id ID with a decision and text on stdin.');
      }
      const decision = await stdinObject();
      if (!plainObject(decision) || Object.keys(decision).length !== 2 ||
          !['answer','decline'].includes(decision.decision) || typeof decision.text !== 'string' || !decision.text.trim()) {
        throw invalid('Provide exactly two fields on stdin. Set decision to answer or decline and set text to a non-empty message.');
      }
      const { agentExchange } = await import('./agent-exchange.mjs');
      result = await agentExchange(profile ? path.resolve(profile) : defaultExchangeProfile(), decision.decision,
        { peer: fields.peer, id: fields.id, text: decision.text });
    } else {
      if (!Object.hasOwn(exchangeCommandSchemas, command)) throw invalid('Unknown command.');
      const schema = exchangeCommandSchemas[command].inputSchema;
      const entries = Object.entries(fields);
      if (entries.length && args !== undefined) throw invalid('Supply command arguments either as flags or as a JSON object.');
      if (entries.length) {
        args = {};
        for (const [key, value] of entries) {
          const field = key === 'ttl-seconds' ? 'ttlSeconds' : key === 'card-file' ? 'card' : key;
          if (!Object.hasOwn(schema.properties, field)) throw invalid(`Unexpected flag --${key} for ${command}.`);
          args[field] = field === 'card' ? await readCard(value) : field === 'ttlSeconds' ? Number(value) : value;
        }
      } else if (args === undefined && positionals.length && Object.keys(schema.properties).length && !process.stdin.isTTY) {
        args = await stdinObject();
      }
      if (args === undefined) args = {};
      if (!plainObject(args) || Object.keys(args).some(key => !Object.hasOwn(schema.properties, key))) throw invalid(`Unexpected argument for ${command}.`);
      for (const key of schema.required) if (!Object.hasOwn(args, key)) throw invalid(`Missing ${key} for ${command}.`);
      const { agentExchange } = await import('./agent-exchange.mjs');
      result = await agentExchange(profile ? path.resolve(profile) : defaultExchangeProfile(), command, args);
    }
    console.log(JSON.stringify({ version, ok: true, command, result }));
  } catch (error) {
    const code = Object.hasOwn(hints, error.code) ? error.code :
      error.code?.startsWith('ERR_PARSE_ARGS') || ['ENOENT','EISDIR'].includes(error.code) ? 'INVALID_ARGUMENT' : 'UNAVAILABLE';
    console.log(JSON.stringify({ version, ok: false, command, error: { code, message: error.message, next: hints[code] } }));
    process.exitCode = 1;
  }
}

export async function isExchangeEntrypoint(meta) {
  if (typeof meta.main === 'boolean') return meta.main;
  if (!process.argv[1]) return false;
  return fileURLToPath(meta.url) === await realpath(process.argv[1]).catch(() => undefined);
}

if (await isExchangeEntrypoint(import.meta)) await runCli();
