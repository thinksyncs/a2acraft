// Keep the message crossing the top of the transcript as the reading anchor.
// A pixel-only offset would point to a different message after a resize.
export function captureReadingPosition(list) {
  if (!list?.isConnected || !list.clientHeight) return null;
  if (list.scrollHeight - list.clientHeight - list.scrollTop < 8) return {bottom:true};
  const top = list.getBoundingClientRect().top;
  for (const node of list.querySelectorAll('[data-message]')) {
    const bounds = node.getBoundingClientRect();
    if (bounds.bottom > top) return {messageId:node.dataset.message, offset:top - bounds.top};
  }
  return {scrollTop:list.scrollTop};
}

export function restoreReadingPosition(list, position) {
  if (!list?.clientHeight || !position) return;
  if (position.bottom) { list.scrollTop = list.scrollHeight; return; }
  const node = position.messageId && list.querySelector('[data-message="' + CSS.escape(position.messageId) + '"]');
  if (node) list.scrollTop += node.getBoundingClientRect().top - list.getBoundingClientRect().top + position.offset;
  else if (Number.isFinite(position.scrollTop)) list.scrollTop = position.scrollTop;
}

export function conversationCaptions(chats, nameFor) {
  const labels = new Map(), counts = new Map();
  for (const chat of chats) {
    const name = nameFor(chat) || '', label = [name, chat.title].filter(Boolean).filter((part,i,all)=>all.indexOf(part)===i).join(' · ');
    labels.set(chat.id, label); counts.set(label, (counts.get(label) || 0) + 1);
  }
  for (const chat of chats) {
    const label = labels.get(chat.id);
    if (counts.get(label) > 1) {
      const detail = chat.project?.name || chat.messages?.findLast(message=>message.text?.trim())?.text?.trim().slice(0, 60);
      if (detail) labels.set(chat.id, label + ' · ' + detail);
    }
  }
  // Truly identical empty histories have no quote or project to distinguish them.
  // Include the stable record ID only for those remaining collisions.
  const qualified=new Map();
  for(const label of labels.values())qualified.set(label,(qualified.get(label)||0)+1);
  for(const [id,label] of labels)if(qualified.get(label)>1)labels.set(id,label+' · '+id);
  return labels;
}
