import {execFile} from 'node:child_process';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {prepareCodexLaunch} from './codex-launch.mjs';
import {standingAgentInstructions} from './codex-workspace-policy.mjs';
import {githubHelpMessage,normalizedRepositoryRemote} from './project-workspaces.mjs';

const identifier = /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/;
const shaPattern = /^[0-9a-f]{40}$/;
const unavailable = 'Codex Cloudに接続できません。ChatGPTの接続とCloud環境のアクセスを確認してください。';
const unconfirmed = '送信結果を確認できません。自動再送信はしません。Codex Cloudのタスクを照合してください。';
const providerStates = {PENDING: 'queued', READY: 'completed', APPLIED: 'completed', ERROR: 'failed'};

function safeId(value) {
  if (typeof value !== 'string' || !identifier.test(value)) throw Error('IDを確認してください。');
  return value;
}
function taskUrl(id) { return 'https://chatgpt.com/codex/tasks/' + safeId(id); }
function responseTaskId(output) {
  const match = /^https:\/\/(?:chatgpt\.com|chat\.openai\.com)\/codex\/tasks\/([\w-]+)\/?$/.exec(output.trim());
  if (!match) throw Error(unconfirmed);
  return safeId(match[1]);
}
function target(project, repoId) {
  const repo = project.repositories.find(item => item.id === repoId);
  if (!repo) throw Error('この地区に属するリポジトリを選んでください。');
  const remote = normalizedRepositoryRemote(repo.remote || repo.source);
  const slug = /^https:\/\/github\.com\/([A-Za-z0-9_-][\w.-]*\/[A-Za-z0-9_.-]+)\.git$/.exec(remote)?.[1];
  if (!slug || (repo.github && repo.github.toLowerCase() !== slug.toLowerCase()))
    throw Error('Cloudで使うには、この地区のGitHubリポジトリを指定してください。');
  return {repo, slug};
}
function findTask(project, id) {
  const item = project.cloudTasks?.find(task => task.id === id);
  if (!item) throw Error('この地区に保存されたCloudタスクを選んでください。');
  return item;
}
function validBranch(value) {
  return typeof value === 'string' && /^[\p{L}\p{N}_][\p{L}\p{N}._/-]{0,240}$/u.test(value) &&
    !value.includes('..') && !value.includes('//') && !value.endsWith('/') && !value.endsWith('.') &&
    !value.split('/').some(part => part.startsWith('.') || part.endsWith('.lock'));
}
function runCloud(launch, args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(launch.executable, ['cloud', ...args], {
      cwd: launch.cwd, env: launch.env, timeout: 45000, maxBuffer: 768 * 1024, encoding: 'utf8', windowsHide: true,
    }, (error, stdout) => {
      // `cloud status` deliberately exits 1 for PENDING, ERROR and APPLIED.
      if (error && !(args[0] === 'status' && error.code === 1 && /^\[(?:PENDING|ERROR|APPLIED)\] /.test(stdout))) {
        reject(Error(unavailable));
      } else resolve(stdout);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

export class ProjectCloud {
  constructor({projects, data, executable = 'codex', authorized, prepare = prepareCodexLaunch, run = runCloud, now = Date.now}) {
    Object.assign(this, {projects, data, executable, authorized, prepare, run, now});
    this.active = new Set();
    this.observing = new Map();
    this.pollAfter = 0;
    this.pollCursor = 0;
  }
  authorize() { if (!this.authorized()) throw Error(unavailable); }
  async launch() {
    this.authorize();
    // Environment selection is explicit; the CLI never runs in an untrusted checkout.
    return this.prepare({data: this.data, workspace: path.join(this.data, 'cloud-control'), executable: this.executable});
  }
  async provider(args, input) {
    const launch = await this.launch();
    this.authorize();
    return this.run(launch, args, input);
  }
  async environments({id, repoId}) {
    target(this.projects.find(id), repoId);
    const items = new Map();
    for (const row of await this.listTasks()) {
      if (typeof row.environment_id === 'string' && identifier.test(row.environment_id))
        items.set(row.environment_id, {id: row.environment_id, label: String(row.environment_label || row.environment_id).slice(0,160)});
    }
    return {items: [...items.values()]};
  }
  async listTasks(environment) {
    const args = ['list', '--json', '--limit', '20'];
    if (environment) args.push('--env', safeId(environment));
    const result = JSON.parse(await this.provider(args));
    if (!Array.isArray(result.tasks)) throw Error(unavailable);
    return result.tasks.slice(0,20);
  }
  async source(id, repoId, pullNumber = null) {
    const project = this.projects.find(id), {repo, slug} = target(project, repoId);
    const ws = this.projects.workspaces;
    const read = async (route, fields) => {
      try { return JSON.parse(await ws.command(ws.gh, ['api', '--hostname', 'github.com', route, '--jq', fields], undefined, {timeout:15000})); }
      catch (error) { throw Error(githubHelpMessage(error)||'GitHubのリポジトリと公開済みブランチを確認できません。GitHubの接続・読み取り権限を確認してください。'); }
    };
    let branch = repo.base;
    if (pullNumber !== null) {
      const url='https://github.com/'+slug+'/pull/'+pullNumber;
      if (!Number.isSafeInteger(pullNumber) || pullNumber <= 0 || !project.pullRequests?.some(pr=>pr.repoId===repoId && pr.url===url))
        throw Error('この地区に保存されたPRを選んでください。');
      const remote=await read('repos/'+slug+'/pulls/'+pullNumber,'{repository:.head.repo.full_name,branch:.head.ref,sha:.head.sha,state,url:.html_url}');
      if (remote.repository?.toLowerCase()!==slug.toLowerCase() || remote.url!==url || remote.state!=='open' || !validBranch(remote.branch) || !shaPattern.test(remote.sha))
        throw Error('同じリポジトリの開いているPRのブランチを確認してください。');
      return {repoId,repository:slug,branch:remote.branch,revision:remote.sha,pullNumber};
    }
    if (!branch) branch=(await read('repos/'+slug, '{branch:.default_branch}')).branch;
    if (!validBranch(branch)) throw Error('この地区の基準ブランチ名を確認できません。');
    const head = await read('repos/'+slug+'/git/ref/heads/'+branch.split('/').map(encodeURIComponent).join('/'), '{sha:.object.sha,type:.object.type}');
    if (head.type !== 'commit' || !shaPattern.test(head.sha)) throw Error('公開ブランチのコミットを確認できません。');
    return {repoId, repository: slug, branch, revision: head.sha,pullNumber};
  }
  async preview({id, repoId, pullNumber}) {
    this.authorize();
    const source = await this.source(id, repoId,pullNumber);
    const saved = this.projects.find(id).cloudBindings?.[repoId];
    return {...source, environmentId: saved?.repository === source.repository ? saved.environmentId : ''};
  }
  async save(id, taskId, change) {
    return this.projects.mutate(value => {
      const p = this.projects.find(id,value), task = findTask(p,taskId);
      change(task); p.updatedAt = this.now();
    });
  }
  async start({id, repoId, requestId, environmentId, repository, branch, revision, prompt,pullNumber=null}) {
    this.authorize(); safeId(requestId); safeId(environmentId);
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8000) throw Error('Cloudへの依頼を1〜8000文字で入力してください。');
    const title = prompt.trim(), project = this.projects.find(id);
    const equivalent = task => (task.pullNumber ?? null) === pullNumber && task.repoId === repoId && task.environmentId === environmentId && task.repository === repository && task.branch === branch && task.revision === revision && task.title === title;
    const previous = project.cloudTasks?.find(task => task.id === requestId);
    if (previous) { if (!equivalent(previous)) throw Error('同じ送信IDの内容が変わりました。'); return this.projects.public(); }
    const source = await this.source(id,repoId,pullNumber);
    if (source.repository !== repository || source.branch !== branch || source.revision !== revision) throw Error('Cloudの公開元が更新されました。実行先を再表示してください。');
    // This read-only CLI command resolves access to the selected environment
    // before creating a task. If a label resolved to a different returned ID,
    // require the actual ID shown by the provider.
    const recent=await this.listTasks(environmentId);
    if(recent.some(row=>row.environment_id && row.environment_id!==environmentId))
      throw Error('Cloud環境のIDが一致しません。Codex Cloudで表示される環境IDを確認してください。');
    const launch = await this.launch();
    const created = await this.projects.mutate(value => {
      const p=this.projects.find(id,value);
      // Register before making the externally visible submission, even for concurrent clicks.
      p.cloudTasks ??= [];
      const prior = p.cloudTasks.find(t => t.id === requestId);
      if (prior) { if (!equivalent(prior)) throw Error('同じ送信IDの内容が変わりました。'); return false; }
      if (p.cloudTasks.some(t => equivalent(t) && ['submitting','queued','running','unknown'].includes(t.status)))
        throw Error('同じCloud依頼の記録があります。先にその状態を確認してください。');
      if (p.cloudTasks.length >= 500) throw Error('この地区のCloud記録の上限に達しました。');
      p.cloudBindings ??= {};
      p.cloudBindings[repoId] = {repository,environmentId};
      p.cloudTasks.push({id:requestId, ...source, environmentId, title, status:'submitting', createdAt:this.now(), checkedAt:null, providerId:null});
      p.updatedAt=this.now(); return true;
    });
    if (!created) return this.projects.public();
    const key = id+'/'+requestId; this.active.add(key);
    try {
      this.authorize();
      const body = `A2ACraft ${requestId}\nRepository: ${repository}\nPublished branch: ${branch}\nExpected commit: ${revision}\nConfirm the repository and revision before editing. If they differ, stop and report the mismatch. Work only in this Cloud checkout. Do not push, merge or publish.\n${standingAgentInstructions}\nUser request:\n${title}`;
      const output = await this.run(launch,['exec','--env',environmentId,'--branch',branch,'-'],body);
      const providerId = responseTaskId(output);
      await this.save(id,requestId,t=>Object.assign(t,{providerId,url:taskUrl(providerId),status:'queued',checkedAt:this.now()}));
    } catch {
      // A process exit/timeout is not evidence that the provider rejected the request.
      await this.save(id,requestId,t=>Object.assign(t,{status:'unknown',error:unconfirmed}));
    } finally { this.active.delete(key); }
    return this.projects.public();
  }
  async refresh({id, requestId, providerId: chosenId}) {
    const key=id+'/'+safeId(requestId);
    const inflight=this.observing.get(key);
    if(inflight)return inflight;
    const operation=this.observe(id,requestId,chosenId).finally(()=>this.observing.delete(key));
    this.observing.set(key,operation);return operation;
  }
  async observe(id, requestId, chosenId) {
    const task = findTask(this.projects.find(id),requestId);
    if (this.active.has(id+'/'+requestId)) return this.projects.public();
    let providerId=task.providerId;
    if (chosenId && providerId && chosenId !== providerId) throw Error('この依頼は別のタスクに関連付けられています。');
    try {
      if (!providerId) {
        const rows = (await this.listTasks(task.environmentId)).filter(row=>row.environment_id===task.environmentId && typeof row.id==='string' && identifier.test(row.id));
        const matches = rows.filter(row=>chosenId ? row.id === chosenId : String(row.title||'').includes(requestId));
        if (matches.length !== 1) throw Error(unconfirmed);
        providerId = matches[0].id;
      }
      const output = await this.provider(['status',safeId(providerId)]);
      const state = /^\[(PENDING|READY|APPLIED|ERROR)\] /.exec(output.trim())?.[1];
      if (!state) throw Error(unavailable);
      await this.projects.mutate(value=>{
        if (value.items.some(p=>p.cloudTasks?.some(t=>t.providerId===providerId && (p.id!==id || t.id!==requestId)))) throw Error(unconfirmed);
        const project=this.projects.find(id,value), t=findTask(project,requestId);
        Object.assign(t,{providerId,url:taskUrl(providerId),status:providerStates[state],providerStatus:state,checkedAt:this.now(),error:null});
        project.updatedAt=this.now();
      });
    } catch {
      await this.save(id,requestId,t=>Object.assign(t,{status:'unknown',error:providerId ? unavailable : unconfirmed,lastAttemptAt:this.now()}));
    }
    return this.projects.public();
  }
  async observePending() {
    if (!this.authorized() || this.pollAfter > this.now()) return;
    const tasks = this.projects.value.items.flatMap(p=>(p.cloudTasks||[])
      .filter(t=>['submitting','queued','running','unknown'].includes(t.status) && !this.active.has(p.id+'/'+t.id))
      .map(task=>({id:p.id,requestId:task.id})));
    if (!tasks.length) return;
    this.pollAfter=this.now()+30000;
    const next=tasks[this.pollCursor++ % tasks.length];
    try { await this.refresh(next); } catch { /* Manual refresh is still available after a storage failure. */ }
  }
  async diff({id,requestId}) {
    const task=findTask(this.projects.find(id),requestId);
    if(!task.providerId || task.status!=='completed')throw Error('Cloudで完了が確認されたタスクを選んでください。');
    try {
      const diff=await this.provider(['diff',safeId(task.providerId)]);
      const digest=createHash('sha256').update(diff,'utf8').digest('hex');
      return {diff,digest,providerId:task.providerId,repository:task.repository,branch:task.branch,revision:task.revision};
    }
    catch {throw Error('差分を取得できません。変更がない場合や、大きな差分はCloudのタスクを確認してください。');}
  }
}
