import {getLocale} from './i18n.js';
import {worldText} from './i18n-world.js';

// The same audience is used from both maps, the quest desk and tool shortcuts.
// Browsing the dialog never requests a permit. Only the final button can do so.
export function initCastlePermissions({demo, getChats, getSelected, isBusy, hasShell, changeMode, launch, toast}) {
  const dialog = document.querySelector('#royal-permissions');
  const find = selector => dialog.querySelector(selector);
  const tools = [...dialog.querySelectorAll('[data-tool]')];
  const select = find('#royal-chat'), back = find('#royal-back'), confirm = find('#royal-confirm');
  const error = find('#royal-error'), status = find('#royal-status');
  let tool, lockedId, busy = false, reviewed;

  function populateChats() {
    select.add(new Option(worldText('会話を選択'), ''));
    // Disambiguate matching titles without quoting private messages in the picker.
    const names = new Map(), seen = new Set(), duplicates = new Set();
    for (const chat of getChats()) {
      if (chat.project) continue;
      const label = [...new Set([chat.characterName, chat.title].filter(Boolean))].join(' · ');
      names.set(chat.id, label);
      if (seen.has(label)) duplicates.add(label);
      seen.add(label);
    }
    for (const [id, label] of names) {
      if (lockedId && id !== lockedId) continue;
      const title = !label || duplicates.has(label) ? '#' + id.slice(0, 8) + '  ' + label : label;
      select.add(new Option(title, id));
    }
    select.value = lockedId || getSelected() || '';
    if (select.selectedIndex < 0) select.value = '';
  }
  function target() {
    return getChats().find(c => !c.project && c.id === select.value);
  }
  function render() {
    const files = tool === 'files';
    if (files && !select.options.length) populateChats();
    const chat = files ? target() : undefined;
    const granted = chat?.workMode === 'work', restart = !files && hasShell();
    const readers=find('#royal-readers');
    if (!files || !chat || granted || chat.id!==reviewed?.id) readers.checked=false;
    readers.disabled=busy || demo;
    find('#royal-reader-option').hidden=!files || !chat || granted;
    find('#royal-reader-label').textContent=getLocale()==='en'
      ? 'Let residents organize one new .md or .txt per delivery on this device (up to 128 KiB). Optional.'
      : '納品ごとに新しい .md または .txt 1件を住民が端末内で整理する（128 KiBまで・任意）';
    reviewed = {id:chat?.id, granted, restart};
    for (const button of tools) {
      button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
      button.disabled = busy;
    }
    find('#royal-files').hidden = !files;
    find('#royal-terminal').hidden = files;
    select.disabled = busy || Boolean(lockedId) || select.options.length < 2;
    find('#royal-speech').textContent = files
      ? granted ? worldText('この会話には、すでに作業を許可しておる。')
        : chat ? worldText('この会話に作業を許可しようか？') : worldText('どの会話で作業したいのだ？')
      : restart ? worldText('現在のシェルを終了して新しいシェルを開きます。') : worldText('この端末で、一度だけシェルを開けるぞ。');
    if (lockedId && files && chat) {
      const name = select.options[select.selectedIndex]?.text || chat.title;
      find('#royal-speech').textContent = getLocale()==='en' ? 'Only in this chat · '+name : 'この会話のみ · '+name;
    }
    const unavailable = files && !chat;
    const blocked = !unavailable && isBusy(chat);
    status.textContent = demo ? worldText('デモでは許可の変更やシェルの起動はできません。')
      : unavailable ? (select.options.length < 2 ? worldText('通常の会話を作成すると申請できます。') : worldText('会話を選択'))
      : blocked ? worldText('処理が終わってから、もう一度申請してください。')
      : files ? granted ? worldText('許可済み') : worldText('相談のみ') : worldText('起動ごとに確認');
    if (files && granted && !blocked && !demo) status.textContent+=
      (chat.workReadersFor===chat.id
        ? (getLocale()==='en'?' · Local readers on. Revoking stops them and hides the workshop.':' · 自動整理中。取り消すと整理を停止し、工房を非表示にします。')
        : (getLocale()==='en'?' · Revoke and allow again to enable local readers.':' · 自動整理を使うには一度取り消してから再許可してください。'));
    back.disabled = busy;
    confirm.disabled = busy || demo || unavailable || blocked;
    confirm.textContent = busy ? worldText('許可を確認中…')
      : files ? granted ? worldText('この会話の作業許可を取り消す') : worldText('王様に作業を申請する')
      : restart ? worldText('シェルを終了して開き直す') : worldText('一度だけ起動する');
    if (!busy && lockedId && files && !granted)
      confirm.textContent = getLocale()==='en' ? 'Allow in this chat' : 'この会話で許可する';
    confirm.classList.toggle('destructive', granted || restart);
    error.hidden = true;
  }
  function open({tool:initial = 'files', chatId} = {}) {
    if (dialog.open || busy) return;
    reviewed=undefined;
    tool = initial;
    lockedId = chatId;
    dialog.toggleAttribute?.('data-direct',Boolean(lockedId && tool==='files'));
    select.replaceChildren();
    render();
    dialog.showModal();
    back.focus({preventScroll:true});
  }
  for (const button of tools) button.onclick = () => {
    if (busy || lockedId) return;
    tool = button.dataset.tool;
    render();
  };
  select.onchange = render;
  back.onclick = () => dialog.close();
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  dialog.onclose = () => { if (!dialog.open) select.replaceChildren(); };
  confirm.onclick = async () => {
    if (busy || demo || confirm.disabled || !dialog.open) return;
    const previous = reviewed;
    render();
    if (reviewed.id !== previous.id || reviewed.granted !== previous.granted || reviewed.restart !== previous.restart) {
      error.textContent = worldText('会話の状態が変わりました。もう一度確認してください。');
      error.hidden = false;
      return;
    }
    if (confirm.disabled) return;
    busy = true;
    render();
    try {
      if (tool === 'files') {
        await changeMode(previous.granted ? 'chat' : 'work', previous.id, !previous.granted && find('#royal-readers').checked===true);
        // In chat the persistent scope button already announces this change.
        // A second floating notification would hide the new file action.
        if (!lockedId) toast(previous.granted ? worldText('作業の許可を取り消しました。') :
          worldText('王様がこの会話での作業を許可しました。'));
      } else {
        await launch();
      }
      dialog.close();
    } catch (cause) {
      busy = false;
      render();
      error.textContent = cause.message;
      error.hidden = false;
      back.focus();
    } finally {
      busy = false;
    }
  };
  return {open};
}
