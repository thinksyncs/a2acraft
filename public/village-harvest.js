// A view of existing receipts, never a second ledger. No reads of transcripts,
// files or project workspaces are necessary to paint the village.
import {workshopView} from './village-workshop.js';
import {linkedPullRequest} from './village-work-records.js';

const list = v => Array.isArray(v) ? v : [];
const text = v => typeof v === 'string' ? v.trim() : '';
const version = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const sha = v => typeof v === 'string' && /^[a-f0-9]{40}$/i.test(v);
const when = value => Number.isFinite(value) ? value :
  (typeof value === 'string' && Date.parse(value)) || 0;

export function fileProgress(chat) {
  const permit = Boolean(text(chat?.id) && !chat.project && chat.workMode === 'work' &&
    chat.workPermitFor === chat.id);
  const versions = new Set(list(chat?.workRevisions).filter(version));
  const saved = versions.size > 0;
  const workshop = saved && permit;
  const fresh = Boolean(workshop && chat.status === 'completed' && !chat.error &&
    chat.activity?.id && list(chat.activity.workRevisions).some(id => versions.has(id)));
  const phase = chat?.error || ['failed','cancelled'].includes(chat?.status) ? 'stopped' :
    ['starting','running','stopping'].includes(chat?.status) ? 'busy' : fresh ? 'done' : 'idle';
  return {permit, saved, workshop, fresh, phase};
}

function completedJob(run) {
  const steps = list(run?.stepReceipts ?? run?.steps);
  if (!text(run?.id) || run.status !== 'completed' || !Number.isFinite(run.completedAt) ||
      !steps.length || (run.stepCount != null && run.stepCount !== steps.length) ||
      steps.some(s => s?.status !== 'completed' || !text(s.conversationId))) return;
  return new Set(steps.map(s => s.conversationId)).size > 1 ? 'bridge' : 'field';
}

// Require a specific shared term. Never use prompts, model output or file contents.
const generic = new Set(['conversation','project','untitled','draft','notes','test','demo',
  'chat','work','task','todo','新しい会話','プロジェクト','サンプル','動作確認','作業記録','テスト']);
function connection(rows) {
  const first = new Map();
  for (const row of rows) {
    if (row.kind !== 'shop') continue;
    const tokens = row.title.slice(0,160).normalize('NFKC').toLowerCase()
      .match(/[a-z][a-z0-9+#-]{3,}|[一-龠]{3,}|[ァ-ヶー]{4,}/gu) || [];
    for (const term of new Set(tokens)) {
      if (generic.has(term)) continue;
      const other = first.get(term);
      if (other && other.title !== row.title) return {term, pair:[other, row]};
      first.set(term, row);
    }
  }
}

export function harvest(chats, state = {}) {
  const entries = new Map();
  function add(key, row) {
    if (!entries.has(key) || entries.get(key).at < row.at) entries.set(key,{key,...row});
  }
  for (const c of list(chats)) {
    if (!fileProgress(c).workshop) continue;
    add('file:'+c.id, {kind:'shop', id:c.id, title:text(c.title), owner:text(c.characterName),
      at:when(c.updatedAt), activityId:c.activity?.id, ...workshopView(c)});
  }
  for (const item of list(state.todos?.items)) {
    if (!text(item?.id)) continue;
    for (const run of list(item.runs)) {
      const kind = completedJob(run);
      if (kind) add('job:'+run.id, {kind, id:item.id, title:text(item.title), at:run.completedAt});
    }
  }
  for (const project of list(state.projects?.items)) {
    if (!text(project?.id)) continue;
    for (const job of list(project.jobs)) {
      if (!text(job?.id) || !text(job.repoId)) continue;
      const pr = linkedPullRequest(project, job), gh = pr?.github;
      if (gh?.state !== 'merged' || gh.stale || gh.error || !sha(gh.headSha) || !sha(gh.mergeSha) ||
          !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/.test(pr.url)) continue;
      add('merge:'+pr.url.toLowerCase(), {kind:'light', id:project.id, jobId:job.id,
        title:text(job.title), owner:text(project.name), at:when(gh.mergedAt || gh.updatedAt)});
    }
  }
  const rows = [...entries.values()].sort((a,b) => b.at-a.at || a.key.localeCompare(b.key));
  const counts = {shop:0,field:0,bridge:0,light:0};
  for (const r of rows) counts[r.kind]++;
  return {counts, rows, link:connection(rows)};
}
