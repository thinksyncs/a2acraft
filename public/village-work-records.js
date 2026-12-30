import {getLocale} from './i18n.js';
import {agentRoleLabel, villageDelegation} from './village-delegates.js';
import {mapTranscriptText} from './world-dialogue.js';
import {conversationProjectId, messageAnchor} from './conversation-history.js';
import {questHandoff} from './village-work-handoff.js';
import {projectVillageActivities} from './village-activity.js';

const words = (ja, en) => getLocale() === 'en' ? en : ja;
const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === 'string' ? value.trim() : '';
const activeChatStates = new Set(['starting', 'running', 'stopping']);
const maxObservationAge = 5 * 60 * 1000;
const priority = {attention: 0, unknown: 1, running: 2, queued: 3, completed: 4};

function time(value) {
  if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 8640000000000000) return value;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return null;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? instant : null;
}
function latest(...values) {
  const times = values.map(time).filter(value => value !== null);
  return times.length ? Math.max(...times) : null;
}
function webLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
function evidence(label, detail, url = null, at = null) {
  return {label, detail: text(detail), url: webLink(url), at: time(at)};
}
function setStage(record, status, ja, en, nextJa, nextEn) {
  record.status = status;
  record.stage = words(ja, en);
  record.nextAction = words(nextJa, nextEn);
}
function recordedNextAction(note) {
  // Quote the explicitly marked handoff, including any conditions that follow it.
  // An unlabelled failure message remains evidence in the detail view.
  return text(note).match(/(?:^|[。！？.!?]\s*|\n\s*)((?:次は|次の(?:操作|手順|作業)[：:]|next(?: steps?)?[:,])\s*\S[\s\S]*)$/iu)?.[1];
}
function unavailable(record) {
  record.stale = true;
  record.needsDecision = false;
  setStage(record, 'unknown', '更新不明', 'Update unavailable', '接続を確認して更新する', 'Check the connection and refresh');
}

const sourceLabels = {
  actions: ['ワークフローの実行ログ', 'Workflow run log'], ux: ['UX試験の計測・画像ファイル', 'UX measurements and screenshots'], 'web-test': ['公開サイトの操作試験', 'Live website test'], deployment: ['デプロイ', 'Deployment'],
  release: ['リリース', 'Release'], asset: ['配布物', 'Release asset'], download: ['ダウンロードと照合', 'Verified download'], signature: ['署名', 'Code signature'],
  notarization: ['公証', 'Notarization'], installation: ['インストール確認', 'Installation test'],
  'candidate-signature': ['配布候補の署名', 'Candidate code signature'],
  'candidate-notarization': ['配布候補の公証', 'Candidate notarization'],
};
const resultLabels = {
  success: ['成功', 'Passed'], failure: ['失敗', 'Failed'], running: ['実行中', 'Running'],
  pending: ['待機・実行中', 'Pending'], skipped: ['スキップ', 'Skipped'], unknown: ['未確認', 'Unverified'],
};
function resultLabel(status) { return words(...(Object.hasOwn(resultLabels, status) ? resultLabels[status] : resultLabels.unknown)); }

function belongsToPull(item, snapshot) {
  return item && Object.hasOwn(sourceLabels,item.kind) && item.sha &&
    (item.sha === snapshot.headSha || (snapshot.state === 'merged' && item.sha === snapshot.mergeSha));
}
function deliveryDetail(item) {
  // An uploaded UX file can describe a partial/failed run. Link the actual
  // artifact without inferring its contents or verdict from its existence.
  return [item.kind === 'ux' ? '' : resultLabel(item.status), text(item.label), text(item.detail), item.sha].filter(Boolean).join(' · ');
}
function deliveryIdentity(item) {
  return JSON.stringify([item.sha, item.kind, item.status, item.label, item.detail, item.url]);
}

function cloudRecord(project, task, offline, now) {
  const record = {
    id: `cloud:${project.id}:${task.id}`, projectId: project.id, projectName: text(project.name), cloudTaskId: task.id,
    jobId: null, repoId: text(task.repoId) || null, eventId: null, conversationId: null, repository: text(task.repository) || null,
    branch: text(task.branch) || null, title: text(task.title) || words('Cloudの依頼', 'Cloud task'), request: text(task.title),
    owner: text(task.environmentId) || 'Codex Cloud', updatedAt: latest(task.updatedAt, task.createdAt),
    observedAt: time(task.checkedAt), stale: false, evidence: [],
  };
  if (task.providerId && task.status === 'completed') {
    setStage(record, 'completed', 'Cloud作業完了', 'Cloud task complete', 'Cloudの実行結果を確認する', 'Review the Cloud task');
  } else if (task.status === 'failed') {
    setStage(record, 'attention', 'Cloud作業失敗', 'Cloud task failed', 'Cloudのエラーを確認する', 'Review the Cloud error');
  } else if (task.providerId && task.status === 'running') {
    setStage(record, 'running', 'Cloudで実行中', 'Running in Cloud', 'Cloudの経過を確認する', 'Review Cloud progress');
  } else if (task.status === 'submitting' || (task.providerId && task.status === 'queued')) {
    setStage(record, 'queued', 'Cloudへの依頼待ち', 'Cloud task pending', 'Cloudの受付状態を確認する', 'Check whether Cloud accepted the request');
  } else {
    setStage(record, 'unknown', 'Cloudの結果未確認', 'Cloud outcome unverified', 'Cloudの記録を確認する', 'Review the Cloud task');
  }
  record.evidence.push(evidence(words('依頼した環境', 'Requested environment'),
    [task.environmentId, task.repository, task.branch, task.revision].filter(Boolean).join(' · '), null, task.createdAt));
  if (task.providerId) record.evidence.push(evidence(words('Cloudの実行記録', 'Cloud execution'), String(task.providerId), task.url, task.checkedAt));
  if (text(task.error)) record.evidence.push(evidence(words('エラー', 'Error'), task.error, null, task.checkedAt));
  if (['running', 'queued'].includes(record.status) && (offline || now - (record.observedAt ?? record.updatedAt ?? now) > maxObservationAge)) unavailable(record);
  return record;
}
function addPullRequest(record, pr, offline, now) {
  const gh = pr.github;
  record.prUrl = webLink(pr.url);
  record.github = gh || null;
  record.evidence.push(evidence(words('作成したPR', 'Created pull request'), pr.url, pr.url, pr.createdAt));
  if (!gh?.headSha) {
    if (gh?.error) record.evidence.push(evidence(words('取得エラー', 'Refresh error'), gh.error, null, gh.attemptedAt));
    setStage(record, 'unknown', 'PR作成済み・状態未取得', 'PR created · status unavailable', 'PRの状態を取得する', 'Refresh the pull request');
    if (offline || gh?.error) unavailable(record);
    return;
  }
  record.observedAt = time(gh.fetchedAt);
  record.updatedAt = latest(record.updatedAt, gh.updatedAt, gh.mergedAt);
  record.branch = text(gh.headRef) || record.branch;
  const ci = gh.ci && (!gh.ci.headSha || gh.ci.headSha === gh.headSha) ? gh.ci : {};
  const githubPr = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/.test(record.prUrl);
  const commitUrl = githubPr && /^[0-9a-f]{40}$/i.test(gh.headSha) ? record.prUrl + '/commits/' + gh.headSha : record.prUrl;
  record.evidence.push(evidence(words('確認したコミット', 'Observed revision'), gh.headSha, commitUrl, gh.updatedAt));
  if (githubPr) record.evidence.push(evidence(words('PRの現在の差分', 'Current pull request diff'), '', record.prUrl+'/files'));
  record.evidence.push(evidence('CI', resultLabel(ci.status), pr.url, gh.fetchedAt));
  for (const check of list(ci.checks)) {
    if (check?.name) {
      record.evidence.push(evidence(check.name, resultLabel(check.status), check.url, check.updatedAt));
      record.updatedAt = latest(record.updatedAt, check.updatedAt);
    }
  }
  if (gh.state === 'merged') {
    const base = text(gh.baseRef);
    setStage(record, 'completed', base ? `${base}にマージ済み` : 'マージ済み', base ? `Merged into ${base}` : 'Merged', '配布・公開の根拠を確認する', 'Review deployment and release evidence');
    record.evidence.push(evidence(words('マージ', 'Merge'), text(gh.mergeSha), pr.url, gh.mergedAt));
  } else if (gh.state === 'closed') {
    setStage(record, 'attention', 'マージせず終了', 'Closed without merge', 'PRの記録を確認する', 'Review the pull request');
  } else if (ci.status === 'failure') {
    setStage(record, 'attention', 'CI失敗', 'CI failed', '失敗した検査を開いて修正する', 'Review the failed check and request a fix');
  } else if (ci.status === 'pending') {
    setStage(record, 'running', 'CI実行待ち・実行中', 'CI pending', '進行中の検査を確認する', 'Review the running checks');
  } else if (gh.state === 'open' && ci.status === 'success') {
    record.needsDecision = gh.canMerge === true && !gh.draft;
    if (gh.mergeBlock === 'read-only') {
      setStage(record, 'attention', 'CI成功・マージ権限待ち', 'CI passed · merge permission needed', '書き込み権限のある担当に依頼する', 'Request a repository maintainer to review');
    } else {
      setStage(record, 'attention', 'CI成功・PR確認待ち', 'CI passed · PR open', '現在の差分とマージ条件を確認する', 'Review the changes and merge requirements');
    }
  } else {
    setStage(record, 'unknown', 'PRあり・CI未確認', 'PR opened · CI unverified', '検査と現在の変更を確認する', 'Review the checks and current revision');
  }

  const attempt = pr.mergeAttempt;
  if (attempt?.headSha === gh.headSha && attempt.requestedAt) {
    const confirmed = attempt.status === 'confirmed' && gh.state === 'merged';
    record.evidence.push(evidence(words('マージ依頼', 'Merge request'), confirmed ? words('GitHubで反映を確認', 'Confirmed by GitHub') :
      words('依頼記録あり・反映未確認', 'Request recorded · outcome unconfirmed'), pr.url, attempt.requestedAt));
  }
  const history = list(pr.githubHistory);
  const currentItems = list(gh.delivery?.evidence).filter(item=>belongsToPull(item,gh));
  const seenDelivery = new Set(currentItems.map(deliveryIdentity));
  for (const prior of [...history].reverse()) {
    if (!prior?.headSha) continue;
    record.evidence.push(evidence(words('過去のPR確認', 'Previous PR observation'),
      [prior.headSha, prior.state, resultLabel(prior.ci?.status)].filter(Boolean).join(' · '), pr.url, prior.fetchedAt));
    for (const check of list(prior.ci?.checks)) {
      if (check?.status === 'failure' && text(check.name)) record.evidence.push(evidence(words('過去のCI失敗', 'Previous failed check'),
        [check.name,prior.headSha].join(' · '),check.url,check.updatedAt));
    }
    for (const item of list(prior.delivery?.evidence)) {
      if (!belongsToPull(item,prior)) continue;
      const key = deliveryIdentity(item);
      if (seenDelivery.has(key)) continue;
      seenDelivery.add(key);
      const observed = time(prior.delivery.observedAt) ?? time(prior.fetchedAt);
      const when = observed === null ? '' : words('取得 ', 'Observed ') + new Date(observed).toISOString();
      record.evidence.push(evidence(words('過去の記録 · ','Previously observed · ') + words(...sourceLabels[item.kind]),
        [deliveryDetail(item),when].filter(Boolean).join(' · '),item.url,item.at));
    }
  }
  const delivery = gh.delivery;
  const latestRelease = delivery?.latestRelease;
  if (latestRelease?.sha && latestRelease.sha !== gh.mergeSha && latestRelease.sha !== gh.headSha) {
    record.evidence.push(evidence(words('別コミットの最新リリース', 'Latest release on a different commit'),
      [text(latestRelease.tag), latestRelease.sha].filter(Boolean).join(' · '), latestRelease.url, latestRelease.at));
  }
  let pages = null, liveTest = null, published = false;
  const zipAudits = new Map(), candidateAudits = new Map();
  for (const item of currentItems) {
    record.evidence.push(evidence(words(...sourceLabels[item.kind]), deliveryDetail(item), item.url, item.at));
    record.updatedAt = latest(record.updatedAt, item.at);
    if (gh.state === 'merged' && item.sha === gh.mergeSha) {
      if (item.kind === 'web-test' && (!liveTest || (time(item.at) ?? 0) > (time(liveTest.at) ?? 0))) liveTest = item;
      if (item.kind === 'deployment' && item.label === 'github-pages' && (!pages || (time(item.at) ?? 0) > (time(pages.at) ?? 0))) pages = item;
      // An installation check must belong to the same digest, OS and verification
      // job as the download. A smoke run on the PR build cannot certify a ZIP.
      if (['download','signature','notarization','installation'].includes(item.kind) && webLink(item.url) && /sha256:[0-9a-f]{64}$/.test(item.detail)) {
        const identity = JSON.stringify([item.sha, item.url, item.detail]);
        const audit = zipAudits.get(identity) || {target:item.detail};
        audit[item.kind] = item;
        audit.at = latest(audit.at,item.at);
        zipAudits.set(identity,audit);
      }
      if (['candidate-signature','candidate-notarization'].includes(item.kind) && webLink(item.url)) {
        const audit = candidateAudits.get(item.url) || {};
        audit[item.kind] = item;
        audit.at = latest(audit.at,item.at);
        candidateAudits.set(item.url,audit);
      }
      if (item.kind === 'release' && item.status === 'success') published = true;
    }
  }
  // A newer attempt for the same ZIP and OS supersedes the old result.
  // Keep checks from separate verifier jobs apart, even on the same SHA.
  const latestAudits = new Map();
  for (const audit of zipAudits.values()) {
    if (!audit.download) continue;
    const prior = latestAudits.get(audit.target);
    if (!prior || (audit.at ?? 0) > (prior.at ?? 0)) latestAudits.set(audit.target,audit);
  }
  const audits = [...latestAudits.values()];
  const downloaded = audits.filter(audit=>audit.download.status === 'success');
  const candidate = [...candidateAudits.values()].sort((a,b)=>(b.at ?? 0)-(a.at ?? 0))[0];
  if (pages?.status === 'failure') {
    setStage(record, 'attention', 'Web公開に失敗', 'Web deployment failed', '公開ジョブの結果を確認する', 'Review the deployment');
  } else if (pages?.status === 'success' && liveTest?.status === 'failure') {
    setStage(record, 'attention', 'Web公開済み・操作試験に失敗', 'Website deployed · live test failed', '公開サイトの操作結果を確認する', 'Review the live test');
  } else if (audits.some(audit=>audit.download.status === 'failure')) {
    setStage(record, 'attention', '公開ZIPのダウンロード・照合に失敗', 'Published ZIP download or digest check failed', '配布したZIPと取得記録を確認する', 'Review the ZIP and download log');
  } else if (downloaded.some(audit=>audit.signature?.status === 'failure')) {
    const adHoc = downloaded.some(audit=>audit.signature?.status === 'failure' && /ad hoc/i.test(audit.signature.label));
    setStage(record, 'attention', adHoc ? '公開ZIPにアドホック署名' : '公開ZIPの署名検証に失敗', adHoc ? 'Public ZIP has an ad hoc signature' : 'Public ZIP signature check failed', '対象ZIPの署名検証を確認する', 'Review the ZIP signature check');
  } else if (downloaded.some(audit=>audit.notarization?.status === 'failure')) {
    setStage(record, 'attention', '公開ZIPの公証検証に失敗', 'Public ZIP notarization check failed', '対象ZIPの公証検証を確認する', 'Review the ZIP notarization check');
  } else if (downloaded.some(audit=>audit.installation?.status === 'failure')) {
    setStage(record, 'attention', '配布版の起動試験に失敗', 'Published app launch failed', '対象ZIPと失敗した環境を確認する', 'Review the ZIP and affected environment');
  } else if (downloaded.some(audit=>audit.installation?.status === 'success')) {
    setStage(record, 'completed', '配布版の起動確認済み', 'Published app launch verified', '配布物と起動試験の根拠を確認する', 'Review the artifact and launch test');
  } else if (published) {
    setStage(record, 'completed', 'リリース公開済み', 'Release published', '対象の配布物と検証結果を確認する', 'Review the release assets and verification');
  } else if (candidate?.['candidate-signature']?.status === 'success' && candidate['candidate-notarization']?.status === 'running') {
    setStage(record, 'running', '配布候補は署名済み・公証中', 'Signed candidate · notarization in progress', '公証ジョブの経過を確認する', 'Review the notarization job');
  } else if (pages?.status === 'success' && liveTest?.status === 'success') {
    setStage(record, 'completed', 'Web公開済み・操作確認済み', 'Website deployed and tested', '公開サイトの操作結果を確認する', 'Review the live test');
  } else if (pages?.status === 'success') {
    setStage(record, 'completed', 'Web公開済み', 'Web deployed', '公開ジョブと操作試験の根拠を確認する', 'Review deployment and UI test evidence');
  }
  if (list(delivery?.unavailable).length) record.evidence.push(evidence(words('取得できなかった情報', 'Unavailable sources'), delivery.unavailable.join(', '), null, delivery.observedAt));
  if (gh.error) record.evidence.push(evidence(words('取得エラー', 'Refresh error'), gh.error, null, gh.attemptedAt));
  if (offline || gh.stale || gh.error || record.observedAt === null || now - record.observedAt > maxObservationAge) unavailable(record);
}

export function linkedPullRequest(project, job) {
  if (!['publish','cloud-verify'].includes(job.kind)) return;
  const candidates = list(project.pullRequests).filter(item => item?.url && item.repoId === job.repoId);
  const expectedUrl = job.kind === 'cloud-verify' ? job.publishUrl : job.url;
  return candidates.find(item => item.url === expectedUrl && (!item.jobId || item.jobId === job.id)) ||
    (job.kind === 'publish' && !expectedUrl && job.repoId && job.status === 'done' &&
     candidates.length === 1 && !candidates[0].jobId &&
     list(project.jobs).filter(other => other?.repoId === job.repoId && other.kind === 'publish').length === 1
      ? candidates[0] : null);
}

function projectRecord(project, job, chat, offline, now) {
  const repository = list(project.repositories).find(repo => repo?.id === job.repoId);
  const events = list(project.events).filter(event => event?.jobId === job.id);
  const progress = events.findLast(item => item.kind === 'progress');
  const event = events.findLast(item => item.status === 'open' && item.kind !== 'progress');
  const record = {
    id: `project:${project.id}:${job.id}`, projectId: project.id, projectName: text(project.name), jobId: job.id,
    conversationId: chat?.id || null, eventId: event?.id || null, repoId: repository?.id || null,
    title: text(job.title), request: text(job.task) || text(project.goal), owner: text(chat?.characterName) || text(job.role) || null,
    updatedAt: latest(job.completedAt, job.startedAt, event?.updatedAt, event?.createdAt, progress?.createdAt, chat?.updatedAt), observedAt: null,
    repository: text(repository?.name) || null, branch: text(job.branch) || null, stale: false, evidence: [],
  };
  if (job.status === 'blocked' && event?.kind === 'uncertain') {
    setStage(record, 'unknown', '実行結果が不明', 'Outcome unconfirmed', '作業ログと実行先を照合する', 'Check the log against the execution environment');
  } else if (job.status === 'blocked' && event?.kind === 'question') {
    setStage(record, 'attention', '回答待ち', 'Answer needed', '担当の質問に答える', 'Answer the question');
    record.nextAction = text(event.question) || record.nextAction;
    record.needsDecision = true;
  } else if (job.status === 'blocked' || job.status === 'failed') {
    setStage(record, 'attention', '工程が停止', 'Work blocked', '原因を確認して担当に指示する', 'Review the issue and respond');
    record.nextAction = recordedNextAction(job.error) || record.nextAction;
  } else if (job.status === 'done') {
    setStage(record, 'completed', '工程完了', 'Step complete', '工程の記録を確認する', 'Review the work record');
  } else if (['preparing','running','stopping'].includes(job.status)) {
    setStage(record, 'running', '工程を実行中', 'Step running', '担当の経過を確認する', 'Review progress');
  } else if (job.status === 'paused' || (project.paused && job.status === 'queued' && !(job.cloudRepair && job.localRepairAllowed))) {
    setStage(record, 'attention', '工程を休止中', 'Step paused', '再開するか選ぶ', 'Review before resuming');
  } else if (job.status === 'queued') {
    setStage(record, 'queued', '工程の開始待ち', 'Step queued', '先行工程を確認する', 'Review prerequisites');
  } else {
    setStage(record, 'unknown', '状態未取得', 'Status unavailable', '工程の記録を確認する', 'Review the work record');
  }
  const add = (label, detail, at) => { if (text(detail)) record.evidence.push(evidence(label, detail, null, at)); };
  add(words('作業報告', 'Work report'), job.output, job.completedAt);
  add(words('エラー', 'Error'), job.error, event?.updatedAt);
  if (event) {
    add(words('対応が必要な内容', 'Needs attention'), event.question, event.updatedAt || event.createdAt);
    if (event.summary !== job.output) add(words('経緯', 'Context'), event.summary, event.updatedAt);
  }
  for (const check of list(job.checks)) {
    if (text(check?.command) && Number.isInteger(check.exitCode)) record.evidence.push(evidence(words('コマンド実行', 'Command execution'), `${check.command} · exit ${check.exitCode}`, null, check.at));
  }
  add(words('コミット', 'Commit'), job.commit, job.completedAt);
  for (const artifact of list(job.artifacts)) {
    if (text(artifact?.title) && text(artifact.target)) record.evidence.push(evidence(artifact.title, artifact.target, artifact.target, job.completedAt));
  }
  if (offline && ['queued','running'].includes(record.status)) unavailable(record);
  const pr = linkedPullRequest(project, job);
  if (pr) addPullRequest(record, pr, offline, now);
  return record;
}

function chatRecords(chat, offline, projects, links) {
  const exchanges = [];
  for (const [index, message] of list(chat.messages).entries()) {
    if (!['user','assistant'].includes(message?.role) || (message.channel && message.channel !== 'final') ||
        (message.recipient && !['all','user'].includes(message.recipient))) continue;
    if (!mapTranscriptText(message.text) && !list(message.attachments).length) continue;
    const current = exchanges.at(-1);
    if (!current || (message.role === 'user' && !message.steer)) {
      exchanges.push({source:message, index, users:[], reply:null});
    }
    const exchange = exchanges.at(-1);
    if (message.role === 'user') exchange.users.push(message);
    else exchange.reply = message;
  }
  if (!exchanges.length && (chat.error || activeChatStates.has(chat.status))) exchanges.push({users:[]});
  return exchanges.map((exchange,index) => singleChatRecord(chat, exchange, index === exchanges.length-1, exchanges.length, offline, projects, links));
}
function singleChatRecord(chat, exchange, current, count, offline, projects, links) {
  const {source, index, users, reply} = exchange;
  const user = users[0];
  const sourceMessageAnchor = source ? messageAnchor(source,index) : null;
  const projectId = text(conversationProjectId(chat, links)) || null;
  const request = mapTranscriptText(user?.text);
  const chatTitle = text(chat.title) || words('会話', 'Conversation');
  const record = {
    id: 'chat:'+JSON.stringify([chat.id,sourceMessageAnchor]), sourceMessageAnchor, projectId, projectName: text(projects.get(projectId)?.name) || null,
    jobId:null, conversationId:chat.id, eventId:null, repoId:null, repository:null, branch:null,
    title: count > 1 && request ? Array.from(request.trim().split('\n')[0]).slice(0,80).join('') : chatTitle,
    request, owner: text(chat.characterName) || null,
    updatedAt: latest(current ? chat.updatedAt : null, ...users.map(row=>row.createdAt), reply?.createdAt), observedAt: null, stale: false, evidence: [],
  };
  if (current && (chat.status === 'failed' || chat.status === 'cancelled')) {
    setStage(record, 'attention', '会話の実行が停止', 'Conversation stopped', '会話を開いて確認する', 'Open the conversation');
  } else if (current && activeChatStates.has(chat.status)) {
    setStage(record, 'running', '応答を生成中', 'Generating reply', '会話の経過を確認する', 'Review the conversation');
    if (offline) unavailable(record);
  } else if (reply && (!current || ['completed','idle'].includes(chat.status))) {
    setStage(record, 'completed', '返答を受信', 'Reply received', '返答を読む', 'Read the reply');
  } else {
    setStage(record, 'unknown', '会話の結果未確認', 'Conversation outcome unverified', '会話の記録を確認する', 'Review the transcript');
  }
  for (const message of users) {
    if (message !== user) record.evidence.push(evidence(words('追加の指示','Follow-up instruction'),mapTranscriptText(message.text),null,message.createdAt));
    for (const attachment of list(message.attachments)) {
      if (text(attachment?.name)) record.evidence.push(evidence(words('依頼の添付', 'Request attachment'), attachment.name, null, message.createdAt));
    }
  }
  const delegation = current && villageDelegation(chat);
  for (const agent of delegation?.agents || []) {
    record.evidence.push(evidence(words('委任された担当', 'Delegated agent'), [agent.name, agentRoleLabel(agent.role), agent.status].filter(Boolean).join(' · ')));
  }
  if (reply) record.evidence.push(evidence(words('直近の返答', 'Latest reply'), mapTranscriptText(reply.text), null, reply.createdAt));
  if (current && text(chat.error)) record.evidence.push(evidence(words('エラー', 'Error'), chat.error, null, chat.updatedAt));
  return record;
}

const activityStatuses = {
  running: 'running', stopping: 'running', starting: 'queued', gathering: 'queued', waiting: 'queued',
  paused: 'attention', blocked: 'attention', cancelled: 'attention', uncertain: 'unknown', completed: 'completed',
};
const activityActions = {
  attention: ['依頼を開いて中断の経緯を確認する', 'Open the quest and review the interruption'],
  unknown: ['依頼の実行記録を確認する', 'Check the quest execution record'],
  running: ['担当と進み具合を確認する', 'Review the active assignment'],
  queued: ['依頼と担当予定を確認する', 'Review the request and planned assignments'],
  completed: ['担当ごとの結果を確認する', 'Review each assignment’s result'],
};
const stepLabels = {
  completed: ['完了', 'Complete'], running: ['作業中', 'In progress'], pending: ['待機中', 'Pending'],
  interrupted: ['中断', 'Interrupted'], failed: ['失敗', 'Failed'], blocked: ['停止', 'Blocked'],
  paused: ['休止', 'Paused'], cancelled: ['終了', 'Cancelled'], uncertain: ['未確認', 'Unverified'],
};
function activityRecord(squad, projects, byId, links, offline) {
  const {todoId, questId, targetConversationId, details} = squad;
  const target = byId.get(targetConversationId);
  const projectId = target ? text(conversationProjectId(target, links)) || null : null;
  const status = activityStatuses[squad.status] || 'unknown';
  const member = squad.members.find(person => person.conversationId === targetConversationId);
  const record = {
    id: 'activity:' + squad.id, activity:{todoId,questId,runId:squad.runId,targetConversationId,sampleRequest:details.sampleRequest},
    projectId, projectName:text(projects.get(projectId)?.name) || null, jobId:null, repoId:null, eventId:null,
    conversationId:targetConversationId, repository:null, branch:null, title:squad.title, request:details.description || squad.title,
    owner:details.current?.name || member?.name || null, status, stage:squad.statusLabel, nextAction:words(...activityActions[status]),
    updatedAt:time(squad.updatedAt) || null, observedAt:null, stale:false, evidence:[],
  };
  Object.assign(record,questHandoff(squad, byId));
  if (squad.status === 'paused' || squad.status === 'blocked') {
    record.nextAction = recordedNextAction(details.error) || record.nextAction;
  }
  if (details.criteria) record.evidence.push(evidence(words('完了条件', 'Acceptance criteria'), details.criteria));
  if (details.artifact) record.evidence.push(evidence(words('予定成果物', 'Expected deliverable'), details.artifact));
  for (const step of details.steps) {
    const stepState = words(...(stepLabels[step.status] || stepLabels.uncertain));
    record.evidence.push(evidence([step.name, step.role].filter(Boolean).join(' · '), [stepState, step.output, step.error].filter(Boolean).join(' · ')));
  }
  if (details.summary) record.evidence.push(evidence(words('結果', 'Result'), details.summary));
  if (details.error) record.evidence.push(evidence(words('エラー', 'Error'), details.error));
  if (offline && ['queued','running'].includes(status)) unavailable(record);
  return record;
}

function cloudSetupRecord(project) {
  return {
    id:'cloud-setup:' + project.id, projectId:project.id, projectName:text(project.name), jobId:null, repoId:null,
    conversationId:null, eventId:null, repository:null, branch:null, title:text(project.name), request:text(project.goal),
    owner:null, status:'attention', stage:words('Cloud環境の選択待ち','Cloud environment needed'),
    nextAction:words('Cloud環境を選んで依頼を送信する','Choose a Cloud environment and send the task'),
    updatedAt:latest(project.updatedAt,project.createdAt), observedAt:null, stale:false, evidence:[],
  };
}

/** Read the saved project and conversation state. Rendering a map never launches or retries work. */
export function projectVillageWorkRecords(state, chats, {offline = false, now = Date.now(), activities} = {}) {
  const byId = new Map(list(chats).filter(chat => text(chat?.id) && chat.sourceAccess !== 'denied').map(chat => [chat.id, chat]));
  const records = [], represented = new Set();
  const projects = new Map(list(state?.projects?.items).filter(project => text(project?.id)).map(project => [project.id, project]));
  for (const project of projects.values()) {
    const cloudTasks = list(project.cloudTasks).filter(task => text(task?.id));
    for (const task of cloudTasks) records.push(cloudRecord(project, task, offline, now));
    const cloudOnly = project.executionEnvironment === 'cloud' && project.paused;
    if (cloudOnly && !cloudTasks.length) records.push(cloudSetupRecord(project));
    const jobs = new Map(list(project.jobs).filter(job => text(job?.id)).map(job => [job.id, job]));
    for (const job of jobs.values()) {
      if (cloudOnly && ['prepare','plan'].includes(job.kind) && job.attempt === 0 && !job.startedAt && !job.conversationId && job.status === 'queued') continue;
      const chat = byId.get(job.conversationId);
      if (chat) represented.add(chat.id);
      const record = projectRecord(project, job, chat, offline, now);
      record.dependencies = list(job.dependencies).map(id => jobs.get(id)).filter(Boolean).map(prior => ({
        id: `project:${project.id}:${prior.id}`, title: text(prior.title),
        owner: text(byId.get(prior.conversationId)?.characterName) || text(prior.role) || null,
      }));
      if (job.kind === 'cloud-verify') {
        const source = cloudTasks.find(task => task.id === job.cloudImport?.taskId && task.repoId === job.repoId &&
          task.providerId && task.providerId === job.cloudImport?.providerId);
        if (source) record.dependencies.push({
          id: `cloud:${project.id}:${source.id}`, title: text(source.title), owner: text(source.environmentId) || 'Codex Cloud',
        });
      }
      records.push(record);
    }
  }
  const projected = activities || ((state?.party || state?.todos || state?.boardDispatch) && projectVillageActivities(state,chats));
  for (const squad of list(projected?.allSquads)) records.push(activityRecord(squad, projects, byId, state?.world?.links, offline));
  for (const chat of byId.values()) {
    if (represented.has(chat.id)) continue;
    for (const record of chatRecords(chat, offline, projects, state?.world?.links)) records.push(record);
  }
  return records.sort((a, b) => priority[a.status] - priority[b.status] || (b.updatedAt ?? -Infinity) - (a.updatedAt ?? -Infinity) || a.id.localeCompare(b.id));
}
