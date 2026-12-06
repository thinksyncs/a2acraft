import {readProjectDelivery} from './project-delivery.mjs';
import {githubHelpMessage} from './project-workspaces.mjs';

const oid = /^[a-f\d]{40}$/i;
const slug = /^([\w.-]+)\/([\w.-]+)$/;
const positive = value => Number.isSafeInteger(value) && value > 0;
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const short = (value, max = 160) => typeof value === 'string' ? value.slice(0, max) : '';

// A Cloud task can start from a saved PR head. Bind its resulting PR to that
// specific published job and task, even when the project's default is main.
export function publishedPullSource(project, repo, pr) {
  if (!pr || !repo) throw Error('作業元のPRを確認できません。');
  const job = project.jobs?.find(j => pr.jobId ? j.id === pr.jobId : j.publishUrl === pr.url);
  if (!pr.jobId && !job) return {base:repo.base};
  const binding = job?.cloudImport;
  const task = project.cloudTasks?.find(t => t.id === binding?.taskId && t.repoId === repo.id);
  if (job?.kind !== 'cloud-verify' || job.status !== 'done' || !/^cloud-[0-9a-f]{32}$/.test(job.id) ||
      job.publishUrl !== pr.url || job.repoId !== repo.id || !task?.providerId ||
      task.providerId !== binding.providerId || task.repository?.toLowerCase() !== repo.github?.toLowerCase() ||
      task.repository !== binding.repository || !task.branch || task.branch !== binding.branch ||
      task.revision !== binding.revision || job.branch !== `village/${project.id.slice(0,8)}/${job.id}`) {
    throw Error('公開済みのCloud作業とPRの対象が一致しません。');
  }
  return {base:binding.branch, head:job.branch, cloudJob:job};
}

export function storedPullTarget(project, repoId, number) {
  const repo = project.repositories.find(item => item.id === repoId);
  const repository = repo?.github;
  if (!positive(number) || !repository || !slug.test(repository) || repository.split('/').some(part => part === '.' || part === '..')) {
    throw Error('このprojectのGitHub repoとPR番号を確認してください。');
  }
  const remote = (repo.remote || repo.source || '').replace(/\/$/, '').replace(/\.git$/i, '').toLowerCase();
  const base = 'https://github.com/' + repository.toLowerCase();
  const pr = project.pullRequests?.find(item => item.repoId === repoId && item.url?.toLowerCase() === base + '/pull/' + number);
  if (!pr || remote !== base) throw Error('この作業から作成されたPRを選んでください。');
  return {repo, repository, number, pr, ...publishedPullSource(project,repo,pr)};
}

const query = `query VillagePullStatus($owner:String!, $repo:String!, $number:Int!) {
  repository(owner:$owner,name:$repo) {
    nameWithOwner viewerPermission
    pullRequest(number:$number) {
      number state isDraft headRefOid headRefName baseRefName headRepository { nameWithOwner }
      mergeStateStatus mergedAt updatedAt mergeCommit { oid }
      commits(last:1) { nodes { commit { oid statusCheckRollup {
        state contexts(first:60) { totalCount nodes {
          __typename
          ... on CheckRun { name status conclusion detailsUrl startedAt completedAt }
          ... on StatusContext { context state targetUrl createdAt }
        } }
      } } } }
    }
  }
}`;

function checkStatus(state) {
  if (state === 'SUCCESS') return 'success';
  if (['FAILURE','ERROR','TIMED_OUT','CANCELLED','ACTION_REQUIRED','STARTUP_FAILURE','STALE'].includes(state)) return 'failure';
  if (['QUEUED','IN_PROGRESS','EXPECTED','PENDING','WAITING','REQUESTED'].includes(state)) return 'pending';
  return ['NEUTRAL','SKIPPED'].includes(state) ? 'skipped' : 'unknown';
}
function checkUrl(value, target) {
  if (typeof value === 'string' && value.length < 2000) {
    try {
      const u = new URL(value);
      if (u.origin === 'https://github.com' && !u.username && !u.password && u.pathname.toLowerCase().startsWith('/' + target.repository.toLowerCase() + '/')) return u.href;
    } catch {}
  }
  return target.pr.url + '/checks';
}
function checkSummary(pull, target) {
  const commit = pull.commits?.nodes?.[0]?.commit;
  const rollup = commit?.oid === pull.headRefOid ? commit.statusCheckRollup : null;
  const checks = (rollup?.contexts?.nodes || []).filter(Boolean).map(row => ({
    name:short(row.name || row.context), status:checkStatus(row.conclusion || row.status || row.state),
    url:checkUrl(row.detailsUrl || row.targetUrl, target), updatedAt:time(row.completedAt || row.startedAt || row.createdAt)
  }));
  // The aggregate covers all contexts, even when the bounded detail list is truncated.
  let status = checkStatus(rollup?.state);
  if (status === 'success' && !checks.some(check => check.status === 'success')) status = 'unknown';
  return {status, checks, totalCount:rollup?.contexts?.totalCount || 0};
}

function mergeBlock(pull, target, viewerPermission, headRepo, ciStatus) {
  if (pull.state !== 'OPEN') return 'closed';
  if (pull.isDraft !== false) return 'draft';
  if (!['WRITE','MAINTAIN','ADMIN'].includes(viewerPermission)) return 'read-only';
  if (headRepo.toLowerCase() !== target.repository.toLowerCase() || pull.baseRefName !== (target.base ?? target.repo.base) ||
      (target.head && target.head !== pull.headRefName)) return 'target';
  if (ciStatus !== 'success') return 'checks';
  return ['CLEAN','HAS_HOOKS'].includes(pull.mergeStateStatus) ? null : 'rules';
}

export function normalizePull(result, target, now) {
  const repository = result?.data?.repository, pull = repository?.pullRequest;
  if (!pull || result.errors?.length || repository.nameWithOwner?.toLowerCase() !== target.repository.toLowerCase() ||
      pull.number !== target.number || !oid.test(pull.headRefOid || '') || !['OPEN','CLOSED','MERGED'].includes(pull.state)) {
    throw Error('対象PRの現在の状態をGitHubで確認できません。');
  }
  const ci = checkSummary(pull, target);
  const headRepository = short(pull.headRepository?.nameWithOwner, 160);
  const block = mergeBlock(pull, target, repository.viewerPermission, headRepository, ci.status);
  return {number:pull.number, headSha:pull.headRefOid, headRef:short(pull.headRefName, 255), headRepository,
    baseRef:short(pull.baseRefName, 255), state:pull.state.toLowerCase(), draft:Boolean(pull.isDraft), canMerge:block === null, mergeBlock:block,
    mergeSha:pull.state === 'MERGED' && oid.test(pull.mergeCommit?.oid || '') ? pull.mergeCommit.oid : null,
    mergedAt:time(pull.mergedAt), updatedAt:time(pull.updatedAt), fetchedAt:now, attemptedAt:now, stale:false, error:null, ci};
}

function providerError(error) {
  const help=githubHelpMessage(error);
  if(help)return help;
  const text = error?.message || '';
  if (/\bENOENT\b/i.test(text)) return 'GitHub CLIを起動できません。インストール先とこのアプリの接続設定を確認してください。';
  if (/\b(401|403)\b|not logged|not accessible|authentication|auth login/i.test(text)) return 'GitHubの接続またはこのrepoの権限を確認してください。';
  if (/\b404\b|not found|could not resolve/i.test(text)) return '現在の接続から対象PRを確認できません。';
  return 'GitHubから最新の結果を取得できませんでした。接続を確認して再取得してください。';
}

async function fetchPull(service, project, target, includeDelivery) {
  const [owner, repo] = target.repository.split('/');
  const run = args => service.workspaces.githubApi(project.id, args, service.githubAbort.signal);
  const result = await run(['graphql','-f','query=' + query,'-f','owner=' + owner,'-f','repo=' + repo,'-F','number=' + target.number]);
  const observation = normalizePull(result, target, Date.now());
  if (includeDelivery) {
    observation.delivery = await readProjectDelivery({repository:target.repository, headSha:observation.headSha, mergeSha:observation.mergeSha}, endpoint => run([endpoint]));
  }
  return observation;
}

function summarizeHistory(observation) {
  const {number, headSha, state, ci, mergeSha, mergedAt, fetchedAt, attemptedAt, stale, error, delivery} = observation;
  return {number, headSha, state, mergeSha, mergedAt, fetchedAt, attemptedAt, stale, error, ...(delivery && {delivery}),
    ci:{status:ci?.status || 'unknown', checks:ci?.checks?.filter(check => check.status === 'failure').slice(0,10) || []}};
}
function deliveryFacts(delivery) {
  // A successful poll with the same facts only advances the observation time.
  return delivery && [delivery.evidence,delivery.latestRelease,delivery.unavailable];
}
function changedEvidence(a,b) {
  return a.headSha !== b.headSha || a.state !== b.state || a.mergeSha !== b.mergeSha || a.ci?.status !== b.ci?.status ||
    a.stale !== b.stale || a.error !== b.error || JSON.stringify(a.ci?.checks) !== JSON.stringify(b.ci?.checks) ||
    JSON.stringify(deliveryFacts(a.delivery)) !== JSON.stringify(deliveryFacts(b.delivery));
}

export async function observePull(service, {id,repoId,number,includeDelivery = true}) {
  const project = service.find(id), target = storedPullTarget(project,repoId,number);
  let observation, error;
  try { observation = await fetchPull(service,project,target,includeDelivery); }
  catch (failure) { error = providerError(failure); }
  return service.mutate(value => {
    const {pr} = storedPullTarget(service.find(id,value),repoId,number);
    const previous = pr.github;
    const next = observation || {...previous,number,ci:previous?.ci || {status:'unknown', checks:[]},
      canMerge:false,stale:true,attemptedAt:Date.now(),error};
    if (previous?.delivery && !next.delivery && previous.headSha === next.headSha && previous.mergeSha === next.mergeSha) next.delivery = previous.delivery;
    if (previous && changedEvidence(previous,next)) pr.githubHistory = [...(pr.githubHistory || []), summarizeHistory(previous)].slice(-20);
    pr.github = next;
    if (next.state === 'merged' && !next.stale && pr.mergeAttempt?.headSha === next.headSha) pr.mergeAttempt.status = 'confirmed';
    return next;
  });
}

export async function mergeStoredPull(service, input) {
  const {id,repoId,number,headSha} = input;
  const project = service.find(id), target = storedPullTarget(project,repoId,number);
  const previous = target.pr.github;
  if (typeof headSha !== 'string' || !oid.test(headSha) || previous?.headSha !== headSha) {
    throw Error('表示したPRのコミットが一致しません。最新の差分を確認してください。');
  }
  const observe = () => observePull(service,{id,repoId,number,includeDelivery:false});
  const current = await observe();
  if (current.stale) throw Error(current.error);
  if (current.headSha !== headSha) throw Error('PRのコミットが更新されました。新しい差分とCIを確認してください。');
  if (current.state === 'merged') return;
  if (!previous.canMerge || previous.stale || !current.canMerge) throw Error('このPRをマージできる状態か、CI・対象ブランチ・GitHubの権限を再確認してください。');
  await service.mutate(value => {
    const {pr} = storedPullTarget(service.find(id,value),repoId,number);
    pr.mergeAttempt = {headSha,requestedAt:Date.now(),status:'requested'};
  });
  // The provider checks this SHA atomically. After an interrupted request, read
  // the actual PR before reporting success or accepting an explicit retry.
  let mergeError;
  try {
    await service.workspaces.githubApi(id,['--method','PUT',`repos/${target.repository}/pulls/${number}/merge`,'-f','sha=' + headSha,'-f','merge_method=merge'],service.githubAbort.signal);
  } catch (error) { mergeError = error; }
  const verified = await observe();
  if (!verified.stale && verified.state === 'merged' && verified.headSha === headSha) return;
  const reason = verified.stale ? verified.error : mergeError ? providerError(mergeError) : 'GitHubでマージ完了を確認できません。最新の状態を取得してください。';
  await service.mutate(value => {
    const {pr} = storedPullTarget(service.find(id,value),repoId,number);
    if (pr.mergeAttempt?.headSha === headSha) pr.mergeAttempt.status = verified.stale ? 'unknown' : 'unconfirmed';
  });
  throw Error(reason);
}
