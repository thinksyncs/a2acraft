import {getLocale} from './i18n.js';
import {worldText} from './i18n-world.js';
import {projectLink} from './project-link.js';
import {createVillageAgentExchange} from './village-agent-exchange.js';
import {createVillageWorkMap} from './village-work-map.js';
import {renderQuestHandoff,documentRegistration} from './village-work-handoff.js';
import {projectVillageWorkRecords} from './village-work-records.js';

const attentionStatuses = ['attention', 'unknown'];
const groups = [
  {label:'要対応', statuses:attentionStatuses},
  {label:'進行・待機', statuses:['running', 'queued']},
  {label:'最近の結果', statuses:['completed']},
];
const symbols = {attention:'!', unknown:'?', running:'▶', queued:'◷', completed:'✓'};

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(text, action, className) {
  const node = element('button', text, className);
  node.type = 'button';
  node.onclick = action;
  return node;
}
function dateText(at) {
  if (!Number.isFinite(at)) return worldText('時刻未取得');
  return new Date(at).toLocaleString(getLocale(), {dateStyle:'short', timeStyle:'short'});
}
function evidenceLink(url) {
  try {
    const address = new URL(url);
    return address.protocol === 'https:' && !address.username && !address.password ? address.href : null;
  } catch { return null; }
}
function status(record) {
  const label = element('span', null, 'work-stage');
  label.dataset.status = record.status;
  const symbol = element('span', record.status === 'attention' && record.needsDecision ? '✋' : symbols[record.status] || '?', 'work-symbol');
  symbol.setAttribute('aria-hidden','true');
  label.append(symbol, element('span',record.stage));
  return label;
}

export function createVillageWorkBoard(host, {demo, openChat, openProject, openQuest, saveDocument, focusHandoff}) {
  host.setAttribute('aria-labelledby','village-work-heading');
  host.classList.toggle('sample-work-board', Boolean(demo));
  const head = element('header');
  const heading = element('h3'); heading.id = 'village-work-heading'; heading.tabIndex = -1;
  const attentionCount = element('small', null, 'work-attention-count');
  const select = element('select');
  const listButton = button('', () => { district = null; history = []; activeId = null; pageSize = 30; showDialog(listButton); });
  listButton.dataset.workAll = ''; listButton.setAttribute('aria-haspopup','dialog');
  const fullListLabel = element('span'), compactListLabel = element('span',null,'work-compact-label');
  listButton.append(fullListLabel,compactListLabel);
  head.append(heading, select, listButton);
  const summary = element('div',null,'work-summary');
  const map = createVillageWorkMap({status,open,openDistrict,focusHandoff});
  const dialog = element('dialog',null,'village-work-dialog');
  dialog.setAttribute('aria-labelledby','village-work-dialog-title');
  const dialogHead = element('header'), dialogTitle = element('h2'); dialogTitle.id = 'village-work-dialog-title';
  const close = button('', () => dialog.close()); close.autofocus = true;
  const back = button('', () => {
    const previous = history.pop();
    activeId = previous.id; drawDialog();
    (Array.from(body.querySelectorAll('button')).find(node => node.dataset.workId === previous.focusId) || close).focus({preventScroll:true});
    dialog.scrollTop = previous.scroll;
  });
  const body = element('div',null,'work-dialog-body');
  // Keep the active form mounted while streamed work records replace the read-only detail.
  const editor = element('div',null,'work-dialog-body');
  editor.hidden = true;
  dialogHead.append(back, dialogTitle, close); dialog.append(dialogHead, body, editor);
  host.append(head, summary, dialog);
  const exchange = demo ? null : createVillageAgentExchange(host, head);
  let records = [], scoped = [], projects = new Map(), scope = '', activeId = null;
  let dialogTrigger, history = [], pageSize = 30, signature, visibleRecords = [], district = null;
  let registration, registrationKey, renderedDetailKey, detailSignature;
  let previousProjects, previousLocale, previousOffline, previousRevision, previousLinks, refreshTimer;

  function recordButton(record, inList = false) {
    const action = button('', () => open(record.id, action, inList), 'work-record');
    action.dataset.workId = record.id;
    action.dataset.status = record.status;
    action.setAttribute('aria-haspopup','dialog');
    const meta = element('span',null,'work-meta');
    const owner = record.owner || worldText('担当未記録');
    meta.append(status(record),element('small',owner));
    const next = record.interruptions?.length ? record.interruptions.map(item=>item.role).filter(Boolean).join(' · ') : record.nextAction;
    action.append(meta, element('strong',record.title), element('small',next || record.nextAction,'work-next'));
    action.title = [record.title,record.stage,owner,record.nextAction].filter(Boolean).join(' · ');
    return action;
  }
  function drawSummary() {
    const focused = document.activeElement?.dataset?.workId;
    const previousScope = scope;
    projects = new Map();
    for (const record of records) {
      if (record.projectId) projects.set(record.projectId, record.projectName || projects.get(record.projectId) || record.projectId);
    }
    if (scope && scope !== 'personal' && !projects.has(scope)) scope = '';
    const personal = records.some(r => !r.projectId);
    if (scope === 'personal' && !personal) scope = '';
    scoped = records.filter(r => !scope || (scope === 'personal' ? !r.projectId : r.projectId === scope));
    heading.textContent = worldText(demo ? 'サンプルの仕事' : '村の仕事');
    if (demo) {
      const count = scoped.filter(record => attentionStatuses.includes(record.status)).length;
      if (count) {
        attentionCount.textContent = worldText('要対応{count}件', {count});
        heading.append(attentionCount);
      }
    }
    select.setAttribute('aria-label',worldText('仕事を表示するプロジェクト'));
    const filters = [['',worldText('すべてのプロジェクト')], ...projects];
    if (personal) filters.push(['personal',worldText('プロジェクト外の仕事')]);
    select.replaceChildren(...filters.map(([value,label]) => { const opt = element('option',label); opt.value = value; return opt; }));
    select.value = scope; select.hidden = filters.length < 3;
    summary.replaceChildren(); visibleRecords = [];
    for (const group of groups) {
      const rows = scoped.filter(r => group.statuses.includes(r.status));
      if (!rows.length) continue;
      const section = element('section');
      const picks = [rows[0]];
      if (rows[0].status === 'attention') {
        const second = rows.find(row => row.status === 'attention' && Boolean(row.needsDecision) !== Boolean(rows[0].needsDecision));
        if (second) picks.push(second);
      }
      section.classList.toggle('work-pair',picks.length > 1);
      section.append(element('h4',worldText(group.label) + ' · ' + rows.length), ...picks.map(row=>recordButton(row)));
      summary.append(section); visibleRecords.push(...picks);
    }
    map.update(scoped,visibleRecords);
    listButton.classList.toggle('work-all-in-summary', scoped.length <= visibleRecords.length);
    fullListLabel.textContent = worldText('すべての仕事（{count}件）',{count:scoped.length});
    compactListLabel.textContent = worldText('仕事一覧 ({count})',{count:scoped.length});
    if (!scoped.length) summary.append(element('p',worldText('仕事の記録はまだありません。')));
    host.dataset.empty = String(!scoped.length);
    if (focused) Array.from(summary.querySelectorAll('button')).find(node => node.dataset.workId === focused)?.focus({preventScroll:true});
    if (previousScope !== scope && document.activeElement === select && select.hidden) listButton.focus();
  }
  function renderDetail(record) {
    dialogTitle.textContent = record.title;
    body.append(status(record));
    const facts = element('dl');
    for (const [label, value] of [
      ['依頼',record.request], ['担当',record.owner || worldText('担当未記録')], ['プロジェクト',record.projectName || record.projectId],
      ['リポジトリ',record.repository], ['ブランチ',record.branch], ['次の操作',record.nextAction],
      ['最終更新',dateText(record.updatedAt)], ['外部の最終確認',record.observedAt && dateText(record.observedAt)],
    ]) if (value) facts.append(element('dt',worldText(label)),element('dd',value));
    body.append(facts);
    if (record.stale) body.append(element('p',worldText('更新が途切れています。最後に確認できた記録を表示しています。'),'work-stale'));
    function follow(callback) {
      dialogTrigger = null;
      dialog.close();
      callback();
    }
    const error = element('p'); error.setAttribute('role','alert'); error.hidden = true;
    const openLink = (label,url) => projectLink(label,url,'',message=>{error.textContent=worldText('取得不能')+' · '+message;error.hidden=false;});
    if (record.activity) body.append(renderQuestHandoff(record,{element,button,dateText,openLink,
      openMessage:(id,anchor)=>follow(()=>openChat(id,anchor))}));
    body.append(element('h3',worldText('確認の根拠')));
    const proof = element('ul',null,'work-evidence');
    for (const item of record.evidence) {
      const entry = element('li');
      const href = evidenceLink(item.url);
      entry.append(href ? projectLink(item.label,href,'',message=>{error.textContent=message;error.hidden=false;}) : element('strong',item.label));
      if (item.detail) entry.append(element('p',item.detail));
      if (item.at) entry.append(element('small',dateText(item.at)));
      proof.append(entry);
    }
    body.append(proof.children.length ? proof : element('p',worldText('この工程の検証結果はまだ届いていません。')),error);
    const actions = element('footer');
    if (record.projectId && openProject) actions.append(button(worldText('プロジェクトで開く'),()=>follow(()=>openProject(record.projectId,record.jobId))));
    if (record.originalRequest && openChat) {
      const source=record.originalRequest;
      actions.append(button(worldText('{name}への元の依頼',{name:source.name}),()=>follow(()=>openChat(source.conversationId,source.messageId))));
    }
    if (record.executionInstruction && openChat) {
      const source=record.executionInstruction;
      actions.append(button(worldText('リーダー「{name}」への実行指示',{name:source.name}),()=>follow(()=>openChat(source.conversationId,source.messageId))));
    }
    if (record.activity && openQuest && !(demo && record.activity.sampleRequest && record.originalRequest)) actions.append(button(worldText('依頼の詳細'),()=>follow(()=>openQuest(record.activity))));
    if (record.activity && !record.originalRequest && record.conversationId && openChat && record.executionInstruction?.conversationId!==record.conversationId &&
        record.delivery?.conversationId!==record.conversationId && !record.interruptions?.some(step=>step.conversationId===record.conversationId)) {
      actions.append(button(worldText('{name}の会話を開く',{name:record.owner || worldText('担当')}),()=>follow(()=>openChat(record.conversationId))));
    }
    if (record.conversationId && openChat && !record.activity) actions.append(button(worldText('元の会話を開く'),()=>follow(()=>openChat(record.conversationId,record.sourceMessageAnchor))));
    if (record.dependencies?.length) {
      body.append(element('h3',worldText('先行する仕事')));
      for (const dep of record.dependencies) {
        const label = [dep.title,dep.owner].filter(Boolean).join(' · ');
        const target = button(label,() => open(dep.id,target,true),'work-dependency');
        target.dataset.workId = dep.id;
        const row = element('div',null,'work-handoff');
        row.append(target);
        if (map.canTrace(dep.id,record.id)) {
          const path = button(worldText('地図で引き継ぎを見る'),()=>follow(()=>map.select(dep.id,record.id)));
          path.title = [dep.owner || dep.title,record.owner || record.title].join(' → ');
          row.append(path);
        }
        body.append(row);
      }
    }
    body.append(actions);
  }
  function updateEditor(record) {
    const key = saveDocument && record?.delivery && record.activity?.runId && record.activity.todoId
      ? JSON.stringify([scope,record.projectId,record.id,record.activity.todoId,record.activity.runId]) : null;
    if (key !== registrationKey) {
      registrationKey = key;
      registration = key ? documentRegistration(record,{element,saveDocument}) : null;
      editor.replaceChildren(...(registration ? [registration.panel] : []));
      editor.hidden = !registration;
    }
    registration?.update(record);
  }
  function drawDialog(refresh=false) {
    const record = activeId === null ? null : scoped.find(row => row.id === activeId);
    updateEditor(record);
    const detailKey = record && JSON.stringify([scope,record.projectId,record.id,record.activity?.runId]);
    const nextSignature = record?.activity ? JSON.stringify([detailKey,getLocale(),record]) : null;
    if (refresh && nextSignature && nextSignature===detailSignature) return;
    detailSignature = nextSignature;
    const sameRecord = Boolean(detailKey && renderedDetailKey === detailKey);
    renderedDetailKey = detailKey;
    const expanded = sameRecord ? new Set(Array.from(body.querySelectorAll('details[open]'),node=>node.dataset.documentKey)) : new Set();
    const focused = body.contains(document.activeElement) ? document.activeElement : null;
    const scroll = dialog.scrollTop;
    body.replaceChildren(); close.textContent = worldText('閉じる');
    back.hidden = !history.length; back.textContent = worldText('戻る');
    if (activeId !== null) {
      if (record) renderDetail(record);
      else dialogTitle.textContent = worldText('この仕事の記録は見つかりません。');
    } else {
      const rows = district ? scoped.filter(record=>district.ids.has(record.id) && attentionStatuses.includes(record.status)) : scoped;
      dialogTitle.textContent = district ? worldText('集落{district} · 要対応{count}件',{district:district.index+1,count:rows.length}) :
        worldText('すべての仕事（{count}件）',{count:rows.length});
      const list = element('div',null,'work-list');
      for (const row of rows.slice(0,pageSize)) list.append(recordButton(row,true));
      if (!rows.length) list.append(element('p',worldText('仕事の記録はまだありません。')));
      body.append(list);
      if (pageSize < rows.length) body.append(button(worldText('さらに表示'),()=>{
        const firstNew = pageSize; pageSize += 30; drawDialog(); body.querySelectorAll('.work-list button')[firstNew]?.focus();
      }));
    }
    const documents=Array.from(body.querySelectorAll('details[data-document-key]'));
    for (const node of documents) node.open = expanded.has(node.dataset.documentKey);
    if (focused) {
      const focusedDocument = sameRecord && focused.closest('details')?.dataset.documentKey;
      const match = (focusedDocument && documents.find(node=>node.dataset.documentKey===focusedDocument)?.querySelector('summary')) ||
        Array.from(body.querySelectorAll('button,a')).find(n => (focused.dataset.workId && focused.dataset.workId === n.dataset.workId) || n.textContent === focused.textContent);
      (match || close).focus({preventScroll:true});
    }
    dialog.scrollTop = scroll;
  }
  function openDistrict(index,rows,trigger) {
    district = {index,ids:new Set(rows.map(row=>row.id))};
    history = []; activeId = null; pageSize = 30; showDialog(trigger);
  }
  function showDialog(trigger) {
    dialogTrigger = trigger;
    drawDialog();
    if (!dialog.open) dialog.showModal();
    close.focus(); dialog.scrollTop = 0;
  }
  function open(id, trigger, nested = false) {
    if (!scoped.some(row=>row.id===id)) return;
    if (nested) history.push({id:activeId, scroll:dialog.scrollTop, focusId:trigger.dataset.workId});
    else history = [];
    activeId = id; showDialog(nested ? dialogTrigger : trigger);
  }
  dialog.addEventListener('close',()=>{
    if (host.hidden || !host.isConnected || !dialogTrigger) return;
    // The viewport or work records may have changed while the dialog was open.
    const cards = Array.from(summary.querySelectorAll('button'));
    const replacement = cards.find(node => node.dataset.workId === dialogTrigger.dataset.workId);
    const target = [dialogTrigger,replacement,listButton,select,cards[0],heading].find(node => node?.getClientRects().length);
    target?.focus({preventScroll:true});
  });
  select.onchange = () => { scope = select.value; map.clearTrace(); drawSummary(); };
  return {
    render(state, chats, offline, changed, activities) {
      const locale = getLocale(), revision = state.projects?.revision;
      if (previousLocale !== locale) exchange?.render();
      if (!changed && previousProjects === state.projects && previousOffline === offline && previousLocale === locale && previousRevision === revision && previousLinks === state.world?.links) return;
      previousProjects = state.projects; previousOffline = offline; previousLocale = locale; previousRevision = revision; previousLinks = state.world?.links;
      clearTimeout(refreshTimer);
      const next = projectVillageWorkRecords(state,chats,{offline,activities});
      if (next.some(record => record.observedAt && !record.stale)) {
        refreshTimer = setTimeout(() => this.render(state,chats,offline,true,activities), 60_000);
      }
      const key = JSON.stringify([locale, next]);
      if (key === signature) return;
      signature = key; records = next; drawSummary(); if (dialog.open) drawDialog(true);
    },
    setExchangeActive(value) { exchange?.setActive(value); },
    hide() { exchange?.setActive(false); exchange?.close(); map.clearTrace(); clearTimeout(refreshTimer); previousLocale = null; if (dialog.open) dialog.close(); host.hidden = true; },
    markerLayer:map.layer,
    positionMarkers:map.position,
    clearTrace:map.clearTrace,
    open,
  };
}
