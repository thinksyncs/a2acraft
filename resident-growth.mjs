// Explore a grounded two-chat encounter one question at a time. The root messages
// remain the evidence, even when the immediate parent is an exploratory question.
import {createHash} from 'node:crypto';
import {resolveTwinAnchor} from './resident-twin.mjs';
import {growthFamilyLabels, growthMethods, growthPerspectives, growthQuestion} from './resident-growth-dialogue.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const settling = new Set(['starting', 'running', 'stopping']);
const questionKey = (seed, perspective, method) => digest(['resident-growth-v1', seed, perspective, method]);

function citedRoots(seed, roots) {
  const references = seed.residentTwin.sources;
  if (!Array.isArray(references) || references.length !== 2) return null;
  const anchors = [], origins = new Set();
  for (const reference of references) {
    const chat = roots.get(reference?.id);
    const anchor = resolveTwinAnchor(chat, reference, seed);
    if (!anchor) return null;
    const origin = chat.migration?.sourceThreadId || chat.threadId || chat.id;
    if (origins.has(origin)) return null;
    origins.add(origin);
    anchors.push(anchor);
  }
  return anchors;
}

function parentQuestion(chat) {
  if (!chat || settling.has(chat.status)) return null;
  const message = chat.messages?.find(item => item.residentQuestion && item.id &&
    item.origin === 'resident-twin' && item.text === chat.residentTwin.question);
  return message && {id:chat.id, name:chat.characterName || chat.title, messageId:message.id, excerpt:message.text};
}

export function findGrowthPair(chats, eligibleRoots) {
  const roots = new Map(eligibleRoots.map(chat => [chat.id, chat]));
  const residents = new Map();
  const families = [];
  for (const chat of chats) {
    const twin = chat.residentTwin;
    if (!twin) continue;
    residents.set(twin.key, chat);
    // A family diary is shared with its child, never a seed for auto-growth.
    if (!chat.familyOriginId && !twin.growth && parentQuestion(chat)) {
      const anchors = citedRoots(chat, roots);
      if (anchors) families.push({seed:chat, anchors});
    }
  }

  const familyLabels = growthFamilyLabels(families);

  // Take turns across families. Open each perspective before asking narrower
  // questions; a small village gets breadth without indefinitely deep nesting.
  for (const method of [null, ...growthMethods]) {
    for (const [index, perspective] of growthPerspectives.entries()) {
      for (const {seed, anchors} of families) {
        const seedKey = seed.residentTwin.key;
        const key = questionKey(seedKey, perspective, method);
        if (residents.has(key)) continue;
        const parent = method ? residents.get(questionKey(seedKey, perspective, null)) : seed;
        const prior = parentQuestion(parent);
        if (!prior) continue;
        // A perspective discusses one participant's evidence. Its follow-up
        // brings the other participant back to consider that new question.
        const anchor = anchors[(index + (method ? 1 : 0)) % 2];
        const sources = [prior, anchor];
        const growth = {seedId:seed.id, rootIds:anchors.map(row => row.id), generation:method ? 3 : 2, perspective, method};
        return {key, signature:digest([sources, anchors, seed.residentTwin.topic]), topic:seed.residentTwin.topic,
          sourceIds:sources.map(row => row.id), sources, anchors, growth, familyLabel:familyLabels.get(seedKey)};
      }
    }
  }
  return null;
}

export function growthDialogue(pair, locale) {
  const {perspective, method} = pair.growth;
  const {title, question} = growthQuestion({locale, topic:pair.topic, perspective, method, anchors:pair.anchors, familyLabel:pair.familyLabel});
  return {title, question, method:'local-exploration',
    lines:pair.sources.map(source => ({sourceId:source.id, text:source.excerpt}))};
}


// A newly related pair can arrive after a village has already named earlier
// explorations. Keep existing names stable and distinguish the new entry.
export function availableGrowthTitle(title, sources, chats) {
  const occupied = new Set(chats.map(chat => chat.title));
  if (!occupied.has(title)) return title;
  const details = sources.map(source => (source.focus || source.name || '').slice(0, 15)).filter(Boolean).join(' / ');
  const trim = (value, length) => value.slice(0, length).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
  for (let index = 1; ; index++) {
    const suffix = ' · ' + (details || '2') + (index > 1 ? ' (' + index + ')' : '');
    const candidate = trim(title, 80 - suffix.length) + suffix;
    if (!occupied.has(candidate)) return candidate;
  }
}
