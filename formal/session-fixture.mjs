// Run the server's import, send and interrupt functions without booting
// the application. All storage and turn callbacks below are synthetic.
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {deliverSend} from '../send-delivery.mjs';

const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
function section(start, end) {
  const i = server.indexOf(start), j = server.indexOf(end, i);
  assert.ok(i >= 0 && j > i, 'locate ' + start);
  return server.slice(i, j);
}
const functions = [
  section('function persistResidentDialogue(', 'function hasImportedHistory('),
  section('function hasImportedHistory(', 'const localInference='),
  section('const historyDigest=', '// Cloud execution'),
  section('function requireOnline()', 'const clients='),
  section('async function interrupt(c)', '\n'),
  section('function tracksDiaryTurns(', 'function assistantItem('),
  section('function conversationApiProvider(', 'async function submitConversation('),
  section('async function submitConversation(c,b)', '\n}\nasync function send(') + '\n}',
  section('async function send(c,text,model,', '\n}\n') + '\n}',
].join('\n');

export function session(conversations = [], providers = {}) {
  const calls = [];
  const saved = [];
  const noop = () => {};
  const basic = {reserve: () => [], release: noop, input: () => []};
  const api = runInNewContext(functions + '\n({importHistories, setConversationApiProvider, submitLocalConversation, submitConversation, send, interrupt, persistResidentDialogue})', {
    AbortController, activeLocalTurns: new Map(), executionRevision: 0, closing: false, practice: false,
    responsesChat: providers.responsesChat, geminiChat: providers.geminiChat, localInference: providers.localInference,
    bindDesktopResponsesCredential: noop, bindDesktopGeminiCredential: noop,
    residentTwin: {interrupt: noop}, senderAttribution: noop, sharedExecutionBusy: () => false,
    bundledModel: {name:'fixture'}, codexUnavailable: () => 'Codex disabled',
    Buffer, createHash, randomUUID, conversations, writing: Promise.resolve(), deliverSend,
    groupsFor: () => ({revision: 0}), groupMetadata: () => ({}),
    newConversation: title => ({title, id: randomUUID()}),
    assignCharacterNames: noop, writeConversations: records => saved.push(structuredClone(records)),
    emit: noop, broadcast: noop, queueActivitySync: noop,
    mkdir: noop, writeFile: noop, path: {join: () => 'fixture'}, data: '', durableConversations: [],
    state: {executionMode: providers.mode || 'online', connected: true, models: [{model: 'fixture'}]},
    projects: null, parties: {currentId: 'none'}, hasScheduledRun: () => false,
    scheduledStarting: false, generationWaiter: null, teamsWaiter: null, startingTodo: false,
    residentWork: {begin: noop},
    residentTurnContext: () => ({}), assertBoardAvailable: noop, assertMapChatRecipient: noop,
    conversationWorkspaces: {snapshot: () => ({turn: {}})}, changed: noop,
    prepareImportedHistoryInput: () => [], attachments: basic, contextBoard: basic,
    modelPolicy: () => ({ok: true}), refresh: noop, checkImageModel: noop,
    equippedSkills: () => [], publicSkill: noop, consumeShot: noop, skillInput: () => [], contextInput: () => [],
    commitAttachments: noop, attachContexts: noop,
    ensureThread: chat => { chat.threadId ||= 'fixture-' + chat.id; },
    rpc: async (method, params) => {
      assert.ok(['turn/start', 'turn/interrupt'].includes(method));
      calls.push({method, ...params});
      return {turn: {id: 'turn-' + calls.length}};
    },
  }, {timeout: 1000});
  return {conversations, calls, saved, ...api};
}
