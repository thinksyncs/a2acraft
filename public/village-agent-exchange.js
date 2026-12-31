import {getLocale, worldText} from './i18n-world.js';

const pollDelay = 7_000;
const limitedPollDelay = 60_000;
const pollTimeout = 8_000;
const keyOf = row => JSON.stringify([row.peer, row.direction, row.id]);
const node = tag => document.createElement(tag);
export function villageAgentExchangePollDelay(limitedPeers) {
  return Array.isArray(limitedPeers) && limitedPeers.length ? limitedPollDelay : pollDelay;
}
function write(element, text) {
  if (element.textContent !== text) element.textContent = text;
}
function stateLabel(row) {
  if (row.state === 'answered') return worldText('回答済み');
  if (row.state === 'declined') return worldText('辞退');
  if (row.state === 'expired') return worldText('期限切れ');
  if (row.receivedAt != null) return worldText('回答待ち');
  return worldText(row.direction === 'incoming' ? 'この村のエージェントの受領待ち' : '相手の受領確認待ち');
}
function dateText(at) {
  return new Intl.DateTimeFormat(getLocale(), {dateStyle:'medium', timeStyle:'short'}).format(at);
}

export function createVillageAgentExchange(host, header) {
  const entry = node('button');
  entry.type = 'button';
  entry.id = 'village-exchanges';
  entry.hidden = true;
  entry.setAttribute('aria-haspopup', 'dialog');
  const entryLabel = node('span'), entryDetail = node('span'), entryPeer = node('bdi');
  const entryState = node('span'), entryWarning = node('span');
  entryDetail.append(' · ', entryPeer, ' · ', entryState);
  entry.append(entryLabel, entryDetail, entryWarning);
  header.append(entry);

  const dialog = node('dialog');
  dialog.id = 'village-exchange-dialog';
  dialog.className = 'village-work-dialog village-exchange-dialog';
  entry.setAttribute('aria-controls', dialog.id);
  const bar = node('header'), title = node('h2'), close = node('button');
  title.id = 'village-exchange-title';
  dialog.setAttribute('aria-labelledby', title.id);
  close.type = 'button';
  close.onclick = () => dialog.close();
  bar.append(title, close);
  const body = node('div'), picker = node('label'), pickerText = node('span'), select = node('select');
  body.className = 'work-dialog-body';
  picker.append(pickerText, select);
  const detail = node('section'), questionTitle = node('h3'), question = node('p');
  questionTitle.tabIndex = -1;
  question.dir = 'auto';
  const metadata = node('dl');
  function field() {
    const label = node('dt'), value = node('dd');
    metadata.append(label, value);
    return {label, value};
  }
  const direction = field(), peer = field(), status = field(), received = field(), deadline = field();
  peer.value.dir = 'auto';
  status.value.setAttribute('role', 'status');
  const responseTitle = node('h3'), response = node('p');
  response.dir = 'auto';
  const ids = node('details'), idsSummary = node('summary'), idList = node('dl');
  const peerIdLabel = node('dt'), peerId = node('dd'), requestIdLabel = node('dt'), requestId = node('dd');
  peerId.dir = requestId.dir = 'ltr';
  idList.append(peerIdLabel, peerId, requestIdLabel, requestId);
  ids.append(idsSummary, idList);
  detail.append(questionTitle, question, metadata, responseTitle, response, ids);
  const message = node('p');
  message.setAttribute('role', 'status');
  body.append(message, picker, detail);
  dialog.append(bar, body);
  host.append(dialog);

  let rows = [], paired = false, unavailableCount = 0, selected = '', signature;
  let stale = false, active = false, timer, inflight, nextPollDelay = pollDelay;
  function render() {
    const latest = rows[0];
    entry.hidden = !paired && !latest;
    write(entryLabel, worldText('他の村との質問（{count}件）', {count:rows.length}));
    const warning = stale ? worldText('再接続中') : unavailableCount
      ? worldText('同期できない村があります') : '';
    entryDetail.hidden = !latest || Boolean(warning);
    entryWarning.hidden = !warning;
    write(entryWarning, warning ? ' · ' + warning : '');
    if (latest) {
      write(entryPeer, latest.peerName || latest.peer);
      write(entryState, latest.cached ? worldText('最後に確認した記録') : stateLabel(latest));
    }
    if (!dialog.open) return;
    write(title, worldText('他の村との質問'));
    write(close, worldText('閉じる'));
    write(pickerText, worldText('表示する質問'));
    const row = rows.find(item => keyOf(item) === selected) || latest;
    selected = row ? keyOf(row) : '';
    // Preserve the selected option, focus and scroll while a new exchange arrives.
    const options = new Map(Array.from(select.options, option => [option.value, option]));
    rows.forEach((item, index) => {
      const key = keyOf(item), option = options.get(key) || node('option');
      options.delete(key);
      option.value = key;
      option.dir = 'auto';
      const snippet = Array.from(item.question).slice(0, 70).join('');
      write(option, [item.peerName || item.peer, stateLabel(item), snippet].join(' · '));
      if (select.options[index] !== option) select.insertBefore(option, select.options[index] || null);
    });
    for (const option of options.values()) option.remove();
    select.value = selected;
    picker.hidden = rows.length < 2;
    detail.hidden = !row;
    let notice = '';
    if (stale) notice = row ? '更新できません。最後に取得した記録を表示しています。' : '接続できません。再試行中です。';
    else if (row?.cached) notice = '相手の村と同期できません。最後に確認した記録です。';
    else if (unavailableCount) notice = '同期できない村があります。自動で再試行します。';
    else if (!row) notice = '他の村との質問はありません。';
    message.hidden = !notice;
    write(message, notice ? worldText(notice) : '');
    if (!row) return;
    write(questionTitle, worldText('質問'));
    write(question, row.question);
    write(direction.label, worldText('方向'));
    write(direction.value, worldText(row.direction === 'incoming' ? '他の村から自分の村へ' : '自分の村から他の村へ'));
    write(peer.label, worldText('相手の村'));
    write(peer.value, row.peerName || row.peer);
    write(status.label, worldText('状態'));
    write(status.value, stateLabel(row));
    write(received.label, worldText('エージェントの受領日時'));
    received.label.hidden = received.value.hidden = row.receivedAt == null;
    write(received.value, row.receivedAt == null ? '' : dateText(row.receivedAt));
    write(deadline.label, worldText('回答期限'));
    write(deadline.value, dateText(row.expiresAt));
    const hasResponse = Boolean(row.response) && ['answered','declined'].includes(row.state);
    responseTitle.hidden = response.hidden = !hasResponse;
    write(responseTitle, worldText(row.state === 'declined' ? '辞退の理由' : '回答'));
    write(response, hasResponse ? row.response : '');
    write(idsSummary, worldText('識別子を確認'));
    write(peerIdLabel, worldText('相手の村のID'));
    write(peerId, row.peer);
    write(requestIdLabel, worldText('質問ID'));
    write(requestId, row.id);
  }

  entry.onclick = () => {
    selected = rows.length ? keyOf(rows[0]) : '';
    ids.open = false;
    dialog.showModal();
    render();
    (rows.length ? questionTitle : close).focus();
  };
  select.onchange = () => { selected = select.value; ids.open = false; render(); };

  async function refresh() {
    const controller = new AbortController();
    inflight = controller;
    const requestDeadline = setTimeout(() => controller.abort(), pollTimeout);
    try {
      const result = await fetch('/api/agent-exchange', {
        cache:'no-store', credentials:'same-origin', signal:controller.signal, headers:{'X-Chat-UI':'1'},
      });
      if (!result.ok) throw Error('Exchange snapshot unavailable');
      const snapshot = await result.json();
      if (inflight !== controller) return;
      const next = snapshot.requests;
      if (!Array.isArray(next)) throw Error('Invalid exchange snapshot');
      nextPollDelay = villageAgentExchangePollDelay(snapshot.limitedPeers);
      const nextPaired = Array.isArray(snapshot.peers) && snapshot.peers.length > 0;
      const nextUnavailableCount = Array.isArray(snapshot.unavailablePeers) ? snapshot.unavailablePeers.length : 0;
      const nextSignature = JSON.stringify([next, nextPaired, nextUnavailableCount]);
      if (nextSignature !== signature || stale) {
        rows = next;
        paired = nextPaired;
        unavailableCount = nextUnavailableCount;
        signature = nextSignature;
        stale = false;
        render();
      }
    } catch {
      if (inflight === controller && !stale) { stale = true; render(); }
    } finally {
      clearTimeout(requestDeadline);
      if (inflight === controller) { inflight = null; timer = setTimeout(refresh, nextPollDelay); }
    }
  }
  return {
    render,
    setActive(next) {
      if (active === next) return;
      active = next;
      clearTimeout(timer);
      if (inflight) { inflight.abort(); inflight = null; }
      if (active) refresh();
    },
    close() { if (dialog.open) dialog.close(); },
  };
}
