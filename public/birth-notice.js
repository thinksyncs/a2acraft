import {worldText} from './i18n-world.js';

// The inbox already orders reports newest first. Skip targets that are no
// longer on this device, and wait for the conversation snapshot on reconnect.
function pendingBirth(inbox, chats) {
  const unread = inbox?.items?.filter(item => item.type === 'chat.born' && item.readAt === null);
  if (!unread?.length) return null;
  const residents = new Map(chats.filter(chat => chat.residentTwin).map(chat => [chat.id, chat]));
  for (const item of unread) {
    const chat = residents.get(item.source.conversationId);
    if (chat) return {item, chat};
  }
  return null;
}

export function initBirthNotice(button, {getInbox, getChats, onVisit}) {
  const field = kind => {
    const span = document.createElement('span');
    span.className = 'birth-notice-' + kind;
    button.append(span);
    return span;
  };
  const label = field('label'), title = field('title'), action = field('action');
  const resident = document.createElement('bdi'), topic = document.createElement('bdi');
  const separator = document.createElement('span');
  // Each value can use a different script from its neighbour and the interface.
  resident.dir = topic.dir = 'auto';
  title.append(resident, separator, topic);
  let current = null;
  button.addEventListener('click', () => { if (current) onVisit(current.item); });
  return {render() {
    current = pendingBirth(getInbox(), getChats());
    if (current) {
      const {chat, item} = current;
      const name = chat.characterName || '', subject = chat.title || item.title || '';
      // Preserve the button, focus and live-region text on unrelated SSE updates.
      const values = [
        [label, worldText('新しい会話が生まれました')],
        [resident, name], [separator, name && subject ? ' · ' : ''], [topic, subject],
        [action, worldText('地図で見る')]
      ];
      for (const [span, text] of values) if (span.textContent !== text) span.textContent = text;
      button.dataset.conversationId = chat.id;
    } else {
      delete button.dataset.conversationId;
    }
    button.hidden = !current;
  }};
}
