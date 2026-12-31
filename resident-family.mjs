// A player-directed book is independent of automatic pair selection. These
// functions never mutate conversations. The server commits the returned family
// and (only on birth) a fresh, isolated conversation in one snapshot.
import {lessons, question as voiceQuestion} from './resident-voice.mjs';
import {normalize as voiceKey} from './resident-himepiyo.mjs';
import {createHash} from 'node:crypto';
import {redactHistoryText, visibleHistoryText} from './codex-history.mjs';
import {mapTranscriptText} from './public/world-dialogue.js';
import {residentSeed} from './public/character-appearance.js';

const busy = chat => !chat || ['starting', 'running', 'stopping'].includes(chat.status);
const skillNames = new Set(['research', 'build', 'design', 'review']);
const normalize = text => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
const digest = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const nameOf = chat => redactHistoryText(String(chat.characterName || chat.title || chat.id)).slice(0, 80);

function visible(message) {
  if (!message.id || message.localRecord || message.residentQuestion ||
      (message.channel && message.channel !== 'final') ||
      (message.recipient && !['all', 'user'].includes(message.recipient))) return '';
  return mapTranscriptText(visibleHistoryText(message.role, message.text) || '').trim();
}

function excerpts(chat, messages = chat.messages.slice(-24).reverse()) {
  const options = [];
  for (const message of messages) {
    const text = visible(message).slice(0, 2400)
      .replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/gu, ' ')
      .replace(/https?:\/\/[^\s<>"）]+|\b[^\s@]+@[^\s@]+|\[REDACTED(?: PRIVATE KEY)?\]|\p{Cc}|\p{Cf}/giu, ' ')
      .replace(/\s+/gu, ' ');
    for (const sentence of text.split(/(?<=[。！？!?])|(?<=[.])\s+/u)) {
      const excerpt = [...sentence.trim()].slice(0, 200).join('');
      if (!/[\p{L}\p{N}]/u.test(excerpt)) continue;
      const key = digest([chat.id, message.id, excerpt]);
      if (!options.some(x => x.digest === key)) options.push({messageId:message.id, digest:key, excerpt});
      if (options.length === 8) return options;
    }
  }
  return options;
}

function indexVillage(chats) {
  const people = new Map(chats.map(chat => [chat.id, chat]));
  const books = new Map(chats.filter(chat => chat.family).map(chat => [chat.family.id, chat.family]));
  const occupied = new Set([...books.values()].flatMap(book => book.parentIds));
  const originOf = chat => books.get(chat.familyOriginId);
  function available(chat) {
    if (busy(chat) || occupied.has(chat.id) || chat.project) return false;
    if (chat.familyOriginId) {
      const origin = originOf(chat);
      if (origin?.stage !== 'independent' || origin.childId !== chat.id) return false;
    } else if (chat.migration || chat.residentTwin) return false;
    return excerpts(chat).length > 0;
  }
  function ancestry(person) {
    const ids = new Set(), pending = [person];
    while (pending.length) {
      const chat = pending.pop();
      if (!chat || ids.has(chat.id)) return null;
      ids.add(chat.id);
      if (!chat.familyOriginId) continue;
      const origin = originOf(chat);
      if (origin?.childId !== chat.id) return null;
      pending.push(...origin.parentIds.map(id => people.get(id)));
    }
    return ids;
  }
  function compatible(a, b) {
    if (a.id === b.id || (a.threadId && a.threadId === b.threadId)) return false;
    const left = ancestry(a), right = ancestry(b);
    return left && right && ![...left].some(id => right.has(id));
  }
  return {people, books, available, compatible};
}

// Completion alone cannot identify a request. A timed-out turn/start may
// leave an answer without its own user row between two ordinary turns.
function sameTurn(request, answer) {
  return typeof request.replyTurnId === 'string' && request.replyTurnId.length > 0 &&
    request.replyTurnId === answer?.replyTurnId;
}

// A completed, user-driven exchange must start strictly after the checkpoint.
// An old reply, a scheduled run or a party assignment cannot earn a milestone.
function exchange(book, child) {
  if (!child || book.childId !== child.id || child.familyOriginId !== book.id ||
      child.status !== 'completed' || child.error || !['infant', 'youth'].includes(book.stage)) return null;
  const start = book.stage === 'infant' ? 1 : book.checkpoint;
  if (!Number.isSafeInteger(start) || start < 1) return null;
  const messages = child.messages;
  let answer;
  for (let i = messages.length - 1; i >= start; --i) {
    const m = messages[i];
    if (m.role === 'user') {
      if (!sameTurn(m, answer) || !visible(m) || m.scheduleId || m.partyQuestId || m.steer || m.sentAs || m.teamsDraftId) return null;
      return {userId:m.id, answerId:answer.id};
    }
    if (!answer && quotableAnswer(m)) answer = m;
  }
  return null;
}

// Quote only a recorded milestone, even when it has left the chat window.
// A later chat (or a new family of the child's own) cannot replace its source.
function quotableAnswer(m) {
  return m?.role === 'assistant' && !m.unconfirmedTurn && m.origin !== 'resident-twin' && visible(m);
}

function letterOptions(book, child) {
  if (book.stage !== 'independent' || book.letter || busy(child) ||
      child.familyOriginId !== book.id || child.id !== book.childId) return [];
  return [['first', book.firstTurn], ['solo', book.soloTurn]].flatMap(([turn, source]) => {
    if (!source?.answerId || !source.userId) return [];
    const start = child.messages.findIndex(m => m.id === source.userId && m.role === 'user');
    const end = child.messages.findIndex(m => m.id === source.answerId);
    if (start < 0 || end <= start || child.messages.slice(start + 1, end).some(m => m.role === 'user')) return [];
    const request = child.messages[start], answer = child.messages[end];
    // Already recorded milestones from before turn tracking pin both message IDs.
    if ((request.replyTurnId != null || answer.replyTurnId != null) && !sameTurn(request, answer)) return [];
    return quotableAnswer(answer) ? excerpts(child, [answer]).map(option => ({...option, turn})) : [];
  });
}

// The model's lesson pairs remain backwards-compatible. Metadata is attached
// only by the operation that supplied the lesson, never inferred from its text.
function lessonSource(book, prompt) {
  return book.voiceSources?.find(source => source.prompt === prompt);
}

export function voicePlan(book, prompt) {
  const key = voiceKey(prompt);
  for (const [original] of book.voiceLessons ?? []) {
    const record = lessonSource(book, original);
    if (voiceKey(original) === key) return {source:record?.kind ?? 'legacy', prompt:original};
    if (record?.kind === 'parent' && record.aliases.some(a => voiceKey(a.prompt) === key))
      return {source:'alias', prompt:original};
  }
  return {source:'unknown', prompt};
}

export function suggestParent(book, prompt) {
  return !book.consultation && voicePlan(book, prompt).source === 'unknown';
}

function compareSource(book, parentId, digest) {
  return book.voiceSources?.find(s => s.kind === 'parent' && s.parentId === parentId &&
    s.digest === digest && s.aliases.length < 3 && book.voiceLessons?.some(([q]) => q === s.prompt));
}

function replaceSource(book, record) {
  const key = voiceKey(record.prompt);
  const sources = (book.voiceSources ?? []).filter(s => voiceKey(s.prompt) !== key);
  return [...sources.map(s => s.kind !== 'parent' ? s :
    {...s, aliases:s.aliases.filter(a => voiceKey(a.prompt) !== key)}), record];
}

// Count only finalized replies, not drafts or incidental reads of the diary.
function consultationCounts(book, event, replied = false) {
  const stats = {opened:0, replied:0, taught:0, linked:0, ...book.consultationCounts};
  if (event === 'askParent') stats.opened++;
  if (replied) stats.replied++;
  if (event === 'learnParent') stats.taught++;
  if (event === 'approveAlias') stats.linked++;
  return stats;
}

// Re-read the original question and the first verified excerpt, never a
// client-supplied draft. A manual lesson can arrive while waiting for GPT.
function parentLesson(book, people) {
  const q = book.consultation;
  if (!q) return {};
  const advice = replyOptions(book, people.get(q.parentId), true)[0];
  if (!advice) return {advice:null};
  if (voicePlan(book, q.prompt).source !== 'unknown') return {advice, status:'known'};
  if (q.compare) {
    const original = compareSource(book, q.parentId, q.compare.digest);
    if (!original || original.prompt !== q.compare.prompt) return {advice, status:'obsolete'};
    return {advice, original, status:advice.verdict === 'SAME' ? 'alias' :
      advice.verdict === 'DIFFERENT' ? 'different' : 'unclear'};
  }
  const prior = book.voiceLessons ?? [];
  if (prior.length >= 12) return {advice, status:'full'};
  try {
    return {advice, status:'ready', pairs:lessons(prior, q.prompt, advice.excerpt)};
  } catch {
    return {advice, status:'unsupported'};
  }
}

// A consultation is open from birth and does not consume the letter home.
function replyOptions(book, parent, consultation = false) {
  const letter = consultation ? book.consultation : book.letter;
  if (!letter || letter.reply || !parent || (!consultation && (book.stage !== 'independent' || busy(parent))) ||
      parent.id !== letter.parentId || !book.parentIds.includes(parent.id) ||
      !Number.isSafeInteger(letter.checkpoint) || letter.checkpoint < 0) return [];
  // Do not join an earlier request to an unrelated answer. Messages before
  // sealing never qualify, even if the exact letter was previously typed.
  const answers = new Map();
  // The parent may be working on another task, or a later request may have
  // failed without adding a row. Only acknowledged, completed turns have a
  // matching pair of IDs. Keep the first such answer for this consultation.
  let latest = true, advice = [];
  for (let i = parent.messages.length - 1; i >= letter.checkpoint; --i) {
    const m = parent.messages[i];
    if (m.role === 'assistant') {
      if (m.replyTurnId && !answers.has(m.replyTurnId)) answers.set(m.replyTurnId, m);
    } else if (m.role === 'user') {
      const answer = answers.get(m.replyTurnId);
      const fromParent = !consultation || (letter.id && m.parentConsultId === letter.id &&
        /^gpt-/i.test(m.parentConsultModel ?? '') &&
        (!answer?.origin || (answer.origin === 'responses' && answer.provider === 'openai' &&
          answer.model === m.parentConsultModel)));
      if (fromParent && sameTurn(m, answer) && quotableAnswer(answer) && (consultation || !latest || (parent.status === 'completed' && !parent.error)) &&
          m.text === letter.text && visible(m) && !m.scheduleId && !m.partyQuestId && !m.steer &&
          (!m.sentAs || m.sentAs.conversationId === book.childId) && !m.teamsDraftId &&
          !m.attachments?.length && !m.contextIds?.length) {
        const options = excerpts(parent, [answer]).map(option => ({...option, userId:m.id}));
        if (!consultation) return options;
        if (options.length) {
          // Accept only an entire single-token verdict. A prefix, a hidden
          // second sentence, or a redacted excerpt cannot authorize a link.
          if (consultation && letter.compare) {
            const raw = answer.text?.trim();
            options[0].verdict = ['SAME','DIFFERENT'].includes(raw) ? raw : 'UNSURE';
          }
          advice = options;
        }
      }
      answers.clear();
      latest = false;
    }
  }
  return advice;
}

// Freeze the exact text the player can inspect and put in a draft. Keep
// other diary pages, internal IDs, permissions and parent transcripts out.
function letterText(book, parentId, stance, quote, note, locale) {
  const word = book.entries.find(entry => entry.id === parentId).focus;
  if (locale === 'en') {
    const thoughts = {keep:'I want to carry it forward.', question:'I see it differently now.', open:'I am still wondering.'};
    return [`A letter home about “${word}”`, `I once said, “${quote.excerpt}”`,
      '', thoughts[stance], note, '', `Could you tell me what you think about “${word}” and give me one example?`].join('\n');
  }
  const thoughts = {keep:'これからも大切にしたい。', question:'今は、少し違う考えがある。', open:'まだ、答えは出ていない。'};
  return [`巣立ちの手紙　「${word}」のこと`, 'あの頃の私の言葉', quote.excerpt,
    '', thoughts[stance], note, '', `「${word}」のこと、あなたの考えを具体例を一つ挙げて聞かせてください。`].join('\n');
}

// A child may keep one excerpt from each earned milestone and from its
// own completed conversations after independence, even after sending a letter.
function experienceOptions(book, child) {
  if (!child || busy(child) || child.familyOriginId !== book.id || child.id !== book.childId ||
      (book.experiences ?? []).length >= 12) return [];
  const used = new Set((book.experiences ?? []).map(item => item.userId));
  const milestones = [book.firstTurn, book.soloTurn].filter(Boolean);
  const messages = child.messages, options = [];
  const solo = messages.findIndex(m => m.id === book.soloTurn?.answerId);
  const independent = book.independentCheckpoint ?? (solo >= 0 ? solo + 1 : messages.length);
  let answer;
  for (let i = messages.length - 1; i >= 1 && options.length < 24; --i) {
    const request = messages[i];
    if (request.role === 'assistant' && quotableAnswer(request)) answer = request;
    if (request.role !== 'user') continue;
    const reply = answer;
    answer = null;
    if (!reply || !sameTurn(request, reply) || used.has(request.id) || !visible(request) ||
        request.sentAs || request.steer || request.scheduleId || request.teamsDraftId ||
        request.partyQuestId || request.parentConsultId || request.attachments?.length || request.contextIds?.length) continue;
    const milestone = milestones.some(turn => turn.userId === request.id && turn.answerId === reply.id);
    if (!milestone && !(book.stage === 'independent' && i >= independent)) continue;
    for (const passage of excerpts(child,[reply])) {
      options.push({...passage, userId:request.id});
      if (options.length === 24) break;
    }
  }
  return options;
}

// Keep preference changes separate from both birth traits and model weights.
export function currentTopics(book) {
  const scores = new Map();
  for (const [index, item] of (book.experiences ?? []).entries()) {
    const key = normalize(item.focus);
    const score = (scores.get(key)?.score ?? 0) + (item.choice === 'more' ? 1 : -1);
    scores.set(key, {topic:item.focus, score, index});
  }
  const own = [...scores.values()].filter(row => row.score > 0)
    .sort((a,b) => b.score - a.score || b.index - a.index)
    .map(({topic,score}) => ({topic,score,source:'experience'}));
  const inherited = (book.traits?.interests ?? []).filter(topic => !scores.get(normalize(topic))?.score)
    .map(topic => ({topic,score:0,source:'inherited'}));
  return [...own,...inherited];
}

export function familyView(chats) {
  const {people, books, available} = indexVillage(chats);
  const candidates = chats.filter(available).map(chat => ({id:chat.id, name:nameOf(chat), epoch:chat.familyEpoch ?? 0}));
  const families = Array.from(books.values(), book => {
    const author = people.get(book.parentIds[book.entries.length]);
    const options = book.stage === 'married' && !busy(author) ? excerpts(author) : [];
    const child = people.get(book.childId);
    const letters = book.stage === 'independent' ? {
      letterOptions:letterOptions(book, child), replyOptions:replyOptions(book, people.get(book.letter?.parentId))
    } : {};
    const lesson = parentLesson(book, people);
    const advice = book.consultation ? {parentAdvice:lesson.advice, parentLessonStatus:lesson.status} : {};
    const growth = child ? {childName:nameOf(child), currentTopics:currentTopics(book),
      experienceOptions:experienceOptions(book,child)} : {};
    return {...book, ...letters, ...advice, options, canGrow:Boolean(exchange(book, child)), ...growth};
  });
  return {families, candidates};
}

const hairPalette = ['#543324','#a65b32','#35365c','#bd8b43','#425347','#754363'];
const eyePalette = ['#477a60','#526fa0','#975734','#67457a','#2d6065','#895726'];

function inherit(book, [a, b], childId) {
  // Hair and eyes are diary illustrations. Keep inherited colours when an
  // independent child starts their own book, even after reopening the app.
  return {
    interests:book.entries.map(entry => entry.focus),
    skills:book.entries.map(entry => entry.skill),
    hair:a.familyTraits?.hair ?? hairPalette[residentSeed(a.id) % hairPalette.length],
    eyes:b.familyTraits?.eyes ?? eyePalette[residentSeed(b.id) % eyePalette.length],
    outlook:['inventor', 'explorer', 'helper'][residentSeed(childId) % 3],
  };
}

function newborn(book, parents, childId) {
  const traits = inherit(book, parents, childId);
  const [a, b] = traits.interests;
  const en = book.locale === 'en';
  const topic = a + ' × ' + b;
  const question = en ? {
    inventor:`What could we make by combining “${a}” and “${b}”?`,
    explorer:`Where could we find “${a}” and “${b}” together?`,
    helper:`Who could we help by bringing “${a}” and “${b}” together?`,
  }[traits.outlook] : {
    inventor:`ねえ、「${a}」と「${b}」を組み合わせたら、何ができるかな？`,
    explorer:`「${a}」と「${b}」が一緒にある場所、どこかにあるかな？`,
    helper:`「${a}」と「${b}」をつなげたら、誰の役に立てるかな？`,
  }[traits.outlook];
  return {title:(en ? 'Diary · ' : '交換日記 · ') + topic, question, traits, topic, locale:book.locale,
    key:digest(['family-diary', book.id]),
    sources:book.entries.map(({id, messageId}, i) => ({id, messageId, name:book.names[i]}))};
}

export function transitionFamily(chats, input, {now, familyId, childId}) {
  const {people, books, available, compatible} = indexVillage(chats);
  const {action, actorId} = input;
  const require = (ok, ja = '今はこの操作を選べません。日記を更新してください。', en = 'Refresh the diary to see the available actions.') => {
    if (!ok) throw Error(input.locale === 'en' ? en : ja);
  };
  function field(value, limit) {
    const text = typeof value === 'string' ? value.trim() : '';
    require(text && [...text].length <= limit && !/[\p{Cc}\p{Cf}]/u.test(text) && redactHistoryText(text) === text,
      '入力の長さと内容を確認してください。', 'Check the length and content of your entry.');
    return text;
  }
  if (action === 'propose') {
    require(Array.isArray(input.parentIds) && input.parentIds.length === 2);
    const parents = input.parentIds.map(id => people.get(id));
    require(parents.every(available) && compatible(...parents),
      '独立した別の家系の二人を選んでください。', 'Choose two available adults from different families.');
    require((input.epoch ?? 0) === (parents[0].familyEpoch ?? 0) && familyId && !books.has(familyId));
    return {family:{id:familyId, revision:1, stage:'proposed', createdAt:now, locale:input.locale === 'en' ? 'en' : 'ja',
      parentIds:[...input.parentIds], names:parents.map(nameOf), promise:field(input.promise, 120), entries:[]}};
  }
  const current = books.get(input.id);
  require(current && current.revision === input.revision, '日記が変わりました。更新してください。', 'The diary changed. Please refresh it.');
  const parents = current.parentIds.map(id => people.get(id));
  const {stage, entries} = current;
  const family = {...current, revision:current.revision + 1};
  const child = people.get(current.childId);
  if (action === 'decline' || action === 'accept') {
    require(stage === 'proposed' && actorId === current.parentIds[1]);
    if (action === 'decline') return {family:null};
    require(parents.every(p => !busy(p)) && compatible(...parents));
    Object.assign(family, {stage:'married', marriedAt:now});
  } else if (action === 'write') {
    const parent = parents[entries.length];
    require(stage === 'married' && !busy(parent) && actorId === parent.id);
    const option = excerpts(parent).find(o => o.messageId === input.messageId && o.digest === input.digest);
    require(option, '一節を選び直してください。', 'Choose the passage again.');
    const focus = field(input.focus, 32);
    require(option.excerpt.includes(focus) && /[\p{L}\p{N}]/u.test(focus) && skillNames.has(input.skill),
      '一節にある言葉と得意分野を選んでください。', 'Use a word from the passage and choose a strength.');
    require(entries.every(e => normalize(e.focus) !== normalize(focus) && normalize(e.excerpt) !== normalize(option.excerpt)),
      'もう一人と異なる一節と言葉を選んでください。', 'Pick a different passage and word from the first parent.');
    family.entries = [...entries, {...option, id:parent.id, focus, skill:input.skill}];
  } else if (action === 'reset') {
    require(stage === 'married' && entries.length > 0);
    family.entries = [];
  } else if (action === 'birth') {
    require(stage === 'married' && entries.length === 2 && !current.childId && childId && !people.has(childId));
    require(parents.every(p => !busy(p)) && compatible(...parents));
    for (const [i, entry] of entries.entries()) {
      const parent = parents[i];
      const message = parent.messages.find(m => m.id === entry.messageId);
      require(parent.id === entry.id && message && excerpts(parent, [message]).some(o => o.digest === entry.digest && o.excerpt === entry.excerpt),
        '出典が変わりました。日記を書き直してください。', 'A source changed. Reset the entries and choose again.');
    }
    const born = newborn(current, parents, childId);
    Object.assign(family, {stage:'infant', childId, bornAt:now, traits:born.traits, question:born.question});
    return {family, child:born};
  } else {
    require(!busy(child) && child.familyOriginId === current.id);
    if (action === 'askParent') {
      const parent = people.get(input.parentId);
      require(actorId === child.id && child.id === current.childId &&
        current.parentIds.includes(input.parentId) && !busy(parent) && !parent.project);
      const prompt = voiceQuestion(field(input.prompt,48));
      require(suggestParent(current,prompt), '相談を閉じるか、問いを選び直してください。', 'Close the open question or choose another prompt.');
      const english = (input.locale ?? current.locale) === 'en';
      const header = english ? 'HimePiyo asks (#' + family.revision + ')' : '姫ピヨからの相談（' + family.revision + '）';
      const q = {id:current.id + '/' + family.revision, parentId:parent.id, checkpoint:parent.messages.length, prompt};
      if (input.compareDigest !== undefined) {
        const original = compareSource(current,parent.id,input.compareDigest);
        require(original);
        q.compare = {digest:original.digest, prompt:original.prompt};
        q.text = [header, 'A: ' + original.prompt, 'B: ' + prompt, english
          ? 'Do these questions mean the same thing? Reply only SAME, DIFFERENT or UNSURE.'
          : 'この二つは同じ意味の質問？ 同じなら SAME、違えば DIFFERENT、迷ったら UNSURE の一語で答えて。'].join('\n');
      } else {
        q.text = [header, prompt, english
          ? 'Please answer in one line of Japanese hiragana, up to 24 characters including punctuation.'
          : 'ひらがなで、句読点を入れて24文字以内のひとことを教えて。'].join('\n');
      }
      family.consultation = q;
      family.consultationCounts = consultationCounts(current,action);
    } else if (action === 'learnParent' || action === 'approveAlias' || action === 'closeParent') {
      const q = current.consultation;
      require(actorId === child.id && q);
      const {advice, pairs, original, status} = parentLesson(current, people);
      if (action !== 'closeParent') {
        require(advice && advice.messageId === input.messageId && advice.digest === input.digest,
          'この返事は教えられません。日記を更新してください。', 'Refresh the diary to check the reply and lessons.');
        const evidence = {prompt:q.prompt, consultationId:q.id, messageId:advice.messageId, digest:advice.digest};
        if (action === 'learnParent') {
          require(pairs && status === 'ready');
          family.voiceLessons = pairs;
          family.voiceSources = replaceSource(current,{...evidence, kind:'parent', parentId:q.parentId, aliases:[]});
        } else {
          require(status === 'alias' && original);
          family.voiceSources = current.voiceSources.map(s => s === original ?
            {...s, aliases:[...s.aliases,evidence]} : s);
        }
      }
      family.consultationCounts = consultationCounts(current, action, Boolean(advice));
      delete family.consultation;
    } else if (action === 'teachVoice') {
      const prompt = field(input.prompt,48);
      family.voiceLessons = lessons(current.voiceLessons ?? [],prompt,field(input.answer,24));
      family.voiceSources = replaceSource(current,{kind:'manual',prompt});
    } else if (action === 'resetVoice') {
      delete family.voiceLessons;
      delete family.voiceSources;
    } else if (action === 'rememberExperience') {
      require(actorId === child.id && ['more','rest'].includes(input.choice));
      const option = experienceOptions(current,child).find(o => o.digest === input.digest &&
        o.messageId === input.messageId && o.userId === input.userId);
      const focus = field(input.focus,24);
      require(option && option.excerpt.includes(focus) && /[\p{L}\p{N}]/u.test(focus),
        '本人の一節にある言葉を選び直してください。', 'Select a word in the child’s own passage.');
      family.experiences = [...(current.experiences ?? []),{...option,focus,choice:input.choice,stage,at:now}];
    } else if (action === 'resetExperience') {
      require(actorId === child.id && current.experiences?.length);
      delete family.experiences;
    } else if (action === 'grow' || action === 'complete') {
      const turn = exchange(current, child);
      require(turn && (action === 'grow' ? stage === 'infant' : stage === 'youth'),
        '子の会話で新しい返事を受け取ってください。', 'Wait for a new reply in the child’s chat.');
      if (action === 'grow') Object.assign(family, {stage:'child', firstTurn:turn, grewAt:now});
      else Object.assign(family, {stage:'adult', soloTurn:turn, result:field(input.result, 200), adultAt:now});
    } else if (action === 'learn') {
      require(stage === 'child' && current.parentIds.includes(input.mentorId));
      Object.assign(family, {stage:'youth', mentorId:input.mentorId, lesson:field(input.lesson, 200),
        checkpoint:child.messages.length, learnedAt:now});
    } else if (action === 'leave') {
      require(stage === 'adult');
      Object.assign(family, {stage:'independent', independentAt:now, independentCheckpoint:child.messages.length});
    } else if (action === 'letter') {
      const parent = people.get(input.parentId);
      require(actorId === child.id && current.parentIds.includes(input.parentId) && !busy(parent));
      require(['keep','question','open'].includes(input.stance));
      const quote = letterOptions(current, child).find(o => o.messageId === input.messageId && o.digest === input.digest);
      require(quote, '子の一節を選び直してください。', 'Choose the child’s passage again.');
      const note = field(input.note, 160);
      family.letter = {parentId:parent.id, stance:input.stance, quote, note, sealedAt:now,
        checkpoint:parent.messages.length, text:letterText(current, parent.id, input.stance, quote, note, input.locale ?? current.locale)};
    } else if (action === 'answerLetter') {
      require(current.letter && actorId === current.letter.parentId);
      const reply = replyOptions(current, people.get(actorId)).find(o => o.messageId === input.messageId && o.digest === input.digest);
      require(reply, 'この手紙への返事を選び直してください。', 'Choose a reply to this letter again.');
      family.letter = {...current.letter, reply:{...reply, savedAt:now}};
    } else require(false);
  }
  return {family};
}
