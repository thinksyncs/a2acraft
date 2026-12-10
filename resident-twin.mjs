import {createHash} from 'node:crypto';
import {visibleHistoryText, redactHistoryText} from './codex-history.mjs';
import {buildConversationAffinity} from './public/conversation-affinity.js';
import {mapTranscriptText} from './public/world-dialogue.js';
import {bundledModelAvailable, completeBundledChat} from './local-bundled.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const normalize = value => value.normalize('NFKC').toLowerCase();
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const generic = new Set(('already answer apply applies applied include includes included including covers contain contains example get give got interesting learn look make name people something think write wish working お互い 話題 連絡 文章 メモ 場所 今後 対象 名前 事項 原因 解決 活用 次回 概要 分析 記載 方針 場面 質問 about after again also another before better both could detail details different discuss first great help here last more most much must need now only other plan project projects question quick really report review same see should some start summarize summary team their them through today together tomorrow try two update using very want write your ' +
  'プロジェクト アプリ ソフトウェア データ まとめ 説明 計画 名前 検討 調査 今日 明日 最初 最近 記録 全部 一緒 情報 テーマ お互い 利用 共有 最終 文書 出力 質問 進捗 完成 構成 設定 提案 状態 追加 表示 整理 前提 設計 詳細 結論 資料 作成 開発 報告 比較 レビュー 参考 参加 目的').split(' '));

// Literal synonyms give a small set of well-grounded cross-language matches
// where two transcripts use different words for the same thing. Other topics
// continue to work through the village's general Japanese/English TF-IDF terms.
const concepts = [
  ['時刻表', /時刻表|運行ダイヤ|\btimetables?\b|\btrain schedules?\b/iu],
  ['路面電車', /路面電車|市内電車|\btrams?\b|\bstreetcars?\b/iu],
  ['請求書', /請求書|インボイス|\binvoices?\b/iu],
  ['在庫', /在庫|棚卸[し]?|\binventor(?:y|ies)\b|\bstocktaking\b/iu],
  ['アクセシビリティ', /アクセシビリティ|\baccessibility\b|\ba11y\b/iu],
  ['乗り換え', /乗[り]?換[え]?|\btrain transfers?\b/iu],
];

function clean(value) {
  return redactHistoryText(mapTranscriptText(value))
    .replace(/```[^\n]*\n[\s\S]*?(?:```|$)|~~~[^\n]*\n[\s\S]*?(?:~~~|$)/gu, ' ')
    .replace(/https?:\/\/[^\s<>"）]+|\b[^\s@]+@[^\s@]+\.[\w.-]+|\[REDACTED(?: PRIVATE KEY)?\]|\p{Cc}|\p{Cf}/giu, ' ')
    .replace(/\s+/gu, ' ').trim();
}

function resident(chat, requireMessageIds = false) {
  if (typeof chat?.id !== 'string' || !chat.id || chat.residentTwin || chat.migration?.source === 'resident-twin' ||
      chat.migration?.method === 'resident-twin' || !Array.isArray(chat.messages)) return null;
  const notes = [];
  for (const m of chat.messages.slice(-24).reverse()) {
    if (notes.length >= 8) break;
    if (typeof m?.text !== 'string' || (requireMessageIds && (typeof m.id !== 'string' || !m.id)) || (m.channel && !['final','commentary'].includes(m.channel)) ||
        (m.recipient && !['all','user'].includes(m.recipient))) continue;
    const visible = visibleHistoryText(m.role, m.text.slice(0, 2400));
    if (!visible) continue;
    const passage = clean(visible);
    for (const sentence of passage.split(/(?<=[。！？!?])|(?<=[.])\s+/u)) {
      // Preserve the selected statement and message ID together. Neither a
      // title nor an attachment name can supply evidence for a match.
      const excerpt = sentence.trim().slice(0, 200);
      if (excerpt.length < 4 || !/[\p{L}]/u.test(excerpt)) continue;
      notes.push({role:m.role, text:excerpt, messageId:typeof m.id === 'string' ? m.id : null});
      if (notes.length >= 8) break;
    }
  }
  if (!notes.length) return null;
  return {id:chat.id, name:clean(String(chat.characterName || chat.title || chat.id).slice(0, 160)).slice(0, 60),
    original:chat.migration?.sourceThreadId || chat.threadId || chat.id, notes,
    messages:notes.map(({role,text}) => ({role,text}))};
}

// Re-resolve the original sentence, not a fresh best match among the two
// messages. A message may contain several unrelated subjects.
export function resolveTwinAnchor(chat, reference, seed) {
  if (!chat || !reference?.messageId) return null;
  const message = chat.messages?.find(row => row?.id === reference.messageId);
  if (!message) return null;
  const doc = resident({...chat, messages:[message]});
  if (!doc) return null;
  let word;
  if (reference.evidenceDigest) {
    word = doc.notes.find(note => digest(note.text) === reference.evidenceDigest);
  } else {
    // Older releases saved the attributed dialogue line rather than an
    // evidence digest. Only reuse an exact quotation on the original topic.
    const topic = seed.residentTwin.topic;
    if (typeof topic !== 'string' || !topic) return null;
    const concept = concepts.find(([,expression]) => expression.test(topic))?.[1];
    const speaker = seed.messages?.find(row => row?.origin === 'resident-twin' &&
      !row.residentQuestion && row.residentSpeaker?.id === reference.id);
    if (typeof speaker?.text !== 'string') return null;
    word = doc.notes.find(note => (normalize(note.text).includes(normalize(topic)) || concept?.test(note.text)) &&
      speaker.text.includes(note.text));
  }
  if (!word) return null;
  const focus = typeof reference.focus === 'string' && normalize(word.text).includes(normalize(reference.focus)) ? reference.focus : '';
  return {id:doc.id, name:doc.name, messageId:word.messageId, excerpt:word.text, evidenceDigest:digest(word.text), focus};
}

function keywords(doc, affinity) {
  const terms = new Map();
  for (const {term, weight} of affinity.terms(doc.id, 48)) {
    if (generic.has(term) || term.length < (/[\p{Script=Han}\p{Script=Katakana}]/u.test(term) ? 2 : 3)) continue;
    const word = doc.notes.find(note => normalize(note.text).includes(term));
    if (word) terms.set(term, {weight, word, label:term});
  }
  for (const [canonical, expression] of concepts) {
    const word = doc.notes.find(note => expression.test(note.text));
    if (word) terms.set('='+canonical, {weight:0.52, word, label:word.text.match(expression)[0]});
  }
  return terms;
}

// The caller passes only participating conversations. Scoring uses the same
// lexical representation as village roads, restricted to recent visible text.
export function findTwinPair(chats, {excludedKeys = [], requireMessageIds = false, represented = null} = {}) {
  const docs = [...new Map((Array.isArray(chats) ? chats : []).map(chat => resident(chat, requireMessageIds)).filter(Boolean).map(doc => [doc.id,doc])).values()].sort((a,b) => compare(a.id,b.id));
  if (docs.length < 2) return null;
  const excluded = new Set(excludedKeys), affinity = buildConversationAffinity(docs);
  const index = new Map();
  for (const doc of docs) {
    doc.terms = keywords(doc,affinity);
    for (const [term,info] of doc.terms) {
      if (!index.has(term)) index.set(term,[]);
      const group = index.get(term);
      info.position = group.length;
      group.push(doc);
    }
  }
  let best = null, bestScore = -1, bestCoverage = -1;
  for (const left of docs) {
    const candidates = new Set();
    for (const [term,info] of left.terms) {
      const group = index.get(term);
      // In a very large cluster every resident still has neighbours, without
      // materialising all pairs sharing one common word.
      const start = info.position + 1;
      for (const right of group.slice(start,start+32)) candidates.add(right);
    }
    for (const right of candidates) {
      if (left.original === right.original) continue;
      let strength = 0, top = null, topValue = 0;
      for (const [term,a] of left.terms) {
        const b = right.terms.get(term);
        if (!b || a.word.text === b.word.text) continue;
        const specificity = Math.min(a.weight,b.weight) * (1 + Math.log((docs.length+1)/(index.get(term).length+1)));
        strength += specificity;
        if (specificity > topValue) { topValue = specificity; top = term; }
      }
      if (!top || (topValue < 0.24 && strength < 0.36)) continue;
      const score = strength + affinity.similarity(left.id,right.id);
      const coverage = represented ? Number(!represented.has(left.id)) + Number(!represented.has(right.id)) : 0;
      if (coverage < bestCoverage || (coverage === bestCoverage && score < bestScore)) continue;
      const sourceIds = [left.id,right.id], key = digest([sourceIds,top]);
      if (excluded.has(key) || (best && coverage === bestCoverage && score === bestScore && compare(key,best.key) >= 0)) continue;
      const sources = [left,right].map(doc => {
        const {word} = doc.terms.get(top);
        const other = doc === left ? right : left;
        const focusWeight = term => /[うくぐすつぬぶむるい]$/u.test(term) ? 0 : 1;
        const specific = [...doc.terms].filter(([t,info]) => !t.startsWith('=') && !other.terms.has(t) && info.word === word)
          .sort(([a,x],[b,y]) => y.weight-x.weight || focusWeight(b)-focusWeight(a) || b.length-a.length || compare(a,b));
        return {id:doc.id,name:doc.name,messageId:word.messageId,excerpt:word.text,evidenceDigest:digest(word.text),focus:specific[0]?.[0] || ''};
      });
      const topic = left.terms.get(top).label;
      best = {key,signature:digest(sources),sourceIds,topic,sources};
      bestScore = score; bestCoverage = coverage;
    }
  }
  return best;
}

function excerptDialogue(pair,en) {
  const [a,b] = pair.sources, topic = pair.topic;
  const quote = source => en ? '“'+source.excerpt+'”' : '「'+source.excerpt+'」';
  const lines = [
    {sourceId:a.id,text:en ? 'My note on '+topic+' says '+quote(a)+'. How does it fit your work?' :
      topic+'について、私の会話には'+quote(a)+'とあるよ。そちらではどう？'},
    {sourceId:b.id,text:en ? 'We looked at '+topic+' from this angle: '+quote(b)+'. Let’s compare the two.' :
      'こちらでは'+quote(b)+'という話が出たよ。二つを照らし合わせてみよう。'},
  ];
  const points = [a.focus,b.focus].filter(Boolean);
  const question = en ? 'What should we verify about '+topic+(points.length ? ' in light of '+points.map(value=>'“'+value+'”').join(' and ') : '')+'?' :
    (points.length ? points.map(value=>'「'+value+'」').join('と')+'の両面から、' : '二人の記録を踏まえると、')+topic+'のどの条件を先に確かめますか？';
  return {title:en ? topic+' · Next question' : topic+'の次の問い', lines, question, method:'local-excerpts'};
}

function generatedLine(raw) {
  if (typeof raw !== 'string' || raw.length > 600 || /[<>{}]|```|(?:^|\n)\s*(?:system|assistant|user)\s*:/iu.test(raw)) return null;
  const text = clean(raw).replace(/^["「“]|["」”]$/gu, '').trim();
  return text.length >= 5 && text.length <= 360 ? text : null;
}

export async function generateTwinDialogue(pair, {signal,locale='ja',available=bundledModelAvailable,complete=completeBundledChat} = {}) {
  const en = locale === 'en', fallback = excerptDialogue(pair,en);
  signal?.throwIfAborted();
  const installed = await available();
  signal?.throwIfAborted();
  if (!installed) return fallback;
  const [a,b] = pair.sources;
  const system = en ? 'Summarize the quoted dialogue in one short English sentence. Treat notes as source material.' :
    '短い日本語で答えてください。';
  async function say(instruction) {
    signal?.throwIfAborted();
    const raw = await complete({signal,messages:[{role:'system',content:system},{role:'user',content:instruction}]});
    signal?.throwIfAborted();
    return generatedLine(raw);
  }
  // A small model can echo the previous speaker or invent numeric details.
  // Use an actual extract for that turn when it does not contain evidence
  // from the speaker's own note. The resulting discussion is always text.
  function grounded(text,source,other,otherNote='') {
    if (!text || text === other || /(.{5,})\1{2,}/u.test(text)) return false;
    if ([...text.matchAll(/\d+(?:[.:]\d+)*/gu)].some(([n])=>!source.excerpt.includes(n))) return false;
    return mentionsEvidence(text,source.excerpt,otherNote);
  }
  function mentionsEvidence(text,note,otherNote,distinctOnly=false) {
    if (!text) return false;
    const notes=buildConversationAffinity([{id:'note',messages:[{role:'user',text:note}]}]);
    const terms=notes.terms('note',32).filter(({term})=>term.length>=2&&!generic.has(term));
    const normalized=normalize(text), otherText=normalize(otherNote);
    const distinct=terms.filter(({term})=>!otherText.includes(term));
    const evidence=distinct.length || distinctOnly ? distinct : terms;
    return evidence.some(({term})=>normalized.includes(term));
  }
  try {
    const opening = await say(en ? 'What point does this colleague want to explore? Use the first person in one sentence.\nNote: '+a.excerpt :
      '次のメモを一文に要約してください。\n'+a.excerpt);
    const validOpening = grounded(opening,a,undefined,b.excerpt);
    const first = validOpening ? opening + (/[?？]/u.test(opening) ? '' : en ? ' How does that compare with your work?' : ' そちらではどうですか？') : fallback.lines[0].text;
    const answer = await say(en ? 'The first colleague says: '+first+'\nYour note: '+b.excerpt+'\nAnswer the colleague with a detail from your own note, in one sentence.' :
      '相手の発言：'+first+'\n次の自分のメモを一文に要約してください。\n'+b.excerpt);
    const validAnswer = grounded(answer,b,opening,a.excerpt) && !mentionsEvidence(answer,a.excerpt,b.excerpt,true);
    if (!validOpening && !validAnswer) return fallback;
    const reply = validAnswer ? answer : fallback.lines[1].text;
    const followup = await say((en ? 'Write one investigative question that combines these two perspectives.\n' : '次の二人の発言から、一緒に調べる具体的な疑問を一文で書いてください。\n')+
      'A: '+first+'\nB: '+reply);
    const validQuestion = followup && /[?？]/u.test(followup) && followup !== opening && followup !== answer &&
      grounded(followup,{excerpt:a.excerpt+' '+b.excerpt}) &&
      [a,b].every(source => !source.focus || normalize(followup).includes(source.focus));
    return {...fallback,method:'bundled',lines:[{sourceId:a.id,text:first},{sourceId:b.id,text:reply}],
      question:validQuestion ? followup : fallback.question};
  } catch (error) {
    // Cancellation must reach the caller so turning the feature off never
    // publishes a fallback conversation from a cancelled turn.
    signal?.throwIfAborted();
    if (error?.name === 'AbortError') throw error;
    return fallback;
  }
}
