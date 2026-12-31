import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {ensureAgentWorkspace, standingAgentInstructions} from './codex-workspace-policy.mjs';

const active = new Set(['starting', 'running', 'stopping']);
const chatInstructions = 'This is a personal chat interface. Answer in Japanese unless requested otherwise. Do not run commands or access files unless the user explicitly requests it.';

export function resolveWorkspaceDirectory(data, override) {
  if (override === undefined || override === '') return path.join(data, 'workspace');
  if (typeof override !== 'string' || !path.isAbsolute(override)) throw Error('CHAT_UI_WORKSPACE_DIRには作業フォルダの絶対パスを指定してください。');
  return path.normalize(override);
}

// A castle confirmation authorizes one transition, not a reusable API key.
// Only the resulting per-chat choice survives a restart.
export class CastlePermits {
  #pending = new Map();
  issue(tool, chatId) {
    const valid = tool === 'files' && typeof chatId === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(chatId);
    if (!valid && !(tool === 'terminal' && chatId === undefined)) throw Error('許可の対象を確認してください。');
    const permit = randomUUID();
    this.#pending.set(tool + ':' + (chatId ?? ''), {permit, expires: Date.now() + 60_000});
    return {permit};
  }
  consume(permit, tool, chatId) {
    const key = tool + ':' + (chatId ?? '');
    const pending = this.#pending.get(key);
    if (!pending || pending.permit !== permit) return false;
    this.#pending.delete(key);
    return Date.now() < pending.expires;
  }
  revoke(chatId) { this.#pending.delete('files:' + chatId); }
}

export function restoreWorkPermission(chat) {
  if (chat.workMode === 'work' && chat.workPermitFor !== chat.id) chat.workMode = 'chat';
  if (chat.workMode !== 'work') delete chat.workPermitFor;
  if (chat.workMode !== 'work' || chat.workReadersFor !== chat.id) {
    delete chat.workReadersFor;
    if (chat.workshop) delete chat.workshop.report;
  }
}

// Explicit ordinary-chat consent is separate from automatic/party work. The
// scope captured by a send is immutable while its asynchronous setup proceeds.
export class ConversationWorkspaces {
  constructor({directory, save, guard, changed}) {
    this.directory = directory; this.save = save; this.guard = guard; this.changed = changed;
    this.pending = new Set(); this.blocked = new Set();
  }
  assertAvailable(chat) {
    if (this.pending.size || this.blocked.has(chat.id)) throw Error('実行範囲の保存を確認してから送信してください。');
  }
  snapshot(chat, {readOnly = false} = {}) {
    this.assertAvailable(chat);
    const work = !readOnly && !chat.project && chat.workMode === 'work' && chat.workPermitFor === chat.id;
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(chat.id)) throw Error('Invalid conversation ID');
    const cwd = work ? path.join(this.directory, 'chats', chat.id) : this.directory;
    const developerInstructions = chatInstructions + '\n\n' + standingAgentInstructions +
      (work ? '\nLOCAL_WORKSPACE_TASK: Only create or edit files inside this conversation\'s assigned working directory. Do not initialize a repository, run Git, publish, or access other conversations. Do not use network tools. For a new web prototype with no requested stack, prefer a single self-contained index.html with inline CSS and scripts that works offline without storage or external dependencies. Explain the resulting filenames and checks.' : '\nThis turn is read-only. Do not modify files.');
    return {key: (work ? 'work:' : 'chat:') + cwd, cwd,
      historyDirectory: path.join(this.directory, 'chats', chat.id, '.a2acraft-history'),
      thread: {cwd, approvalPolicy: 'never', sandbox: work ? 'workspace-write' : 'read-only', developerInstructions,
        ...(!work && {config: {'features.shell_tool': false, 'features.unified_exec': false, web_search: 'disabled'}})},
      // Inherit the verified thread policy, including managed deny rules.
      turn: {cwd, approvalPolicy: 'never'}};
  }
  async prepare(scope) { await ensureAgentWorkspace(scope.cwd); return scope; }
  assertChangeAllowed(chat) {
    if (chat.project) throw Error('projectの作業範囲は依頼時の設定に従います。');
    if (this.pending.size || active.has(chat.status) || this.guard(chat)) throw Error('進行中の処理が終わってから実行範囲を変更してください。');
  }
  async change(chat, mode, readers = false) {
    if (!['chat', 'work'].includes(mode)) throw Error('実行範囲を選択してください。');
    this.assertChangeAllowed(chat);
    this.pending.add(chat.id);
    const previous = chat.workMode, previousGrant = chat.workPermitFor;
    const previousReaders=chat.workReadersFor, previousShop=chat.workshop;
    try {
      if (mode === 'work') {
        if (!/^[A-Za-z0-9_-]{1,120}$/.test(chat.id)) throw Error('Invalid conversation ID');
        await ensureAgentWorkspace(path.join(this.directory, 'chats', chat.id));
      }
      if (active.has(chat.status) || this.guard(chat)) throw Error('処理が始まりました。完了後に実行範囲を変更してください。');
      chat.workMode = mode;
      if (mode === 'work') chat.workPermitFor = chat.id; else delete chat.workPermitFor;
      if (mode === 'work' && readers === true) chat.workReadersFor = chat.id;
      else {
        delete chat.workReadersFor;
        if (chat.workshop?.report) {
          chat.workshop = {...chat.workshop};
          delete chat.workshop.report;
        }
      }
      await this.save();
      this.blocked.delete(chat.id); this.changed(chat);
      return chat;
    } catch (error) {
      if (previous === undefined) delete chat.workMode; else chat.workMode = previous;
      if (previousGrant === undefined) delete chat.workPermitFor; else chat.workPermitFor = previousGrant;
      if (previousReaders === undefined) delete chat.workReadersFor; else chat.workReadersFor=previousReaders;
      if (previousShop === undefined) delete chat.workshop; else chat.workshop=previousShop;
      this.blocked.add(chat.id);
      throw error;
    } finally { this.pending.delete(chat.id); }
  }
}
