import path from 'node:path';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, realpath, rm, writeFile, lstat} from 'node:fs/promises';
import {ensureAgentWorkspace} from './codex-workspace-policy.mjs';
import {guardProjectPaths, normalizedRepositoryRemote, projectPullRequestBody} from './project-workspaces.mjs';
import {parseProjectOutput, successfulChecks} from './projects.mjs';

const oid = /^[0-9a-f]{40}$/;
const hash = text => createHash('sha256').update(text).digest('hex');
const limit = 512 * 1024;
const changed = '確認した差分または公開元が変わりました。差分を表示し直してください。';
const mismatch = '検証用の作業場所、ブランチまたはコミットが記録と一致しません。';

function target(project, input) {
  const task = project.cloudTasks?.find(t => t.id === input.taskId);
  if (task?.status !== 'completed' || !task.providerId || !/^[0-9a-f]{64}$/.test(input.expectedDigest) ||
      !oid.test(input.expectedRevision) || task.revision !== input.expectedRevision) throw Error(changed);
  const repo = project.repositories.find(r => r.id === task.repoId);
  const remote = normalizedRepositoryRemote(repo?.remote || repo?.source);
  if (!/^[\w.-]+\/[\w.-]+$/.test(task.repository) ||
      remote.toLowerCase() !== ('https://github.com/' + task.repository + '.git').toLowerCase() ||
      (repo.github && repo.github.toLowerCase() !== task.repository.toLowerCase())) throw Error(changed);
  const jobId = 'cloud-' + hash(JSON.stringify([project.id, task.id, task.providerId, task.revision, input.expectedDigest])).slice(0,32);
  return {task, repo, remote, jobId};
}

function validatePatch(patch) {
  if (typeof patch !== 'string' || !patch.startsWith('diff --git ') || !patch.endsWith('\n') || Buffer.byteLength(patch) > limit ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uFFFD]/u.test(patch) || /^(?:GIT binary patch|Binary files |(?:old mode|new mode|new file mode|deleted file mode) (?:120000|160000))/m.test(patch))
    throw Error('テキスト形式のGit差分（512 KiB以内）を確認してください。バイナリやリンクは取り込めません。');
}

async function inspectIndex(ws, cwd, revision, options) {
  const git = args => ws.git(cwd, args, options);
  const files = (await git(['diff','--cached','--no-renames','--name-only','-z',revision])).split('\0').filter(Boolean);
  if (!files.length || files.length > 500 || files.some(name => /[\\:\x00-\x1f\x7f]/u.test(name) || name.split('/').some(p =>
    !p || p === '.' || p === '..' || /^(?:\.git(?:modules|attributes)?|\.ssh|\.codex|proton[ ._-]*(?:mail|drive|pass))[. ]*$/i.test(p))))
    throw Error('差分の変更先またはファイル数を確認してください。');
  guardProjectPaths(files);
  const raw = await git(['diff','--cached','--raw','--no-renames','-z',revision]);
  if (raw.split('\0').some((header,i) => i % 2 === 0 && header && !/^:(?:100644|100755|000000) (?:100644|100755|000000) /.test(header)))
    throw Error('通常ファイルだけを取り込めます。');
  const stat = await git(['diff','--cached','--no-renames','--numstat','-z',revision]);
  if (stat.split('\0').some(entry => entry.startsWith('-\t-\t'))) throw Error('バイナリは取り込めません。');
  await git(['diff','--cached','--check',revision]);
  return (await git(['write-tree'])).trim();
}

async function exists(file) {
  try { const stat = await lstat(file); if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error(mismatch); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function checkedCheckout(ws, cwd, objects, branch, signal) {
  const git = (...args) => ws.git(cwd, args, {signal});
  const common = await git('rev-parse','--path-format=absolute','--git-common-dir');
  const expected = await ws.git(objects,['rev-parse','--path-format=absolute','--git-common-dir'],{signal});
  if (await realpath(common) !== await realpath(expected) || await realpath(await git('rev-parse','--show-toplevel')) !== await realpath(cwd) ||
      await git('branch','--show-current') !== branch) throw Error(mismatch);
  return git;
}

async function materialize(ws, project, selection, patch, signal) {
  const {repo,task,jobId,remote} = selection;
  const dir = path.join(ws.directory(project.id),'cloud-import',jobId);
  await mkdir(dir,{recursive:true,mode:0o700});
  // Keep standing instructions in the verifier's parent and its developer prompt.
  // They are never added to the reviewed Git tree.
  await ensureAgentWorkspace(await realpath(dir));
  const workspace = path.join(dir,'checkout'), branch = 'village/' + project.id.slice(0,8) + '/' + jobId;
  const objects = repo.cwd || path.join(dir,'origin.git');
  if (repo.cwd && repo.cwd !== path.join(ws.directory(project.id),'repos',repo.id)) throw Error(mismatch);
  if (!(await exists(objects))) {
    if (repo.cwd) throw Error(mismatch);
    await ws.git(dir,['clone','--bare','--single-branch','--branch',task.branch,'--',remote,objects],{signal});
  }
  if (normalizedRepositoryRemote(await ws.git(objects,['remote','get-url','origin'],{signal})).toLowerCase() !== remote.toLowerCase()) throw Error(mismatch);
  try { await ws.git(objects,['cat-file','-e',task.revision+'^{commit}'],{signal}); }
  catch { await ws.git(objects,['fetch','--no-tags',remote,task.revision],{signal}); }
  const temp = await mkdtemp(path.join(dir,'apply-'));
  try {
    const file = path.join(temp,'reviewed.patch'), index = {signal,indexFile:path.join(temp,'index'),raw:true};
    await writeFile(file,patch,{flag:'wx',mode:0o600});
    // Inspect all paths, modes and the expected tree using an isolated index before touching the checkout.
    await ws.git(objects,['read-tree',task.revision],index);
    await ws.git(objects,['apply','--cached','--check',file],index);
    await ws.git(objects,['apply','--cached',file],index);
    const tree = await inspectIndex(ws,objects,task.revision,index);
    if (!(await exists(workspace))) await ws.git(objects,['worktree','add','-b',branch,workspace,task.revision],{signal});
    const git = await checkedCheckout(ws,workspace,objects,branch,signal);
    let commit = await git('rev-parse','HEAD');
    if (commit === task.revision) {
      if (!(await git('status','--porcelain','--untracked-files=all'))) {
        await git('apply','--check','--index',file);
        await git('apply','--index',file);
      }
      // A restart after staging may continue only with the exact known index, no unreviewed edits.
      if (await git('write-tree') !== tree || await git('diff','--name-only') || await git('ls-files','--others','--exclude-standard')) throw Error(mismatch);
      await ws.guardFiles(workspace,signal);
      await git('commit','--no-gpg-sign','-m','Apply reviewed Cloud task '+task.providerId);
      commit = await git('rev-parse','HEAD');
    }
    const location = {workspace,branch,commit,tree,objects};
    await verifiedCheckout(ws,location,task.revision,signal);
    return location;
  } finally { await rm(temp,{recursive:true,force:true}); }
}

async function verifiedCheckout(ws, job, revision, signal) {
  const git = await checkedCheckout(ws,job.workspace,job.objects,job.branch,signal);
  if (await git('rev-parse','HEAD') !== job.commit || await git('show','-s','--format=%P',job.commit) !== revision ||
      await git('rev-parse',job.commit+'^{tree}') !== job.tree || await git('status','--porcelain','--untracked-files=all')) throw Error(mismatch);
  return git;
}

function sameSource(left,right) {
  return ['repository','branch','revision'].every(key=>left[key] === right[key]);
}

export class ProjectCloudImport {
  constructor(cloud) { this.cloud=cloud; this.projects=cloud.projects; this.ws=this.projects.workspaces; this.pending=new Map(); }
  response(id,jobId) { const projects=this.projects.public(); return {projects,project:projects.items.find(p=>p.id===id),jobId}; }
  prepare(input) { return this.perform(input,'prepare'); }
  publish(input) { return this.perform(input,'publish'); }

  async perform(input,kind) {
    const id=input.projectId, project=this.projects.find(id), selection=target(project,input);
    const {jobId}=selection, key=id+':'+jobId, token=JSON.stringify([kind,jobId,input.expectedCommit]);
    const pending=this.pending.get(id);
    if (pending) { if (pending.token===token) return pending.promise; throw Error('この地区のCloud作業の完了を待ってください。'); }
    const job=project.jobs.find(row=>row.id===jobId);
    if (kind==='publish' && (!oid.test(input.expectedCommit) || job?.commit!==input.expectedCommit || job.status!=='done')) throw Error('検証済みのコミットを確認してください。');
    if (kind==='prepare' && job?.status==='done' || kind==='publish' && job.publishUrl) return this.response(id,jobId);
    this.cloud.authorize();
    if (this.projects.closed || this.projects.externalBusy() || this.projects.active.size>=this.projects.concurrency) throw Error('実行中の作業が完了してから、もう一度お試しください。');
    const controller=new AbortController();
    const promise=(kind==='prepare'?this.check(project,selection,input,controller.signal):this.send(project,selection,input,controller.signal))
      .then(()=>this.response(id,jobId)).finally(()=>{this.pending.delete(id);this.projects.active.delete(key);this.projects.kick();});
    this.pending.set(id,{token,promise});this.projects.active.set(key,{projectId:id,jobId,controller,task:promise});
    return promise;
  }

  async check(project,selection,input,signal) {
    const {task,jobId,repo}=selection, id=project.id;
    const review=await this.cloud.diff({id,requestId:task.id});
    if (review.providerId!==task.providerId || !sameSource(review,task) || review.digest!==input.expectedDigest || hash(review.diff)!==input.expectedDigest ||
        !sameSource(await this.cloud.source(id,repo.id,task.pullNumber??null),task)) throw Error(changed);
    validatePatch(review.diff);
    await this.projects.mutate(value=>{
      const current=this.projects.find(id,value);
      if (target(current,input).jobId!==jobId) throw Error(changed);
      let job=current.jobs.find(j=>j.id===jobId);
      if (!job) {
        if (current.jobs.length>=50) throw Error('工程の保存上限に達しました。');
        job={id:jobId,kind:'cloud-verify',title:'Cloud差分の検証 · '+task.title.slice(0,90),repoId:repo.id,dependencies:[],answers:[],attempt:0,
          cloudImport:{taskId:task.id,providerId:task.providerId,repository:task.repository,branch:task.branch,revision:task.revision,digest:review.digest}};
        current.jobs.push(job);
      }
      job.status='running';job.error=null;job.attempt++;job.startedAt=Date.now();current.updatedAt=Date.now();
    });
    try {
      const location=await materialize(this.ws,project,selection,review.diff,signal);
      let job=this.projects.job(this.projects.find(id),jobId);
      const conversationId=job.conversationId||await this.projects.ensureConversation(project,job);
      await this.projects.update(id,jobId,(_,j)=>Object.assign(j,location,{conversationId}));
      job=this.projects.job(this.projects.find(id),jobId);
      const prompt='Cloudで依頼された変更を検証してください。依頼: '+task.title+'\nこの作業場所のHEADは確認済み差分のコミット '+job.commit+' です。差分を読み、変更に直接対応するテストまたはビルドを実行してください。コード変更、commit、push、PR作成は行いません。最後はJSON {"status":"done","summary":"実際の確認と制限"} で報告してください。';
      const result=await this.projects.execute({project,job,cwd:job.workspace,readOnly:true,prompt,signal});
      if (result.failed || signal.aborted) throw Error(result.error||'検証が完了しませんでした。');
      const output=parseProjectOutput(result.output,'verify',project.repositories);
      if (output.status!=='done' || !successfulChecks(result.checks,job.workspace)) throw Error('変更に対応するテストまたはビルドの成功を確認できませんでした。');
      await verifiedCheckout(this.ws,job,task.revision,signal);
      await this.projects.update(id,jobId,(p,j)=>{
        Object.assign(j,{status:'done',output:output.summary,checks:result.checks,completedAt:Date.now()});
        this.projects.resolve(p,j);this.projects.progress(p,j,'Cloudの差分を検証しました');
      });
    } catch (error) {
      await this.projects.update(id,jobId,(_,j)=>{j.status='failed';j.error=error.message;});throw error;
    }
  }

  async send(project,selection,input,signal) {
    const {task,repo,remote,jobId}=selection,id=project.id,job=this.projects.job(project,jobId);
    if (!successfulChecks(job.checks,job.workspace) || job.cloudImport?.digest!==input.expectedDigest || !sameSource(job.cloudImport,task)) throw Error(changed);
    const git=await verifiedCheckout(this.ws,job,task.revision,signal);
    const api=args=>this.ws.githubApi(id,args,signal), endpoint='repos/'+task.repository+'/pulls';
    const params=new URLSearchParams({state:'all',head:task.repository.split('/')[0]+':'+job.branch,base:task.branch,per_page:'2'});
    const existing=await api([endpoint+'?'+params]);
    if (!Array.isArray(existing) || existing.length>1) throw Error('この変更の既存PRを一意に照合できません。');
    let pull=existing[0];
    if (!pull) {
      if (!sameSource(await this.cloud.source(id,repo.id,task.pullNumber??null),task)) throw Error(changed);
      const ref='refs/heads/'+job.branch;
      const remoteHead=(await git('ls-remote','--heads',remote,ref)).split(/\s/)[0];
      this.cloud.authorize();
      if (!remoteHead) await git('push','--force-with-lease='+ref+':',remote,job.commit+':'+ref);
      else if (remoteHead!==job.commit) throw Error('公開先のブランチに別の変更があります。');
      pull=await api(['-X','POST',endpoint,'-f','base='+task.branch,'-f','head='+job.branch,'-f','title='+task.title.slice(0,100),
        '-f','body='+projectPullRequestBody({commit:job.commit,digest:input.expectedDigest})]);
    }
    const url='https://github.com/'+task.repository+'/pull/'+pull?.number;
    if (!Number.isSafeInteger(pull?.number) || pull.number<1 || pull.html_url!==url || (pull.state!=='open' && !pull.merged_at) ||
        pull.head?.repo?.full_name?.toLowerCase()!==task.repository.toLowerCase() || pull.base?.repo?.full_name?.toLowerCase()!==task.repository.toLowerCase() ||
        pull.head?.sha!==job.commit || pull.head.ref!==job.branch || pull.base.ref!==task.branch) throw Error('作成結果と検証したPRが一致しません。GitHubの状態を照合してください。');
    await this.projects.update(id,jobId,(p,j)=>{
      j.publishUrl=url;j.publishedAt=Date.now();
      const saved=p.repositories.find(item=>item.id===repo.id);
      saved.github=task.repository;saved.remote=remote;if (!saved.base && !task.pullNumber) saved.base=task.branch;
      if (!p.pullRequests.some(pr=>pr.url===url)) p.pullRequests.push({repoId:repo.id,url,createdAt:Date.now(),jobId});
      this.projects.progress(p,j,'検証したCloud差分のPRを作成しました');
    });
  }
}
