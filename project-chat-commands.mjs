import {commandProjectId, projectChatInstruction, projectChatTarget} from './public/project-chat-command.js';
import {publishedPullSource} from './project-github.mjs';
import {queueProjectRepair} from './project-repair.mjs';

const running = new WeakMap();
const targetFields = ['projectId','repoId','number','headSha','repository','base'];
const sameTarget = (a,b) => a && b && targetFields.every(field => a[field] === b[field]);

function progressSummary(project, word) {
  const counts = {done:0, blocked:0, running:0, waiting:0};
  for (const job of project.jobs) {
    const group = job.status === 'done' ? 'done' : job.status === 'blocked' ? 'blocked' : ['preparing','running','stopping'].includes(job.status) ? 'running' : 'waiting';
    counts[group]++;
  }
  const messages = [word(`${project.name}：作業中 ${counts.running}、要対応 ${counts.blocked}、待機 ${counts.waiting}、完了 ${counts.done}。`, `${project.name}: ${counts.running} running, ${counts.blocked} need attention, ${counts.waiting} waiting, ${counts.done} completed.`)];
  for (const task of project.cloudTasks || []) messages.push(`Codex Cloud · ${task.title} · ${task.status}`);
  for (const pr of project.pullRequests || []) {
    const g = pr.github;
    if (!g?.headSha) { messages.push(`${pr.url} · `+word('未確認','unverified')); continue; }
    const stamp = new Date(g.fetchedAt || NaN), known = Number.isFinite(stamp.getTime());
    const stale = g.stale || g.error || !known || Date.now() - stamp.getTime() > 300000;
    messages.push(`${pr.url} · ${g.headSha.slice(0,8)} · ${g.state} · CI ${g.ci?.status || 'unknown'} · ${known ? stamp.toISOString() : word('時刻未取得','time unknown')}${stale ? ' · '+word('更新不明','update unavailable') : ''}`);
  }
  return messages.join('\n');
}

async function executeCommand(service, chat, input, links) {
  const projectId = commandProjectId(chat,links), instruction = projectChatInstruction(input.text);
  if (!projectId || !instruction) throw Error('プロジェクトの会話と指示を確認してください。');
  const project = service.find(projectId), key = `project-command:${input.requestId}`;
  const previous = chat.messages.find(message => message.id === key);
  const word = (ja,en) => input.locale === 'en' ? en : ja;
  const invalid = () => Error(word('対象が未確認、または変更されました。村の作業記録でPRと現在のコミットを確認してください。','Select the PR in the village and check its current revision.'));
  if (previous && (previous.role !== 'user' || previous.text !== input.text)) throw invalid();
  let scope = previous?.projectInstruction;
  if (previous) {
    // Legacy completed commands may be acknowledged. A pending legacy request
    // has no durable target, so it can never authorize a new external action.
    if (!scope && chat.messages.some(message => message.id === key+'-result')) return;
    if (!scope || scope.projectId !== projectId || scope.action !== instruction.action || (input.target && !sameTarget(scope,input.target))) throw invalid();
  } else {
    const target = projectChatTarget(project,instruction);
    if (instruction.action === 'status' ? Boolean(input.target) : !sameTarget(target,input.target)) throw invalid();
    scope = {projectId, action:instruction.action, ...target};
    await service.record({conversationId:chat.id, id:key, role:'user', text:input.text, projectInstruction:scope});
  }
  if (chat.messages.some(message => message.id === key+'-result')) return;
  let message;
  if (scope.action === 'status') message = progressSummary(project,word);
  else {
    const repo = project.repositories.find(item => item.id === scope.repoId);
    const pr = project.pullRequests.find(item=>item.repoId===scope.repoId && item.url===`https://github.com/${scope.repository}/pull/${scope.number}`);
    if (!repo || repo.github !== scope.repository || !pr) throw invalid();
    const source = publishedPullSource(project,repo,pr);
    if (source.base && source.base !== scope.base) throw invalid();
    if (scope.action === 'merge') {
      // mergePullRequest always re-reads GitHub, including when an earlier
      // process merged this exact head but failed to persist its chat reply.
      await service.mergePullRequest({id:scope.projectId,...scope});
      message = word('マージを確認しました。','Merge verified.');
    } else {
      await queueProjectRepair(service,{id:scope.projectId,...scope});
      message = source.cloudJob ? word('この端末でCIを修正してPRを更新する工程を追加しました。','Queued CI repair on this device and an update to the PR.') :
        word('CIの修正を工程に追加しました。','CI repair was added to the work queue.');
    }
    message += ` ${scope.repository} #${scope.number} · ${scope.headSha}`;
  }
  await service.record({conversationId:chat.id,id:key+'-result',role:'assistant',text:message,projectInstruction:scope});
}

export async function handleProjectChatCommand(service, chat, input, links = {}) {
  if (!chat || !commandProjectId(chat,links) || typeof input?.requestId !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(input.requestId)) throw Error('プロジェクトの会話を確認してください。');
  let tasks = running.get(chat);
  if (!tasks) { tasks = new Map(); running.set(chat,tasks); }
  const target = input.target;
  const fingerprint = JSON.stringify([commandProjectId(chat,links),input.text,...targetFields.map(field => target?.[field])]);
  const active = tasks.get(input.requestId);
  if (active) {
    if (fingerprint !== active.fingerprint) throw Error('送信内容または対象が変わっています。');
    return active.task;
  }
  const task = Promise.resolve().then(() => executeCommand(service,chat,input,links)).finally(() => tasks.delete(input.requestId));
  tasks.set(input.requestId,{fingerprint,task});
  return task;
}
