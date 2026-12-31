import {test} from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {ProjectService,verificationReceipt} from '../projects.mjs';
import {projectPullRequestBody,ProjectWorkspaces} from '../project-workspaces.mjs';
import {normalizePull,storedPullTarget} from '../project-github.mjs';
import {queueProjectRepair,pushProjectRepair} from '../project-repair.mjs';
import {ProjectCloudImport} from '../project-cloud-import.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
const repository='sample/product', remote='https://github.com/'+repository+'.git';
async function fixture(t, sourceBranch='main') {
  const data=await mkdtemp(path.join(os.tmpdir(),'village-cloud-import-'));
  t.after(()=>rm(data,{recursive:true,force:true}));
  const ws=new ProjectWorkspaces(data), originalGit=ws.git.bind(ws);
  const upstream=path.join(data,'upstream.git');
  const activity={push:0,post:0,verify:0,pulls:[],postArgs:null,failVerify:false,loseReceipt:false};
  ws.git=async(cwd,args,options)=>{
    if (['push','ls-remote','clone','fetch'].includes(args[0]) && args.includes(remote)) {
      if(args[0]==='push')activity.push++;
      return originalGit(cwd,['-c','url.'+upstream+'.insteadOf='+remote,...args],options);
    }
    return originalGit(cwd,args,options);
  };
  const config={workspaces:ws,ensureConversation:async()=>'conversation',execute:async({cwd,readOnly,job})=>{
    assert.equal(readOnly,true);activity.verify++;
    assert.equal(await ws.git(cwd,['rev-parse','HEAD']),job.commit);
    const command=activity.verificationCommand||'node --test addition.test.mjs';
    let exitCode=0;
    try { await ws.command(process.execPath,['--test','addition.test.mjs'],cwd); } catch { exitCode=1; }
    return {output:JSON.stringify({status:'done',summary:'Ran the addition regression.'}),checks:[{command,exitCode:activity.failVerify?1:exitCode,verification:verificationReceipt(command,cwd)}]};
  }};
  let projects=await new ProjectService(data,config).load();
  const p=await projects.create({requestId:'init',goal:'Correct the addition function',repositories:[remote],executionEnvironment:'cloud'});
  const id=p.id, cwd=path.join(ws.directory(id),'repos','r1'), git=(...args)=>ws.git(cwd,args);
  await mkdir(cwd,{recursive:true});await git('init','-b','main');await git('remote','add','origin',remote);
  await writeFile(path.join(cwd,'add.mjs'),'export const add = (a,b) => a-b;\n');
  await writeFile(path.join(cwd,'addition.test.mjs'),"import assert from 'node:assert/strict';\nimport {add} from './add.mjs';\nassert.equal(add(2,3),5);\n");
  await git('add','.');await git('commit','-m','Fixture');const revision=await git('rev-parse','HEAD');
  if(sourceBranch!=='main')await git('branch',sourceBranch);
  await originalGit(data,['clone','--bare',cwd,upstream]);
  await writeFile(path.join(cwd,'add.mjs'),'export const add = (a,b) => a+b;\n');
  const patch=await ws.git(cwd,['diff','--binary'],{raw:true});await git('restore','add.mjs');
  const task={id:'request-1',repoId:'r1',providerId:'provider-task-1',repository,branch:sourceBranch,pullNumber:sourceBranch==='main'?null:1,revision,status:'completed',title:'Fix addition'};
  await projects.mutate(value=>{
    const item=projects.find(id,value);Object.assign(item.repositories[0],{cwd,remote,github:repository,base:'main',baseCommit:revision});item.cloudTasks=[task];
  });
  activity.diff={diff:patch,digest:digest(patch),...task};activity.source={...task};
  function importer() {
    return new ProjectCloudImport({projects,authorize(){},source:async()=>activity.source,diff:async()=>activity.diff});
  }
  ws.githubApi=async(_,args)=>{
    if(args[0]!=='-X')return activity.pulls;
    activity.post++;activity.postArgs=args;
    const branch=args.find(a=>a.startsWith('head=')).slice(5);
    const sha=await originalGit(upstream,['rev-parse',branch]);
    const pull={state:'open',number:3,html_url:'https://github.com/'+repository+'/pull/3',head:{repo:{full_name:repository},ref:branch,sha},base:{repo:{full_name:repository},ref:sourceBranch}};
    activity.pulls=[pull];
    if(activity.loseReceipt){activity.loseReceipt=false;throw Error('connection closed before receipt');}
    return pull;
  };
  const input={projectId:id,taskId:task.id,expectedRevision:revision,expectedDigest:digest(patch)};
  return {client:importer(),input,activity,git,ws,cwd,projects,patch,
    restart:async()=>{await projects.close();projects=await new ProjectService(data,config).load();return importer();}};
}

test('reviewed change verifies once in an isolated worktree; explicit approval publishes that commit once after restart and a lost PR receipt',async t=>{
  const f=await fixture(t), {activity,input}=f;
  const [first,repeated]=await Promise.all([f.client.prepare(input),f.client.prepare(input)]);
  assert.equal(first.jobId,repeated.jobId);assert.equal(activity.verify,1);
  const job=first.project.jobs.find(row=>row.id===first.jobId);
  assert.equal(job.status,'done');assert.equal(first.project.paused,true);assert.equal(activity.post,0);assert.equal(activity.push,0);
  assert.equal(await f.git('status','--porcelain'),'');
  assert.equal(await readFile(path.join(f.cwd,'add.mjs'),'utf8'),'export const add = (a,b) => a-b;\n');
  assert.match(await readFile(path.join(job.workspace,'add.mjs'),'utf8'),/=> a\+b/);
  assert.equal(await f.ws.git(job.workspace,['show','--format=','--name-only','HEAD']),'add.mjs');
  await assert.rejects(f.client.publish({...input,expectedCommit:'a'.repeat(40)}),/コミット/);
  const after=await f.restart();assert.equal((await after.prepare(input)).jobId,job.id);assert.equal(activity.verify,1);
  const approval={...input,expectedCommit:job.commit};activity.loseReceipt=true;
  await assert.rejects(after.publish(approval),/connection closed/);
  const next=await f.restart();const [published,again]=await Promise.all([next.publish(approval),next.publish(approval)]);
  assert.equal(activity.push,1);assert.equal(activity.post,1);assert.equal(published.project.pullRequests.length,1);
  assert.equal(again.project.jobs.find(j=>j.id===job.id).publishUrl,'https://github.com/'+repository+'/pull/3');
  const body=activity.postArgs.find(value=>value.startsWith('body='));
  assert.equal(body,'body='+projectPullRequestBody({commit:job.commit,digest:input.expectedDigest}));
  assert.doesNotMatch(body,/Ran the addition regression/);
});

test('stale, cross-repository, changed, empty, unsafe and binary patches never reach verifier or publication',async t=>{
  const {client,input,activity,projects,git}=await fixture(t),original=activity.diff;
  await assert.rejects(client.prepare({...input,taskId:'other'}));
  activity.source={...activity.source,repository:'other/fork'};await assert.rejects(client.prepare(input),/公開元/);activity.source=original;
  activity.diff={...original,diff:original.diff+' '};await assert.rejects(client.prepare(input),/差分/);
  for(const [patch,reason] of [
    ['',/テキスト/],[original.diff+' '.repeat(512*1024)+'\n',/512 KiB/],
    ['diff --git a/file b/file\nGIT binary patch\n',/バイナリ/],
    ['diff --git a/link b/link\nnew file mode 120000\n',/リンク/],
    ['diff --git a/auth.json b/auth.json\nnew file mode 100644\n--- /dev/null\n+++ b/auth.json\n@@ -0,0 +1 @@\n+private\n',/認証情報/],
    [original.diff.replaceAll('add.mjs','../add.mjs'),/path|outside|index/i],
  ]){
    activity.diff={...original,diff:patch,digest:digest(patch)};await assert.rejects(client.prepare({...input,expectedDigest:digest(patch)}),reason);
  }
  assert.equal(await git('status','--porcelain'),'');assert.equal(activity.verify,0);assert.equal(activity.push,0);
  assert.ok(projects.find(input.projectId).jobs.every(j=>j.kind!=='cloud-verify'||j.status!=='done'));
});

test('failed verification, modified worktree, moved source and unrelated pull requests cannot be approved',async t=>{
  const f=await fixture(t), {activity,input}=f;activity.failVerify=true;
  await assert.rejects(f.client.prepare(input),/ビルド/);
  const failed=f.projects.find(input.projectId).jobs.find(j=>j.kind==='cloud-verify');
  await assert.rejects(f.client.publish({...input,expectedCommit:failed.commit}),/コミット/);
  activity.failVerify=false;const prepared=await f.client.prepare(input),job=prepared.project.jobs.find(j=>j.id===prepared.jobId);
  assert.equal(failed.id,job.id);assert.equal(job.attempt,2);
  await writeFile(path.join(job.workspace,'unexpected'),'other');const approve={...input,expectedCommit:job.commit};
  await assert.rejects(f.client.publish(approve),/検証用/);await rm(path.join(job.workspace,'unexpected'));
  activity.source={...activity.source,revision:'f'.repeat(40)};await assert.rejects(f.client.publish(approve),/公開元/);
  activity.pulls=[{number:4,state:'open',html_url:'https://github.com/sample/product/pull/4',head:{repo:{full_name:'other/fork'},sha:job.commit,ref:job.branch},base:{repo:{full_name:repository},ref:'main'}}];
  await assert.rejects(f.client.publish(approve),/一致/);assert.equal(activity.post,0);assert.equal(activity.push,0);
});

test('a keyword-bearing no-op cannot create a Cloud verification receipt or unlock publication',async t=>{
  const f=await fixture(t);f.activity.verificationCommand='/bin/true test';
  await assert.rejects(f.client.prepare(f.input),/テストまたはビルド/);
  const job=f.projects.find(f.input.projectId).jobs.find(row=>row.kind==='cloud-verify');
  assert.equal(job.status,'failed');assert.equal(f.activity.push,0);assert.equal(f.activity.post,0);
});

test('a stacked Cloud PR uses its verified source and only the explicitly requested local repair runs', async t => {
  const base = 'feature/published-parent', f = await fixture(t, base);
  const {projects, input, ws} = f, id = input.projectId;
  projects.gate = () => ({ok:false});
  t.after(()=>projects.close());
  const {jobId, project} = await f.client.prepare(input);
  const job = project.jobs.find(item=>item.id===jobId);
  await f.client.publish({...input,expectedCommit:job.commit});
  const pull = f.activity.pulls[0], number = pull.number;
  const target = storedPullTarget(projects.find(id),'r1',number);
  assert.equal(target.base,base); assert.equal(target.repo.base,'main');

  function observed(state, ref=base, head=job.branch) {
    return normalizePull({data:{repository:{nameWithOwner:repository,viewerPermission:'WRITE',pullRequest:{
      number, state:'OPEN', headRefOid:job.commit, headRefName:head, baseRefName:ref,
      headRepository:{nameWithOwner:repository},isDraft:false,mergeStateStatus:'CLEAN',
      commits:{nodes:[{commit:{oid:job.commit,statusCheckRollup:{state,contexts:{totalCount:1,
        nodes:[{__typename:'CheckRun',name:'CI',status:'COMPLETED',conclusion:state}]}}}}]}
    }}}},target,Date.now());
  }
  assert.equal(observed('SUCCESS').canMerge,true);
  assert.equal(observed('SUCCESS','main').mergeBlock,'target');
  assert.equal(observed('SUCCESS',base,'unrelated').mergeBlock,'target');
  await projects.mutate(value=>projects.find(id,value).pullRequests[0].github=observed('FAILURE'));
  projects.refreshPullRequest=async()=>{};
  const request={id,repoId:'r1',number,headSha:job.commit};
  await projects.update(id,jobId,(_,j)=>{j.workspace=f.cwd;});
  await assert.rejects(queueProjectRepair(projects,request),/フォルダ/);
  await projects.update(id,jobId,(_,j)=>{j.workspace=job.workspace;});
  await queueProjectRepair(projects,request);await queueProjectRepair(projects,request);
  const eligible=()=>projects.eligible(projects.find(id));
  assert.deepEqual(eligible().map(j=>j.kind),['repair']);
  const repair=eligible()[0];
  assert.equal(repair.workspace,job.workspace); assert.deepEqual(repair.dependencies,[jobId]);
  await projects.configure({id,action:'pause-repairs'}); assert.deepEqual(eligible(),[]);
  await projects.configure({id,action:'resume-repairs'});assert.deepEqual(eligible().map(j=>j.id),[repair.id]);
  await projects.configure({id,action:'pause'});assert.deepEqual(eligible(),[]);
  await queueProjectRepair(projects,request);assert.deepEqual(eligible(),[]);
  await projects.configure({id,action:'resume-repairs'});
  await writeFile(path.join(job.workspace,'ci-fix'),'fixed');
  const commit=await ws.commit(job.workspace,'CI fix');
  await projects.update(id,repair.id,(_,j)=>{j.status='done';j.commit=commit;});
  const [push]=eligible();assert.equal(push.kind,'push-repair');assert.equal(push.baseRef,base);
  ws.githubApi=async()=>({...pull,base:{...pull.base,ref:'main'}});
  await assert.rejects(pushProjectRepair(ws,id,target.repo,push,commit),/対象/);
  ws.githubApi=async()=>pull;
  await pushProjectRepair(ws,id,target.repo,push,commit);
  assert.equal(f.activity.push,2);
  await projects.update(id,push.id,(_,j)=>{j.status='done';});
  assert.deepEqual(eligible(),[]);assert.equal(projects.find(id).paused,true);
  await projects.update(id,jobId,(_,j)=>{j.cloudImport.branch='different';});
  assert.throws(()=>storedPullTarget(projects.find(id),'r1',number),/一致/);
});

test('a Cloud-only project verifies against the published base even before any local project clone exists',async t=>{
  const f=await fixture(t);
  await f.projects.mutate(value=>{
    const repo=f.projects.find(f.input.projectId,value).repositories[0];
    delete repo.cwd;delete repo.remote;delete repo.github;delete repo.baseCommit;
  });
  const result=await f.client.prepare(f.input),job=result.project.jobs.find(item=>item.id===result.jobId);
  assert.equal(job.status,'done');assert.equal(job.attempt,1);assert.ok(job.objects.endsWith('origin.git'));
  assert.match(await readFile(path.join(job.workspace,'add.mjs'),'utf8'),/=> a\+b/);
  assert.equal(f.activity.post,0);assert.equal(f.activity.push,0);
});
