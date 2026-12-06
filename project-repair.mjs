import path from 'node:path';
import {realpath} from 'node:fs/promises';
import {publishedPullSource} from './project-github.mjs';
import {normalizedRepositoryRemote} from './project-workspaces.mjs';

const fullSha = /^[a-f0-9]{40}$/;

function managedTarget(service, project, repoId, number, headSha) {
  const repo = project.repositories.find(item => item.id === repoId);
  const url = `https://github.com/${repo?.github}/pull/${number}`;
  const pr = project.pullRequests.find(item => item.repoId === repoId && item.url === url);
  const source = publishedPullSource(project,repo,pr);
  const verified = source.cloudJob || project.jobs.find(job => job.id === `verify-${repoId}` && job.status === 'done');
  const expectedBranch = source.head || `village/${project.id.slice(0, 8)}/verify-${repoId}`;
  const github = pr?.github;
  if (!repo?.github || !pr || verified?.branch !== expectedBranch || !verified.workspace ||
      github?.state !== 'open' || github.stale || github.headSha !== headSha ||
      github.headRef !== expectedBranch || github.baseRef !== source.base ||
      github.headRepository?.toLowerCase() !== repo.github.toLowerCase() || github.ci?.status !== 'failure') {
    throw Error('この変更でCIが失敗した、開いたままの作業用PRを確認してください。');
  }
  const subpath = source.cloudJob ? ['cloud-import', verified.id, 'checkout'] : ['work', verified.id];
  const workspace = path.join(service.workspaces.directory(project.id), ...subpath);
  if (workspace !== verified.workspace) throw Error('専用の作業フォルダを確認できません。');
  return {repo, verified, github, workspace, subpath, branch: expectedBranch, baseRef:source.base};
}

export async function queueProjectRepair(service, {id, repoId, number, headSha}) {
  if (!Number.isSafeInteger(number) || number < 1 || !fullSha.test(headSha)) throw Error('修正するPRとコミットを選び直してください。');
  const repairId = `fix-${repoId}-${number}-${headSha}`;
  const alreadyQueued = job => job.kind === 'repair' && job.repoId === repoId && job.repairPR === number && job.expectedHead === headSha;
  if (service.find(id).jobs.some(alreadyQueued)) return service.public();
  await service.refreshPullRequest({id, repoId, number, includeDelivery: false});
  const target = managedTarget(service, service.find(id), repoId, number, headSha);
  const git = (...args) => service.workspaces.git(target.workspace, args);
  const projectRoot = await realpath(service.workspaces.directory(id));
  const checkout = await realpath(target.workspace);
  if (checkout !== path.join(projectRoot, ...target.subpath) || checkout !== await realpath(await git('rev-parse', '--show-toplevel')) ||
      await git('branch', '--show-current') !== target.branch || await git('rev-parse', 'HEAD') !== headSha ||
      await git('status', '--porcelain')) throw Error('ローカルの作業内容とPRが一致しません。同期状態を確認してください。');
  await service.mutate(value => {
    const project = service.find(id, value);
    if (project.jobs.some(alreadyQueued)) return;
    const {verified, github, workspace, branch, baseRef} = managedTarget(service, project, repoId, number, headSha);
    if (project.jobs.length > 48 || project.jobs.some(job => job.repoId === repoId && job.repairPR && job.status !== 'done')) {
      throw Error('このrepoには未完了の修正があるか、工程の保存上限に達しました。');
    }
    const failed = github.ci.checks.filter(check => check.status === 'failure').map(check => check.name).slice(0, 12).join('、');
    const base = {repoId, workspace, repairCheckout:checkout, branch, baseRef,
      ...(project.executionEnvironment === 'cloud' && verified.kind === 'cloud-verify' ? {cloudRepair:true, localRepairAllowed:true} : {}),
      repairPR: number, expectedHead: headSha, status: 'queued', attempt: 0, answers: []};
    project.jobs.push({...base, id: repairId, kind: 'repair', title: `PR #${number} のCI修正`, role: 'CI修正担当',
      task: `PR #${number} (${headSha}) の失敗した検査を調べ、原因を修正し、同じ検査を実行してください。観測した検査名: ${failed}`,
      criteria: '失敗の原因を修正し、対応するテストの成功を確認する。', dependencies: [verified.id]},
      {...base, id: `push-${repairId}`, kind: 'push-repair', title: `PR #${number} の更新`, dependencies: [repairId]});
    project.updatedAt = Date.now();
    project.status = project.paused ? 'paused' : 'queued';
  });
  service.kick();
  return service.public();
}

export async function checkRepairWorkspace(workspaces, job, signal, requireClean = false) {
  const git = (...args) => workspaces.git(job.workspace, args, {signal});
  const physical = await realpath(job.workspace);
  if ((job.repairCheckout && physical !== job.repairCheckout) || physical !== await realpath(await git('rev-parse', '--show-toplevel')) ||
      await git('branch', '--show-current') !== job.branch || await git('rev-parse', 'HEAD') !== job.expectedHead ||
      (requireClean && await git('status', '--porcelain'))) throw Error('作業用ブランチに別の変更があります。状態を確認してください。');
}

export async function pushProjectRepair(workspaces, projectId, repo, job, commit, signal) {
  if (!fullSha.test(commit) || !fullSha.test(job.expectedHead) || !repo.github) throw Error('更新元のコミットが不明です。');
  const remote = normalizedRepositoryRemote(repo.remote);
  if (remote !== `https://github.com/${repo.github}.git`) throw Error('PRの送信先が変わっています。');
  const ref = `refs/heads/${job.branch}`;
  const git = (...args) => workspaces.git(job.workspace, args, {signal});
  if ((job.repairCheckout && await realpath(job.workspace) !== job.repairCheckout) || await git('branch', '--show-current') !== job.branch || await git('rev-parse', 'HEAD') !== commit) throw Error('作業ブランチが変わりました。');
  await git('merge-base', '--is-ancestor', job.expectedHead, commit);
  const pull = await workspaces.githubApi(projectId, [`repos/${repo.github}/pulls/${job.repairPR}`], signal);
  if (pull.number !== job.repairPR || pull.head?.repo?.full_name?.toLowerCase() !== repo.github.toLowerCase() ||
      pull.head.ref !== job.branch || pull.base?.repo?.full_name?.toLowerCase() !== repo.github.toLowerCase() ||
      pull.base.ref !== (job.baseRef ?? repo.base)) throw Error('GitHubのPRの対象が変わりました。');
  if (pull.merged && pull.head.sha === commit) return;
  if (pull.state !== 'open' || ![job.expectedHead, commit].includes(pull.head.sha)) throw Error('PRが別の変更で更新されたか、終了しました。');
  const head = (await git('ls-remote', '--heads', remote, ref)).split(/\s/)[0];
  if (head === commit) return;
  if (head !== job.expectedHead) throw Error('PRが別の変更で更新されました。現在のコミットを確認してください。');
  await git('push', `--force-with-lease=${ref}:${job.expectedHead}`, remote, `${commit}:${ref}`);
}
