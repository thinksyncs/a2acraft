import {worldText} from './i18n-world.js';

export function createRoadworksNotice(onClick, residentName) {
  const button = document.createElement('button');
  button.id = 'village-roadworks';
  button.type = 'button';
  button.hidden = true;
  button.setAttribute('aria-controls', 'village-canvas');
  button.setAttribute('aria-live', 'off');
  button.onclick = onClick;
  let previousTarget = '';

  function show(view, focused, blocked) {
    const item = focused || view.active || view.lastCompleted;
    const hidden = blocked || !item;
    if (button.hidden !== hidden) button.hidden = hidden;
    if (hidden) return;
    const kind = item.kind || 'complete';
    const percent = value => Math.min(99, Math.floor(value * 100));
    const progress = kind === 'complete' ? 100 : percent(item.progress);
    const status = kind === 'bridge' ? worldText('架橋中 {percent}%', {percent:percent(item.phaseProgress)})
      : kind === 'road' ? worldText('道路工事 {percent}%', {percent:progress}) : worldText('開通');
    const action = focused ? worldText('地図に戻る') : worldText('現場を見る');
    const label = status + ' · ' + action;
    if (label !== button.textContent) button.textContent = label;
    const from = residentName(item.from), to = residentName(item.to);
    const route = from && to ? worldText('「{from}」と「{to}」を結ぶ道', {from,to}) : '';
    if (button.title !== route) {
      button.title = route;
      button.setAttribute('aria-description', route);
    }
    const target = [item.roadId,kind,progress,Boolean(focused)].join('|');
    if (target !== previousTarget) {
      button.dataset.kind = kind;
      button.dataset.roadId = item.roadId;
      button.dataset.progress = String(progress);
      button.setAttribute('aria-pressed', String(Boolean(focused)));
      previousTarget = target;
    }
  }
  return {button,show};
}
