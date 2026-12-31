import {initFamilyDiary} from './resident-family.js';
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

export function initResidentTwin({api, getState, getChats, onState, onOpenChat, onDraftLetter, onOpenHistory, onVisitBirth, onOpenExample, demo=false}) {
  const get = id => document.getElementById('resident-twin-' + id);
  const dialog = get('dialog'), filter = get('query'), sources = get('sources'), results = get('results');
  const save = get('save'), pause = get('pause'), resume = get('resume'), run = get('run'), status = get('status');
  const automatic = get('automatic');
  const growth = get('growth'), grow = get('grow'), standard = get('standard');
  const growthCount = get('growth-count'), progress = get('growth-progress');
  const moreSources = get('more-sources'), moreResults = get('more-results');
  let draft = new Set(), draftAutomatic = false, revision, sourceLimit = 30, resultLimit = 2;
  let saving = false, running = false, feedback = '', sourceKey, resultKey;
  const config = () => getState()?.residentTwin;
  const openChat = id => { dialog.close(); onOpenChat(id); };

  const visit = id => { dialog.close(); onVisitBirth(id); };
  const draftLetter = onDraftLetter && ((id,text,childId,consultation=false) => {
    dialog.close(); onDraftLetter(id,text,childId,consultation);
  });
  const diary = initFamilyDiary({api, openChat, draftLetter, visit:onVisitBirth && visit, demo});

  function row(chat, work) {
    const item = node('div', undefined, 'twin-source');
    const label = node('label'), input = node('input'), copy = node('span');
    input.type = 'checkbox';
    input.value = chat.id;
    input.checked = draft.has(chat.id);
    input.disabled = demo || saving || !config();
    input.addEventListener('change', () => {
      draftAutomatic = false;
      if (input.checked) draft.add(chat.id); else draft.delete(chat.id);
      feedback = '';
      controls();
    });
    const name = chat.characterName || chat.title || worldText('タイトルのない会話');
    const kind = chat.migration ? worldText('取り込んだ会話') : '';
    const detail = work === worldText('保存した履歴') && kind ? kind : [kind,work].filter(Boolean).join(' · ');
    copy.append(node('strong', name), node('small', [chat.title !== name && chat.title, detail].filter(Boolean).join(' · ')));
    label.append(input, copy);
    const open = action(worldText('元の会話を開く'), () => openChat(chat.id));
    open.setAttribute('aria-label', worldText('{name}の元の会話を開く', {name}));
    item.append(label, open);
    return item;
  }

  function result(chat) {
    const twin = chat.residentTwin, card = node('article', undefined, 'twin-result');
    card.append(node('h4', chat.title), node('p', worldText('共通の話題 · {topic}', {topic:twin.topic})));
    const links = node('div', undefined, 'twin-actions');
    if (onVisitBirth) links.append(action(worldText('地図で見る'), () => visit(chat.id)));
    links.append(action(worldText('このチャットを開く'), () => openChat(chat.id)));
    card.append(links);
    const method = twin.method === 'family-diary' ? '交換日記から生まれた問い'
      : twin.method === 'local-exploration' ? '元の発言から生まれた問い'
      : twin.method === 'bundled' ? '端末内AIの対話' : '発言の抜粋を使った対話';
    card.append(node('small', worldText(method)));
    const lines = (chat.messages || []).filter(message => message.origin === 'resident-twin' && !message.residentQuestion).slice(0, 2);
    for (const message of lines) {
      const line = node('p', undefined, 'twin-line');
      line.append(node('strong', message.residentSpeaker?.name || ''), node('span', message.text));
      card.append(line);
    }
    if (twin.question) card.append(node('p', twin.question, 'twin-question'));
    return card;
  }

  function activityLabel(state, growing, atTarget) {
    if (!state) return '情報を読み込み中…';
    if (atTarget) return '100人の目標に到達しました。';
    if (!state.enabled) return growing ? '村の成長は一時停止中です。' : '自動対話は停止中です。';
    if (state.sourceMode === 'automatic' && state.sourceIds.length < 2) {
      return growing ? '100人を目指して、共通の話題がある会話を待っています。'
        : '自動対話はオンです。共通の話題のある会話を待っています。';
    }
    return growing ? '村の自動成長はオンです。' : '自動対話が有効です。';
  }

  function controls() {
    const state = config(), enabled = state?.enabled, ready = !demo && !!state;
    const changed = draftAutomatic !== (state?.sourceMode === 'automatic') ||
      draft.size !== state?.sourceIds?.length || state?.sourceIds?.some(id => !draft.has(id));
    automatic.checked = draftAutomatic;
    automatic.disabled = !ready || saving;
    get('selection').textContent = worldText(draftAutomatic || draft.size >= 2 ? '{count}件選択' : '{count}件選択 · 開始には2件以上の会話が必要です。', {count:draft.size});
    const canEnable = draftAutomatic || draft.size >= 2;
    const growthAvailable = ready && [0,100].includes(state.growthTarget) && Number.isSafeInteger(state.population);
    const growing = growthAvailable && state.growthTarget === 100;
    const atTarget = growing && state.population >= state.growthTarget;
    growth.hidden = !growthAvailable;
    grow.hidden = !growthAvailable || growing;
    grow.disabled = !growthAvailable || saving || !canEnable;
    standard.hidden = !growing;
    standard.disabled = !growing || saving;
    progress.hidden = !growing;
    if (growthAvailable) {
      grow.textContent = worldText(state.population >= 100 ? '100人を上限にする' : changed ? '選んだ会話で100人まで育てる' : '村を100人まで育てる');
      growthCount.textContent = worldText(growing ? '村の住民 {count}人 · 目標100人' : '村の住民 {count}人', {count:state.population});
      progress.value = Math.min(state.population, 100);
    }
    save.textContent = worldText(!enabled ? '自動対話を始める' : draftAutomatic ? '自動参加を保存' : canEnable ? '参加者を保存' : '選択を保存して自動対話を停止');
    save.disabled = !ready || saving || (!enabled && !canEnable) || (enabled && !changed);
    const canResume = ready && !enabled && (state.sourceMode === 'automatic' || state.sourceIds.length >= 2);
    save.hidden = !ready || ((enabled || canResume) && !changed);
    pause.hidden = !ready || !enabled;
    resume.hidden = !canResume || changed;
    resume.disabled = saving;
    run.hidden = !enabled || draft.size < 2 || atTarget;
    pause.disabled = saving || !ready;
    run.disabled = saving || running || state?.running || changed || !ready || draft.size < 2 || atTarget;
    const mode = activityLabel(state, growing, atTarget);
    const detail = saving ? '保存しています…' : (running || state?.running) && enabled
      ? '共通の話題を探しています…' : feedback || state?.lastError;
    const next = [mode,detail].filter(Boolean).map(text => worldText(text)).join(' ');
    if (status.textContent !== next) status.textContent = next;
  }

  function render() {
    if (!dialog.open) return;
    const state = config(), chats = getChats();
    if (state && state.revision !== revision) {
      revision = state.revision;
      draftAutomatic = state.sourceMode === 'automatic';
      draft = new Set(state.sourceIds);
      sourceKey = undefined;
    }
    if (draftAutomatic && state) draft = new Set(state.automaticSourceIds);
    const term = filter.value.trim().toLocaleLowerCase(getLocale());
    const matches = demo ? [] : chats.filter(chat => !chat.residentTwin && (!term ||
      [chat.title, chat.characterName].some(value => value?.toLocaleLowerCase(getLocale()).includes(term))));
    const visible = matches.slice(0, sourceLimit).map(chat => [chat,twinWorkStatus(chat,getState())]);
    const key = JSON.stringify([getLocale(),term,saving,!!state,visible.map(([c,s]) => [c.id,c.title,c.characterName,Boolean(c.migration),s,draft.has(c.id)])]);
    if (!demo && key !== sourceKey) {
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
    const showExample = demo && !recent.length;
    get('example').hidden = !showExample;
    if (nextResultKey !== resultKey) {
      resultKey = nextResultKey;
      results.replaceChildren(...(recent.length ? recent.map(result) : showExample ? [] : [node('p',worldText('住民の対話はまだありません。'))]));
    }
    moreResults.hidden = children.length <= resultLimit;
    controls();
  }

  async function configure(enabled, selectedIds, useAutomatic, {success = '', growthTarget} = {}) {
    const state = config();
    if (!state || demo || saving) return;
    const trigger = document.activeElement;
    const available = new Set(getChats().filter(chat => !chat.residentTwin).map(chat => chat.id));
    const ids = selectedIds.filter(id => available.has(id));
    saving = true;
    render();
    try {
      const participation = useAutomatic ? {sourceMode:'automatic',sourceIds:[]} : {sourceIds:ids};
      if (growthTarget !== undefined) participation.growthTarget = growthTarget;
      const next = await api('resident-twin/configure',{enabled,...participation,locale:getLocale(),revision:state.revision});
      onState(next);
      feedback = success;
    } catch (error) { feedback = error.message; }
    finally {
      saving = false; render();
      if (dialog.open && [save,pause,resume,grow,standard].includes(trigger) &&
          [trigger,dialog,document.body].includes(document.activeElement)) {
        const next = trigger === standard && !grow.hidden && !grow.disabled ? grow :
          !save.hidden && !save.disabled ? save : !pause.hidden ? pause : !resume.hidden ? resume : automatic;
        next.focus({preventScroll:true});
      }
    }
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
  get('sample-note').hidden = !demo;
  get('controls').hidden = demo;
  get('settings').hidden = demo;
  get('example').addEventListener('click', () => onOpenExample());
  get('import').hidden = demo;
  get('import').addEventListener('click', () => onOpenHistory());
  automatic.addEventListener('change', () => { draftAutomatic = automatic.checked; feedback = ''; render(); });
  save.addEventListener('click', () => {
    const enabled = draftAutomatic || draft.size >= 2;
    return configure(enabled,[...draft],draftAutomatic,{success:enabled ? '参加者を更新しました。' : ''});
  });
  grow.addEventListener('click', () => {
    if (!grow.hidden && !grow.disabled) return configure(true,[...draft],draftAutomatic,{growthTarget:100});
  });
  standard.addEventListener('click', () => {
    const state = config();
    if (!standard.hidden && !standard.disabled) return configure(state.enabled,state.sourceIds,state.sourceMode === 'automatic',{growthTarget:0});
  });
  pause.addEventListener('click', () => configure(false,config().sourceIds,config().sourceMode === 'automatic'));
  resume.addEventListener('click', () => configure(true,config().sourceIds,config().sourceMode === 'automatic'));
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
      dialog.showModal(); render(); get('close').focus(); diary?.reopen();
    },
  };
}
