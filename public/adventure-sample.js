import {questTextFor} from './i18n-quests.js';

const sampleId = 'sample-village-forest-note';
export const sampleVillageRequest = '森へ行く仲間の集合メモを作る';

const draftKey = 'a2acraft-demo-village-adventure-v1';
const resultKey = draftKey + '-accepted';
// The built-in guide exists in both the small and populated sample villages.
export const sampleGuideId = 'demo1';

function validReceipt(receipt) {
  const time = value => Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000;
  return time(receipt?.startedAt) && (receipt.acceptedAt === undefined ||
    (time(receipt.acceptedAt) && receipt.acceptedAt >= receipt.startedAt));
}

function decode(raw) {
  try {
    const value = JSON.parse(raw);
    return validReceipt(value) && (!value.guideId || value.guideId === sampleGuideId) ? value : null;
  } catch { return null; }
}

export function createSampleReceiptStore(storage) {
  let current = null;
  function refresh() {
    if (!storage) return false;
    let latest;
    try {
      const accepted = decode(storage.getItem(resultKey));
      latest = accepted?.acceptedAt ? accepted : decode(storage.getItem(draftKey));
    } catch { storage = null; return false; }
    if (JSON.stringify(latest) === JSON.stringify(current)) return false;
    current = latest;
    return true;
  }
  refresh();
  return {
    get current() { return current; },
    tracks(key) { return key === null || key === draftKey || key === resultKey; },
    refresh,
    replace(next) {
      // Ignore a click from an older view if another tab has moved on.
      if (refresh() || current?.acceptedAt) return false;
      // The collected result has its own key: a racing draft write or
      // discard can never erase a completed adventure.
      if (storage) {
        try {
          if (next?.acceptedAt) storage.setItem(resultKey, JSON.stringify(next));
          else if (next) storage.setItem(draftKey, JSON.stringify(next));
          else storage.removeItem(draftKey);
        } catch { storage = null; }
      }
      current = next;
      return !refresh();
    },
  };
}

export function sampleVillageAdventure(receipt, guide) {
  if (!guide || !validReceipt(receipt) || (receipt.guideId && receipt.guideId !== guide.id)) return null;
  const locale = receipt.locale === 'en' ? 'en' : 'ja';
  const result = {
    questId:sampleId, regionId:'village', status:'completed', guideId:guide.id,
    title:questTextFor(sampleVillageRequest, locale),
    output:questTextFor('集合メモ：出発前に村の図書館前で集合。森の入口で人数を確認して、帰りも図書館前で合流しよう。', locale),
    roles:[{name:guide.characterName || guide.title, role:questTextFor('相談・提案', locale)}],
  };
  if (receipt.acceptedAt !== undefined) {
    return {completed:['village'], journal:[{...result, acceptedAt:receipt.acceptedAt}], candidate:null, active:null};
  }
  return {completed:[], journal:[], candidate:result, active:null};
}

// Recording the result in the same companion's conversation lets the village's
// existing work cards link back to the exact exchange, including after reload.
export function recordSampleVillageResult(chats, entry) {
  if (entry?.questId !== sampleId) return;
  const guide = chats.find(chat => chat.id === entry.guideId);
  if (!guide || guide.messages.some(message => message.id === sampleId)) return;
  const messages = [
    {id:sampleId, role:'user', text:entry.title, createdAt:entry.acceptedAt},
    {id:sampleId+'-reply', role:'assistant', text:entry.output, createdAt:entry.acceptedAt},
  ];
  // Keep an outstanding or failed turn last, so its reply and status stay
  // attached to the right request.
  const pending = guide.messages.findLastIndex(message => message.role === 'user' && !message.steer);
  const separateTurn = !['completed','idle'].includes(guide.status) && pending >= 0;
  guide.messages.splice(separateTurn ? pending : guide.messages.length, 0, ...messages);
}
