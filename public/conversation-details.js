import {worldText} from './i18n-world.js';
import {renderMessageMarkdown} from './message-markdown.js';
import {conversationMessageText, mapTranscriptText} from './world-dialogue.js';

// Show the current exchange verbatim. A previous answer must not be presented
// as the answer to a newer request, and tool records are not conversation text.
function readExchange(chat) {
  const messages = Array.isArray(chat?.messages) ? chat.messages : [];
  const result = [];
  let requestIndex = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== 'user' && (message?.role !== 'assistant' || result.length)) continue;
    const text = conversationMessageText(message);
    if (!text) continue;
    if (message.role === 'user') {
      requestIndex = i;
      result.unshift({label:worldText('最新の依頼'), text});
      break;
    }
    result.push({label:worldText('最新の返答'), text});
  }
  return {requestIndex, entries:result};
}

export function latestConversationExchange(chat) {
  return readExchange(chat).entries;
}

function passage(text, limit) {
  if (text.length <= limit) return text;
  const chars = Array.from(text.slice(0, limit * 2 + 2));
  if (chars.length <= limit) return text;
  const head = chars.slice(0, limit).join('');
  const end = Math.max(...['。','！','？','\n'].map(mark => head.lastIndexOf(mark)));
  return (end >= limit / 2 ? head.slice(0, end + 1) : head).trimEnd() + '…';
}

// Imported titles can be the first line, a marked excerpt, or the 80-code-unit
// preview stored by codex-history.mjs. Compare without changing the saved text.
export function repeatsConversationHeading(title, message) {
  const normalize = value => value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  if (typeof title !== 'string' || typeof message !== 'string' || !message) return false;
  const heading = normalize(title);
  if (!heading) return false;
  const firstLine = message.trimStart().split('\n', 1)[0].replace(/^#{1,6}\s+/, '');
  const content = normalize(message);
  if (heading === normalize(firstLine) || heading === content) return true;
  if (title.length === 80 && content.startsWith(heading)) return true;
  const prefix = heading.replace(/\s*\.{3,}$/, '');
  return prefix.length > 0 && prefix !== heading && content.startsWith(prefix);
}

function encounterRow(label, fullText, limit) {
  const text = passage(fullText, limit);
  return text === fullText ? {label, text} : {label, text, fullText};
}

const continuation = /^(?:続けて(?:ください|ほしい)?|(?:再度|もう一度)?継続して(?:ください)?|もう一度|お願いします|はい|お願い|どうぞ|continue|go ahead|yes|please continue)[。！.!\s]*$/iu;

export function encounterContextRows(chat, report = null, speaker = '') {
  const {requestIndex, entries:exchange} = readExchange(chat);
  const request = requestIndex >= 0 ? exchange[0].text : '';
  const rows = [];
  const topic = mapTranscriptText(chat?.title).trim();
  if (topic && !repeatsConversationHeading(topic,speaker) && !exchange.some(entry => repeatsConversationHeading(topic,entry.text)) &&
      !/^(?:会話(?:\s*\d+)?|チャット\s*\d+|Codexから移行(?:\s.*)?|Chat\s*\d+|Imported from Codex(?:\s.*)?)$/iu.test(topic))
    rows.push(encounterRow(worldText('話題'), topic, 80));
  if (report?.key && !report.key.startsWith('message:') && !report.key.startsWith('introduction:'))
    rows.push(encounterRow(report.label || worldText('進捗'), mapTranscriptText(report.text), 160));
  if (continuation.test(request.trim())) {
    for (let i = requestIndex - 1; i >= 0; i--) {
      if (chat.messages[i]?.role !== 'user') continue;
      const earlier = conversationMessageText(chat.messages[i]).trim();
      if (!earlier || continuation.test(earlier)) continue;
      if (!rows.some(row => (row.fullText || row.text) === earlier))
        rows.push(encounterRow(worldText('これまでの依頼'), earlier, 120));
      break;
    }
  }
  for (const entry of exchange) rows.push(encounterRow(entry.label, entry.text, 180));
  if (request && exchange.at(-1)?.label !== worldText('最新の返答')) rows.push({label:worldText('返答'), text:worldText('この依頼への返答はまだありません。')});
  if (report?.key?.startsWith('message:') && !exchange.some(entry => entry.text.trim() === report.text.trim())) {
    const text = mapTranscriptText(report.text);
    if (text) rows.push(encounterRow(worldText('以前の') + report.label, text, 100));
  }
  if (!exchange.length && rows.every(row => row.label === worldText('話題')))
    rows.push({label:worldText('会話'), text:worldText('表示できる依頼や返答はまだありません。')});
  return rows;
}

let passageId = 0;
export function renderEncounterContext(element, chat, report, speaker) {
  element.classList.add('resident-encounter-context');
  element.replaceChildren(...encounterContextRows(chat, report, speaker).map(row => {
    const section = document.createElement('section');
    const label = document.createElement('strong');
    label.textContent = row.label;
    const text = document.createElement('div');
    renderMessageMarkdown(text, row.text);
    const header = document.createElement('div');
    header.className = 'encounter-passage-header';
    header.append(label);
    if (row.fullText) {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'encounter-passage-toggle';
      text.id = 'encounter-passage-' + ++passageId;
      toggle.setAttribute('aria-controls', text.id);
      const show = expanded => {
        const action = worldText(expanded ? '折りたたむ' : '全文を読む');
        toggle.textContent = action;
        toggle.setAttribute('aria-label', row.label + ' · ' + action);
        toggle.setAttribute('aria-expanded', String(expanded));
        renderMessageMarkdown(text, expanded ? row.fullText : row.text);
      };
      show(false);
      toggle.onclick = () => show(toggle.getAttribute('aria-expanded') !== 'true');
      header.append(toggle);
    }
    section.append(header, text);
    return section;
  }));
}

const rendered = new WeakMap();
export function renderConversationDetails(element, chat) {
  const entries = latestConversationExchange(chat);
  const signature = JSON.stringify(entries);
  if (rendered.get(element) === signature) return;
  rendered.set(element, signature);
  element.classList.add('map-conversation-details');
  const sections = entries.map(entry => {
    const section = document.createElement('section');
    const heading = document.createElement('h3'); heading.textContent = entry.label;
    const body = document.createElement('div');
    renderMessageMarkdown(body, entry.text);
    section.append(heading, body);
    return section;
  });
  if (!entries.length || entries.at(-1).label === worldText('最新の依頼')) {
    const empty = document.createElement('p');
    empty.textContent = entries.length ? worldText('この依頼への返答はまだありません。') : worldText('会話はまだありません。');
    sections.push(empty);
  }
  element.replaceChildren(...sections);
}
