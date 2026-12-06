import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {ProjectService} from '../projects.mjs';
import {storedPullTarget,normalizePull} from '../project-github.mjs';

const first = 'a'.repeat(40), second = 'b'.repeat(40), merged = 'c'.repeat(40);
const repository = 'example/demo', url = 'https://github.com/example/demo/pull/8';
const input = {id:'village-project',repoId:'r1',number:8,includeDelivery:false};
const project = () => ({id:input.id,events:[],jobs:[],repositories:[{id:'r1',github:repository,
  base:'main',source:'https://github.com/example/demo.git'}],pullRequests:[{repoId:'r1',url}]});
function github(head=first, state='success', {permission='WRITE', base='main', prState='OPEN', source=repository}={}) {
  const check = {__typename:'CheckRun',name:'native build',status:'COMPLETED',conclusion:state.toUpperCase(),
    detailsUrl:'https://github.com/example/demo/actions/runs/42',completedAt:'2026-12-05T12:34:00Z'};
  return {data:{repository:{nameWithOwner:repository,viewerPermission:permission,pullRequest:{
    number:8,state:prState,isDraft:false,headRefOid:head,headRefName:'village/test/verify-r1',headRepository:{nameWithOwner:source},
    baseRefName:base,mergeStateStatus:'CLEAN',mergedAt:prState==='MERGED'?'2026-12-05T12:35:00Z':null,
    mergeCommit:prState==='MERGED'?{oid:merged}:null,updatedAt:check.completedAt,
    commits:{nodes:[{commit:{oid:head,statusCheckRollup:{state:state === 'SKIPPED'?'SUCCESS':state.toUpperCase(),contexts:{totalCount:1,nodes:[check]}}}}]}
  }}}};
}

async function fixture(t, initial=github()) {
  const dir=await mkdtemp(path.join(os.tmpdir(),'a2-pr-observation-'));
  const backend={result:initial,requests:[],readError:false,putError:false,appliedOnError:false};
  const workspaces={githubApi:async(id,args)=>{
    assert.equal(id,input.id);backend.requests.push(args);
    if(args.includes('PUT')){
      assert.deepEqual(args,['--method','PUT','repos/example/demo/pulls/8/merge','-f','sha='+backend.result.data.repository.pullRequest.headRefOid,'-f','merge_method=merge']);
      if(!backend.putError || backend.appliedOnError)backend.result=github(backend.result.data.repository.pullRequest.headRefOid,'success',{prState:'MERGED'});
      if(backend.putError)throw Error('test timeout');return {merged:true,sha:merged};
    }
    assert.equal(args[0],'graphql');assert.ok(args.includes('number=8')&&args.includes('owner=example')&&args.includes('repo=demo'));
    if(backend.readError)throw Error('HTTP 403 test-sensitive-token');return structuredClone(backend.result);
  }};
  const service = new ProjectService(dir,{workspaces});
  await service.mutate(value=>value.items.push(project()));
  t.after(async()=>{await service.close();await rm(dir,{recursive:true,force:true});});
  return {backend,service,dir,workspaces,pr:()=>service.find(input.id).pullRequests[0]};
}

test('observations require the recorded project remote and PR and never contact arbitrary targets',async t=>{
  const {service,backend}=await fixture(t);
  await assert.rejects(service.refreshPullRequest({...input,number:99}));
  await assert.rejects(service.refreshPullRequest({...input,repoId:'foreign'}));
  await assert.rejects(service.refreshPullRequest({...input,number:'8'}));
  await service.mutate(value=>{value.items[0].pullRequests[0].url='https://github.com/other/demo/pull/8';});
  await assert.rejects(service.refreshPullRequest(input));
  assert.equal(backend.requests.length,0);
});

test('head-specific checks fail, change head, disconnect and recover without reviving the preceding success',async t=>{
  const {backend,service,pr}=await fixture(t);
  await Promise.all([service.refreshPullRequest(input),service.refreshPullRequest(input)]);
  assert.equal(backend.requests.length,1);assert.equal(pr().github.canMerge,true);
  backend.result=github(second,'failure');await service.refreshPullRequest(input);
  assert.equal(pr().github.ci.status,'failure');assert.equal(pr().github.ci.checks[0].name,'native build');
  assert.equal(pr().github.headSha,second);assert.equal(pr().github.canMerge,false);assert.deepEqual(pr().githubHistory.map(x=>x.headSha),[first]);
  backend.readError=true;await service.refreshPullRequest(input);
  assert.equal(pr().github.stale,true);assert.equal(pr().github.ci.status,'failure');assert.ok(pr().github.fetchedAt);
  assert.doesNotMatch(pr().github.error,/sensitive/); assert.match(pr().github.error,/権限/);
  backend.readError=false;backend.result=github(second);await service.refreshPullRequest(input);
  assert.equal(pr().github.stale,false);assert.equal(pr().github.canMerge,true);
});

test('a newly discovered head cannot be merged by a prior approval',async t=>{
  const {backend,service,pr}=await fixture(t);await service.refreshPullRequest(input);
  backend.result=github(second);
  await assert.rejects(service.mergePullRequest({...input,headSha:first}),/コミットが更新/);
  assert.equal(pr().github.headSha,second);assert.equal(backend.requests.some(args=>args.includes('PUT')),false);
});

test('simultaneous merge requests issue one SHA-bound PUT and recover confirmed state after a restart',async t=>{
  const {backend,service,pr,dir,workspaces}=await fixture(t);await service.refreshPullRequest(input);
  await Promise.all([service.mergePullRequest({...input,headSha:first}),service.mergePullRequest({...input,headSha:first})]);
  assert.equal(pr().github.state,'merged');assert.equal(pr().github.mergeSha,merged);assert.equal(pr().mergeAttempt.status,'confirmed');
  const reopened=await new ProjectService(dir,{workspaces}).load();
  await reopened.mergePullRequest({...input,headSha:first});assert.equal(backend.requests.filter(args=>args.includes('PUT')).length,1);await reopened.close();
});

test('a dropped write response is reconciled against the provider instead of sending the merge a second time',async t=>{
  const {backend,service,pr}=await fixture(t);await service.refreshPullRequest(input);
  backend.putError=true;backend.appliedOnError=true;await service.mergePullRequest({...input,headSha:first});
  assert.equal(pr().mergeAttempt.status,'confirmed');assert.equal(backend.requests.filter(args=>args.includes('PUT')).length,1);
});

test('unconfirmed merges remain open with an explicit attempt state, local success is never inferred',async t=>{
  const {backend,service,pr}=await fixture(t);await service.refreshPullRequest(input);
  backend.putError=true;await assert.rejects(service.mergePullRequest({...input,headSha:first}));
  assert.equal(pr().github.state,'open');assert.equal(pr().mergeAttempt.status,'unconfirmed');assert.equal(pr().github.mergeSha,null);
});

test('draft, read-only, retargeted, closed, mismatched or absent/skipped-only checks never permit a merge',()=>{
  const target=storedPullTarget(project(),'r1',8);
  for(const opts of [{permission:'READ'},{base:'release'},{prState:'CLOSED'},{source:'other/fork'}]) assert.equal(normalizePull(github(first,'success',opts),target,42).canMerge,false);
  for(const edit of [p=>{p.isDraft=true;},p=>{p.commits.nodes[0].commit.oid=second;},p=>{p.commits.nodes=[];},p=>{p.commits.nodes[0].commit.statusCheckRollup.contexts.nodes[0].conclusion='SKIPPED';}]){
    const value=github();edit(value.data.repository.pullRequest);assert.equal(normalizePull(value,target,42).canMerge,false);
  }
  const result=github();result.data.repository.pullRequest.commits.nodes[0].commit.statusCheckRollup.contexts.nodes[0].detailsUrl='https://github.com.example.org/external';
  assert.equal(normalizePull(result,target,42).ci.checks[0].url,url+'/checks');
});

test('partial delivery refresh retains the previously observed proof only in timestamped history',async t=>{
  const {service,workspaces,pr}=await fixture(t);
  const readPull=workspaces.githubApi;
  let unavailable=false;
  workspaces.githubApi=async(id,args)=>{
    if(args[0]==='graphql')return readPull(id,args);
    if(args[0].includes('/actions/runs?')){
      if(unavailable)throw Error('service unavailable');
      return {total_count:1,workflow_runs:[{id:9,head_sha:first,repository:{full_name:repository},name:'build',status:'completed',conclusion:'success',updated_at:'2026-12-05T12:34:00Z'}]};
    }
    return [];
  };
  await service.refreshPullRequest({...input,includeDelivery:true});
  const prior=pr().github.delivery;
  await service.refreshPullRequest({...input,includeDelivery:true});
  assert.equal(pr().githubHistory?.length||0,0);
  unavailable=true;
  await service.refreshPullRequest({...input,includeDelivery:true});
  assert.equal(pr().github.ci.status,'success');
  assert.ok(pr().github.delivery.unavailable.includes('actions'));
  assert.equal(pr().github.delivery.evidence.length,0);
  const history=pr().githubHistory.at(-1);
  assert.ok(history.delivery.observedAt);
  assert.deepEqual(history.delivery.evidence,prior.evidence);
  assert.equal(history.delivery.evidence[0].sha,first);
});
