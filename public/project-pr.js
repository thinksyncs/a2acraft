import {projectText as t} from './i18n-projects.js';
import {projectLink,writeProjectIssue} from './project-link.js';
import {node, button} from './world-room.js';

const prUrl = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)\/?$/i;
const freshFor = 5 * 60 * 1000;

function identity(project, pr) {
  const match = prUrl.exec(pr.url || '');
  const repo = project.repositories.find(item => item.id === pr.repoId);
  return match && repo?.github?.toLowerCase() === match[1].toLowerCase()
    ? {id: project.id, repoId: repo.id, number: Number(match[2])} : null;
}
function timestamp(value) { return typeof value === 'number' ? value : Date.parse(value) || 0; }

// Refresh one known PR per tick while the user is looking at their village.
// Older deployments remain available on demand without polling them indefinitely.
export function observeProjectPullRequests({api, getProjects, visible, onState}) {
  const attempts = new Map();
  let busy = false;
  async function tick() {
    if (busy || document.hidden || !visible()) return;
    const now = Date.now();
    const candidates = [];
    for (const project of getProjects()) for (const pr of project.pullRequests || []) {
      const target = identity(project, pr);
      if (!target) continue;
      const snapshot = pr.github;
      if (snapshot?.state === 'closed' || (snapshot?.state === 'merged' && now - timestamp(snapshot.mergedAt) > 86400000)) continue;
      const last = Math.max(timestamp(snapshot?.attemptedAt), attempts.get(pr.url) || 0);
      if (now - last >= 90000) candidates.push({target, url: pr.url, last, includeDelivery: now - timestamp(snapshot?.delivery?.observedAt) >= 600000});
    }
    const next = candidates.sort((a,b) => a.last - b.last)[0];
    if (!next) return;
    attempts.set(next.url, now);
    busy = true;
    try { onState(await api('projects/pr/refresh', {...next.target,includeDelivery:next.includeDelivery})); }
    catch { /* A failed connection leaves the previous observation on screen. */ }
    finally { busy = false; }
  }
  const timer = setInterval(tick, 20000);
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('pagehide', () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); }, {once:true});
  return tick;
}

export function projectPullRequests({api, demo, onState, render, notify}) {
  const pending = new Set();
  return (project, pr) => {
    const match = prUrl.exec(pr.url || '');
    if (!match) return null;
    const card = node('article', undefined, 'project-job project-pull-request');
    card.append(projectLink(`${match[1]} #${match[2]}`, pr.url, 'project-pr', notify));
    const target = identity(project, pr);
    if (demo || !target) return card;
    const snap = pr.github;
    const stale = snap && (snap.stale || Date.now() - timestamp(snap.fetchedAt) > freshFor);
    if (snap?.headSha) {
      const code = node('code', snap.headSha.slice(0, 8));
      code.title = snap.headSha;
      card.append(node('span', `${snap.headRef} → ${snap.baseRef}`), code);
      const stages = {success:'CI成功', failure:'CI失敗', pending:'CI実行中', unknown:'CI未確認'};
      const state = snap.state === 'merged' ? 'マージ済み' : snap.state === 'closed' ? '終了' : 'PR受付中';
      const date = timestamp(snap.fetchedAt);
      card.append(node('p', [stale ? t('更新不明') : '', t(state), t(stages[snap.ci?.status] || 'CI未確認'), date ? new Date(date).toLocaleString() : ''].filter(Boolean).join(' · ')));
      const checks = snap.ci?.checks || [];
      if (checks.length) {
        const details = node('details'); details.append(node('summary', t('検査の記録')));
        const list = node('ul');
        for (const check of checks) {
          const item = node('li');
          const label = `${check.name} · ${t(stages[check.status] || 'CI未確認')}`;
          if (check.url && /^https:\/\/github\.com\//i.test(check.url)) item.append(projectLink(label, check.url, '', notify));
          else item.textContent = label;
          list.append(item);
        }
        details.append(list);card.append(details);
      }
    }
    if (!stale && snap?.state === 'open' && snap.mergeBlock) {
      const reasons = {
        'read-only':'読み取り専用です。マージにはこのリポジトリへの書き込み権限が必要です。',
        draft:'ドラフトPRです。レビュー可能にしてからマージできます。',
        target:'PRの対象がこの地区で選んだリポジトリまたはブランチと異なります。',
        rules:'このPRには未解決のレビューまたはマージ条件があります。',
      };
      if (reasons[snap.mergeBlock]) card.append(node('p',t(reasons[snap.mergeBlock])));
    }
    if (snap?.error) card.append(writeProjectIssue(node('p'),snap.error));
    const actions = node('div', undefined, 'project-actions');
    function action(type, title) {
      const control = button(title, async () => {
        if (pending.has(pr.url)) return;
        pending.add(pr.url);
        actions.querySelectorAll('button').forEach(el => el.disabled = true);
        try {
          const args = type === 'refresh' ? target : {...target, headSha: snap.headSha};
          onState(await api(`projects/pr/${type}`, args));
        } catch (error) { notify(error.message); }
        finally {
          pending.delete(pr.url);
          actions.querySelectorAll('button').forEach(el => el.disabled = false);
          render();
        }
      });
      control.dataset.prAction = type;
      control.disabled = pending.has(pr.url);
      actions.append(control);
    }
    action('refresh', t('GitHubの状態を確認'));
    if (!stale && snap?.canMerge && snap.state === 'open') action('merge', t('PR #{number} を {base} にマージ', {number:target.number, base:snap.baseRef}));
    const fixing = project.jobs.some(job => job.repairPR === target.number && job.repoId === pr.repoId && job.expectedHead === snap?.headSha);
    if (!fixing && !stale && snap?.ci?.status === 'failure' && snap.state === 'open') action('repair', t(project.executionEnvironment === 'cloud' ? 'この端末でCIを修正してPRを更新' : 'CIを修正してPRを更新'));
    card.append(actions);
    return card;
  };
}
