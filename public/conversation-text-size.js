import {setWorldLabel} from './i18n-world.js';

const sizes = new Map([['small', '小'], ['standard', '標準'], ['large', '大']]);

export function createConversationTextSizeControl({storage, demo = false} = {}) {
  const key = demo ? 'chat-ui-demo-conversation-text-size' : 'chat-ui-conversation-text-size';
  const root = document.documentElement;
  let current = root?.dataset.conversationTextSize;
  if (!sizes.has(current)) {
    try { current = JSON.parse((storage || localStorage).getItem(key))?.size; } catch {}
    if (!sizes.has(current)) current = 'standard';
  }
  if (root) root.dataset.conversationTextSize = current;

  const control = document.createElement('label');
  control.className = 'conversation-text-size';
  const label = document.createElement('span');
  setWorldLabel(label, '本文サイズ');
  const select = document.createElement('select');
  for (const [value, name] of sizes) {
    const option = document.createElement('option');
    option.value = value;
    setWorldLabel(option, name);
    select.append(option);
  }
  select.value = current;
  select.onchange = () => {
    root.dataset.conversationTextSize = select.value;
    try { (storage || localStorage).setItem(key, JSON.stringify({size: select.value})); } catch {}
  };
  control.append(label, select);
  return control;
}
