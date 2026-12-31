import {chatText} from './i18n-chat.js';

// The draft store is partitioned by account and actor. A first login can
// change the owner. Offer an explicit copy only for the current unsent text,
// never for a different chat, another signed-in user, or a restored session.
export function createDraftOffer() {
  let source;
  function available({id, actor, squad, owner, signedIn, text, pending}) {
    if (!source) return false;
    if (source.id !== id || source.actor !== actor || source.squad !== squad || pending ||
        source.expires <= Date.now() || (source.destination && source.destination !== owner)) {
      source = null;
      return false;
    }
    if (!signedIn || !owner || owner === 'local-profile') return false;
    if (text) { source = null; return false; }
    source.destination = owner;
    return true;
  }
  return {
    capture({id, actor, squad, owner, text, pending}) {
      source = id && owner === 'local-profile' && !pending && text.trim()
        ? {id, actor, squad, text, expires:Date.now()+5*60_000} : null;
    },
    available,
    take(current) {
      const value = available(current) ? source.text : '';
      source = null;
      return value;
    },
    clear() { source = null; }
  };
}

export function initChatReply({readDraft, setDraft, showPermissions, switchLocal}) {
  const get = id => document.getElementById(id);
  const restore = get('restore-local-draft'), offer = createDraftOffer();
  const scope = get('chat-scope'), prompt = get('prompt');
  const local = get('chat-switch-local'), login = get('chat-chatgpt-login');

  // Capture only after accepting the existing cloud confirmation in chat.
  get('inline-cloud-choice-accept').addEventListener('click', () => {
    if (login.getAttribute('aria-expanded') === 'true') offer.capture(readDraft());
  }, {capture:true});
  get('restore-draft-text').onclick = () => {
    const draft = offer.take(readDraft());
    restore.hidden = true;
    if (draft) setDraft(draft);
    prompt.focus();
  };
  get('dismiss-draft-restore').onclick = () => {
    offer.clear(); restore.hidden = true; prompt.focus();
  };
  scope.onclick = showPermissions;
  local.onclick = switchLocal;

  return function render({chat, demo, online, connected, locked, scopeLocked}) {
    const ordinary = !demo && chat && !chat.project;
    local.hidden = demo || !online;
    local.disabled = locked;
    const bar = get('codex-reply-controls');
    bar.hidden = !ordinary || !online;
    if (!bar.hidden) {
      const work = chat.workMode === 'work';
      scope.disabled = scopeLocked;
      const label = work ? chatText('作業許可あり · 許可を確認') : chatText('ファイル作業を許可');
      if (scope.textContent !== label) scope.textContent = label;
      scope.dataset.work = String(work);
      get('codex-allowance').textContent = connected ? chatText('ChatGPT の利用枠を使用') : chatText('Codex 未接続');
    }
    if (!ordinary || (!online && !locked)) offer.clear();
    restore.hidden = !offer.available(readDraft());
    get('restore-draft-text').disabled = locked;
    // Allow multi-line drafts on webviews that lack field-sizing:content.
    const rows = Math.min(5, prompt.value.split('\n', 5).length);
    if (prompt.rows !== rows) prompt.rows = rows;
  };
}

// Keep showing the effective provider until the backend accepts the change.
// Never submit or move a draft from this control.
export function bindReplyProvider(picker,{current,local,online,responses,gemini}) {
  picker.onchange=async()=>{
    const next=picker.value;
    picker.value=current();
    if(picker.disabled||next===current())return;
    if(next==='local')return local();
    if(next==='online')return online();
    if(next==='responses')return responses();
    if(next==='gemini')return gemini();
  };
}
