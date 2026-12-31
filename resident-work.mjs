import path from 'node:path';
import {canReadNotes,delivery,organizeNote,readableNote} from './public/village-workshop.js';
import { constants } from 'node:fs';
import { lstat, open, opendir } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';

const formats = new Map([
  ['.html', 'app'], ['.htm', 'app'], ['.txt', 'text'], ['.md', 'text'], ['.csv', 'text'],
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.webp', 'image/webp'],
]);
const maxSize = 2 * 1024 * 1024;
const hidden = /^(?:\.|agents(?:\.|$)|node_modules$|vendor$|proton|auth(?:\.|$)|credentials?|secrets?|tokens?|passwords?|id_rsa|private[-_.])/i;
const eligible = name => !hidden.test(name) && name.length <= 160 && !/[/\\:\p{Cc}\p{Cf}]/u.test(name);
const busy = chat => ['starting', 'running', 'stopping'].includes(chat.status);
const missing = () => Error('work_unavailable');
const permitted = chat => chat && !chat.project && chat.workMode === 'work' &&
  chat.workPermitFor === chat.id && /^[a-zA-Z0-9_-]{1,120}$/.test(chat.id);

// Never take a filesystem path from the view or from a reply. Only inspect
// regular files in this chat's work area, including common output folders.
async function checkedDirectory(directory) {
  let parent = path.parse(directory).root;
  if (!parent) throw missing();
  for (const part of path.relative(parent, directory).split(path.sep)) {
    if (/^(?:\.ssh|proton(?:[ ._-]*(?:mail|drive|pass)))$/i.test(part)) throw missing();
    parent = path.join(parent, part);
    const info = await lstat(parent);
    if (info.isSymbolicLink() || !info.isDirectory()) throw missing();
  }
}
function revision(id, name, info) {
  return createHash('sha256').update(JSON.stringify([id, name, info.dev, info.ino, info.size,
    info.ctimeMs, info.mtimeMs])).digest('hex');
}
function regular(info) {
  return info.isFile() && info.nlink === 1 && info.size > 0 && info.size <= maxSize;
}

async function inventory(directory, id) {
  const root = path.join(directory, 'chats', id);
  const files = [];
  let budget = 512;
  async function scan(folder) {
    const dir = path.join(root, folder);
    await checkedDirectory(dir);
    for await (const entry of await opendir(dir)) {
      if (--budget < 0 || files.length >= 80) break;
      if (!eligible(entry.name)) continue;
      if (!folder && entry.isDirectory() && /^(?:dist|out|output|outputs|public|artifacts|deliverables)$/i.test(entry.name)) {
        await scan(entry.name);
        continue;
      }
      const kind = formats.get(path.extname(entry.name).toLowerCase());
      if (!kind || !entry.isFile()) continue;
      const name = folder ? folder + '/' + entry.name : entry.name;
      const stat = await lstat(path.join(root, name)).catch(() => null);
      if (stat && regular(stat)) files.push({name, kind, size: stat.size,
        modified: Math.trunc(stat.mtimeMs), version: revision(id, name, stat)});
    }
  }
  await scan('');
  return files.sort((a, b) => b.modified - a.modified || a.name.localeCompare(b.name));
}

async function readOutput(directory, id, file) {
  const target = path.join(directory, 'chats', id, file.name);
  await checkedDirectory(path.dirname(target));
  const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const verify = async () => {
      const stat = await handle.stat();
      if (!regular(stat) || revision(id, file.name, stat) !== file.version) throw missing();
    };
    await verify();
    const bytes = Buffer.alloc(file.size);
    let used = 0;
    while (used < file.size) {
      const {bytesRead} = await handle.read(bytes, used, file.size - used, used);
      if (!bytesRead) throw missing();
      used += bytesRead;
    }
    await verify();
    if (file.kind.startsWith('image/')) return 'data:' + file.kind + ';base64,' + bytes.toString('base64');
    if (bytes.includes(0)) throw missing();
    return new TextDecoder('utf-8', {fatal:true}).decode(bytes);
  } finally { await handle.close(); }
}

export const previewHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-DNS-Prefetch-Control': 'off',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()',
  'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; frame-src 'none'; base-uri 'none'; frame-ancestors 'self'",
};

export class ResidentWork {
  #previews = new Map();
  #before = new WeakMap();
  #reading = new WeakMap();
  constructor(workspaces, findChat) {
    this.workspaces = workspaces;
    this.findChat = findChat;
  }
  // Store only opaque revisions of files changed during successful work turns.
  // A file's existence alone says nothing about whether it runs.
  async begin(chat, scope) {
    this.#before.delete(chat);
    this.#reading.delete(chat);
    // An empty set distinguishes a new turn without a delivery from a pre-0.4.37 record.
    if (chat.activity) chat.activity.workRevisions = [];
    if (!permitted(chat) || scope.thread.sandbox !== 'workspace-write') return;
    const activity=chat.activity;
    if (activity && canReadNotes(chat)) this.#reading.set(chat,activity);
    const files = await inventory(this.workspaces.directory, chat.id).catch(() => null);
    if (files && activity===chat.activity) this.#before.set(chat, {activity, files: new Set(files.map(f => f.version))});
  }
  async finish(chat) {
    const before = this.#before.get(chat);
    this.#before.delete(chat);
    if (!before || chat.status !== 'completed' || chat.error || !permitted(chat)) return false;
    const files = await inventory(this.workspaces.directory, chat.id);
    if (before.activity !== chat.activity || chat.status !== 'completed' || chat.error ||
        !permitted(chat) || this.findChat(chat.id) !== chat) return false;
    const previous = new Set(Array.isArray(chat.workRevisions) ? chat.workRevisions : []);
    const next = files.map(f => f.version).filter(v => previous.has(v) || !before.files.has(v));
    const delivered = next.filter(v => !before.files.has(v));
    const note = files.find(f => delivered.includes(f.version) && readableNote(f));
    let report;
    if (note && before.activity && this.#reading.get(chat)===before.activity && canReadNotes(chat)) {
      // A revoke or another turn can intervene while a file is being read.
      const ticket = before.activity;
      try {
        this.#allowed(chat);
        const text = await readOutput(this.workspaces.directory,chat.id,note);
        this.#allowed(chat);
        if (this.#reading.get(chat) === ticket && canReadNotes(chat)) report = organizeNote(text).report;
      } catch { /* An unreadable document never fails a successful work turn. */ }
      finally { if (this.#reading.get(chat) === ticket) this.#reading.delete(chat); }
      if (before.activity !== chat.activity || chat.status !== 'completed' || chat.error ||
          !permitted(chat) || this.findChat(chat.id) !== chat) return false;
    }
    if (delivered.length) {
      const receipt = delivery(chat,delivered,note?.version,report);
      if (receipt) chat.workshop = receipt;
    }
    if (chat.activity) chat.activity.workRevisions = delivered;
    if (!delivered.length && JSON.stringify(next) === JSON.stringify(chat.workRevisions || [])) return false;
    chat.workRevisions = next;
    return true;
  }
  // 0.4.36 recorded only the cumulative revisions. Recover the last turn from
  // matching metadata, without opening files or inferring ownership from names.
  async restoreActivity(chat) {
    const activity = chat?.activity;
    if (!permitted(chat) || chat.status !== 'completed' || chat.error ||
        !Array.isArray(chat.workRevisions) || !chat.workRevisions.length ||
        !activity || Object.hasOwn(activity, 'workRevisions') ||
        !Number.isSafeInteger(activity.startedAt) || !Number.isSafeInteger(activity.completedAt) ||
        activity.startedAt > activity.completedAt) return false;
    const files = await this.list(chat);
    if (activity !== chat.activity || chat.status !== 'completed' || chat.error ||
        Object.hasOwn(activity, 'workRevisions')) return false;
    activity.workRevisions = files.filter(f => f.fromWork && f.modified >= activity.startedAt &&
      f.modified <= activity.completedAt).map(f => f.version);
    return true;
  }
  #allowed(chat) {
    if (!permitted(chat) || this.findChat(chat.id) !== chat) throw missing();
    this.workspaces.assertAvailable(chat);
    if (busy(chat)) throw Error('work_busy');
  }
  async list(chat) {
    this.#allowed(chat);
    const files = await inventory(this.workspaces.directory, chat.id).catch(() => { throw missing(); });
    this.#allowed(chat);
    const recorded = new Set(Array.isArray(chat.workRevisions) ? chat.workRevisions : []);
    return files.map(f => ({...f, fromWork: recorded.has(f.version)}));
  }
  async use(chat, version, source = false) {
    const file = (await this.list(chat)).find(f => f.version === version);
    if (!file) throw missing();
    const result = await readOutput(this.workspaces.directory, chat.id, file).catch(() => { throw missing(); });
    this.#allowed(chat);
    if (file.kind !== 'app' || source) return {content: result};
    // Single-use, short-lived URL. Do not put the filename, chat ID or source in a URL.
    const token = randomUUID();
    for (const [key, row] of this.#previews) {
      if (row.until <= Date.now() || row.chat === chat) this.#previews.delete(key);
    }
    if (this.#previews.size >= 8) this.#previews.delete(this.#previews.keys().next().value);
    this.#previews.set(token, {chat, version, until: Date.now() + 15000});
    return {preview: '/api/resident-work/view/' + token};
  }
  revoke(chat) {
    this.#reading.delete(chat);
    for (const [key, row] of this.#previews) if (row.chat === chat) this.#previews.delete(key);
  }
  async preview(token) {
    const row = this.#previews.get(token);
    this.#previews.delete(token);
    if (!row || row.until <= Date.now()) throw missing();
    return (await this.use(row.chat, row.version, true)).content;
  }
}
