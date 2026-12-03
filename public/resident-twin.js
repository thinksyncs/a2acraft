import {getLocale, onLocaleChange, worldText} from './i18n-world.js';

const statuses = {
  idle:'待機中', starting:'開始中', running:'実行中', stopping:'停止待ち',
  cancelled:'停止', failed:'エラー', completed:'直近の実行が完了',
};

export function twinWorkStatus(chat, state) {
  if (!chat) return worldText('状態未確認');
  const needsReply = state?.projects?.items?.some(project => project.events?.some(
    event => event.conversationId === chat.id && event.kind === 'question' && event.status === 'open'
  ));
  if (needsReply) return worldText('返答が必要');
  if (chat.status === 'completed' && chat.migration && !chat.activity?.completedAt && !chat.residentTwin) return worldText('保存した履歴');
  return worldText(statuses[chat.status] || '状態未確認');
}

function node(tag, value, className) {
  const el = document.createElement(tag);
  if (value !== undefined) el.textContent = value;
  if (className) el.className = className;
  return el;
}

function action(label, handler) {
  const button = node('button', label, 'outline');
  button.type = 'button';
  button.addEventListener('click', handler);
  return button;
}

export function renderTwinOrigin(notice, chat, openChat) {
  const twin = chat.residentTwin;
  const signature = JSON.stringify([getLocale(), twin.topic, twin.sources]);
  notice.hidden = false;
  if (notice.dataset.twinOrigin === signature) return;
  notice.dataset.twinOrigin = signature;
  notice.querySelector('summary').textContent = worldText('対話から生まれたチャット');
  const body = notice.querySelector('p');
  body.replaceChildren(node('span', worldText('共通の話題 · {topic}', {topic:twin.topic})));
  for (const source of twin.sources) {
    body.append(action(worldText('{name}の元の会話', {name:source.name}), () => openChat(source.id)));
  }
}

export function initResidentTwin({api, getState, getChats, onState, onOpenChat, onOpenHistory, demo=false}) {
  const get = id => document.getElementById('resident-twin-' + id);
  const dialog = get('dialog'), filter = get('query'), sources = get('sources'), results = get('results');
  const save = get('save'), pause = get('pause'), run = get('run'), status = get('status');
  const moreSources = get('more-sources'), moreResults = get('more-results');
  let draft = new Set(), revision, sourceLimit = 30, resultLimit = 2;
  let saving = false, running = false, feedback = '', sourceKey, resultKey;
  const config = () => getState()?.residentTwin;
  const openChat = id => { dialog.close(); onOpenChat(id); };

  function row(chat, work) {
    const item = node('div', undefined, 'twin-source');
    const label = node('label'), input = node('input'), copy = node('span');
    input.type = 'checkbox';
    input.value = chat.id;
    input.checked = draft.has(chat.id);
    input.disabled = demo || saving || !config();
    input.addEventListener('change', () => {
      if (input.checked) draft.add(chat.id); else draft.delete(chat.id);
      feedback = '';
      controls();
    });
    const name = chat.characterName || chat.title || worldText('タイトルのない会話');
    copy.append(node('strong', name), node('small', [chat.title !== name && chat.title, work].filter(Boolean).join(' · ')));
    label.append(input, copy);
    const open = action(worldText('元の会話を開く'), () => openChat(chat.id));
    open.setAttribute('aria-label', worldText('{name}の元の会話を開く', {name}));
    item.append(label, open);
    return item;
  }

  function result(chat) {
    const twin = chat.residentTwin, card = node('article', undefined, 'twin-result');
    card.append(node('h4', chat.title), node('p', worldText('共通の話題 · {topic}', {topic:twin.topic})));
    card.append(node('small', worldText(twin.method === 'bundled' ? '端末内AIの対話' : '発言の抜粋を使った対話')));
    const lines = (chat.messages || []).filter(message => message.origin === 'resident-twin').slice(0, 2);
    for (const message of lines) {
      const line = node('p', undefined, 'twin-line');
      line.append(node('strong', message.residentSpeaker?.name || ''), node('span', message.text));
      card.append(line);
    }
    if (twin.question) card.append(node('p', twin.question, 'twin-question'));
    card.append(action(worldText('このチャットを開く'), () => openChat(chat.id)));
    return card;
  }

  function controls() {
    const state = config(), enabled = state?.enabled, ready = !demo && !!state;
    const changed = draft.size !== state?.sourceIds?.length || state?.sourceIds?.some(id => !draft.has(id));
    get('selection').textContent = worldText(draft.size < 2 ? '{count}件選択 · 開始には2件以上の会話が必要です。' : '{count}件選択', {count:draft.size});
    save.textContent = worldText(draft.size < 2 && enabled ? '選択を保存して自動対話を停止' : enabled ? '参加者を保存' : '自動対話を始める');
    save.disabled = !ready || saving || (!enabled && draft.size < 2) || (enabled && !changed);
    pause.hidden = run.hidden = !enabled;
    pause.disabled = saving || !ready;
    run.disabled = saving || running || state?.running || changed || !ready;
    const label = demo ? '自分の村で会話を選ぶと、ここで住民の対話を始められます。'
      : !state ? '情報を読み込み中…' : saving ? '保存しています…'
      : (running || state.running) && enabled ? '共通の話題を探しています…'
      : state.lastError || feedback || (enabled ? '自動対話が有効です。' : '自動対話は停止中です。');
    const next = worldText(label);
    if (status.textContent !== next) status.textContent = next;
  }

  function render() {
    if (!dialog.open) return;
    const state = config(), chats = getChats();
    if (state && state.revision !== revision) {
      revision = state.revision;
      draft = new Set(state.sourceIds);
      sourceKey = undefined;
    }
    const term = filter.value.trim().toLocaleLowerCase(getLocale());
    const matches = chats.filter(chat => !chat.residentTwin && (!term ||
      [chat.title, chat.characterName].some(value => value?.toLocaleLowerCase(getLocale()).includes(term))));
    const visible = matches.slice(0, sourceLimit).map(chat => [chat,twinWorkStatus(chat,getState())]);
    const key = JSON.stringify([getLocale(),term,saving,!!state,visible.map(([c,s]) => [c.id,c.title,c.characterName,s])]);
    if (key !== sourceKey) {
      sourceKey = key;
      const current = document.activeElement;
      const activeId = current?.closest?.('.twin-source')?.querySelector('input')?.value;
      const rows = visible.map(([chat,work]) => row(chat,work));
      sources.replaceChildren(...(rows.length ? rows : [node('p',worldText(term ? '一致する会話がありません。' : '参加できる会話がありません。会話を始めるか、保存済みの履歴を取り込んでください。'))]));
      if (activeId) rows.find(el => el.querySelector('input').value === activeId)?.querySelector(current.tagName === 'BUTTON' ? 'button' : 'input')?.focus({preventScroll:true});
    }
    moreSources.hidden = matches.length <= sourceLimit;
    const children = chats.filter(chat => chat.residentTwin).sort((a,b) => b.residentTwin.createdAt - a.residentTwin.createdAt);
    const recent = children.slice(0,resultLimit);
    const nextResultKey = JSON.stringify([getLocale(),recent.map(c => [c.id,c.title,c.residentTwin.key])]);
    if (nextResultKey !== resultKey) {
      resultKey = nextResultKey;
      results.replaceChildren(...(recent.length ? recent.map(result) : [node('p',worldText('住民の対話はまだありません。'))]));
    }
    moreResults.hidden = children.length <= resultLimit;
    controls();
  }

  async function configure(enabled, selectedIds) {
    const state = config();
    if (!state || demo || saving) return;
    const available = new Set(getChats().filter(chat => !chat.residentTwin).map(chat => chat.id));
    const ids = selectedIds.filter(id => available.has(id));
    saving = true;
    render();
    try {
      const next = await api('resident-twin/configure',{enabled,sourceIds:ids,locale:getLocale(),revision:state.revision});
      onState(next);
      feedback = enabled ? '参加者を更新しました。' : '自動対話を停止しました。';
    } catch (error) { feedback = error.message; }
    finally { saving = false; render(); }
  }

  async function runNow() {
    if (run.disabled || !config()?.enabled) return;
    const before = config().revision;
    running = true; feedback = ''; controls();
    try {
      const next = await api('resident-twin/run',{});
      if (config().revision === before) {
        onState(next.state);
        feedback = next.chatId ? '新しい対話を保存しました。' : '関連する新しい発言はまだありません。';
      }
    } catch (error) { feedback = error.message; }
    finally { running = false; render(); }
  }

  get('close').addEventListener('click', () => dialog.close());
  get('import').hidden = demo;
  get('import').addEventListener('click', () => onOpenHistory());
  save.addEventListener('click', () => configure(draft.size >= 2, [...draft]));
  pause.addEventListener('click', () => configure(false,config().sourceIds));
  run.addEventListener('click', runNow);
  filter.addEventListener('input', () => { sourceLimit = 30; render(); });
  moreSources.addEventListener('click', () => { sourceLimit += 30; render(); });
  moreResults.addEventListener('click', () => { resultLimit += 8; render(); });
  onLocaleChange(render);
  return {
    render,
    close() { if (dialog.open) dialog.close(); },
    open() {
      if (dialog.open) return;
      revision = undefined; feedback = ''; filter.value = ''; sourceLimit = 30; resultLimit = 2;
      dialog.showModal(); render(); get('close').focus();
    },
  };
}
