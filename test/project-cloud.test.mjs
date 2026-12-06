import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import os from 'node:os';
import {ProjectService} from '../projects.mjs';
import {ProjectCloud} from '../project-cloud.mjs';

const revision='a'.repeat(40), nextRevision='b'.repeat(40), slug='example/notebook';
async function setup(t) {
  const data=await mkdtemp(path.join(await realpath(os.tmpdir()),'a2-project-cloud-'));t.after(()=>rm(data,{recursive:true,force:true}));
  const calls=[],state={sha:revision,allow:true,error:false,status:'PENDING',listed:[],now:10000};
  const ws={gh:'gh',command:async(file,args)=>{
    assert.equal(file,'gh');assert.deepEqual(args.slice(0,3),['api','--hostname','github.com']);
    assert.equal(args[4],'--jq');
    if(args[3]==='repos/'+slug)return JSON.stringify({branch:'main'});
    if(args[3]==='repos/'+slug+'/pulls/18')return JSON.stringify({state:'open',repository:state.prRepo||slug,branch:'village/work',sha:state.sha,url:'https://github.com/'+slug+'/pull/18'});
    assert.equal(args[3],'repos/'+slug+'/git/ref/heads/main');return JSON.stringify({sha:state.sha,type:'commit'});
  }};
  const projects=await new ProjectService(data,{workspaces:ws,gate:()=>({ok:false})}).load();
  const create={name:'Cloud project',goal:'Private project goal, not automatically shared.',repositories:['https://github.com/'+slug],executionEnvironment:'cloud',requestId:'create-cloud'};
  const p=await projects.create(create);assert.equal(p.paused,true);assert.equal(p.jobs[0].attempt,0);
  const base={id:p.id,repoId:'r1'};
  function cloud() {return new ProjectCloud({projects,data,authorized:()=>state.allow,now:()=>state.now,
    prepare:async({workspace})=>{assert.equal(workspace,path.join(data,'cloud-control'));return {executable:'test',cwd:workspace};},
    run:async(_launch,args,body)=>{
      calls.push({args,body});
      if(args[0]==='exec'){if(state.error)throw Error('non-authoritative transport result');return 'https://chatgpt.com/codex/tasks/task-e1';}
      if(args[0]==='list')return JSON.stringify({tasks:state.listed});
      if(args[0]==='status')return `[${state.status}] A task\nRemote runner\n`;
      if(args[0]==='diff')return 'diff --git a/example b/example\n';
      throw Error('Unexpected command');
    }});}
  const client=cloud(), input={...base,...await client.preview(base),environmentId:'env-demo_123',requestId:'request-1',prompt:'Verify the CI change.'};
  return {projects,client,cloud,state,data,base,input,calls,create};
}

test('cloud project submission is explicit and durable; repeated clicks dispatch once without uploading local context',async t=>{
  const {client,projects,base,input,calls,state,create}=await setup(t);
  assert.equal((await projects.create(create)).id,base.id);
  await assert.rejects(projects.create({...create,executionEnvironment:'local'}),/登録ID/);
  await Promise.all([client.start(input),client.start(input)]);
  assert.equal(calls.filter(c=>c.args[0]==='exec').length,1);
  const submission=calls.find(c=>c.args[0]==='exec');
  assert.deepEqual(submission.args,['exec','--env','env-demo_123','--branch','main','-']);
  assert.ok(submission.body.includes(input.prompt));assert.ok(submission.body.includes(revision));assert.ok(!submission.body.includes(create.goal));
  const task=()=>projects.find(base.id).cloudTasks[0];assert.equal(task().url,'https://chatgpt.com/codex/tasks/task-e1');
  await assert.rejects(client.start({...input,prompt:'Different request'}),/送信ID/);
  await assert.rejects(client.start({...input,requestId:'second-click'}),/同じCloud/);
  await client.refresh(input);assert.equal(task().status,'queued');
  state.status='READY';await client.refresh(input);assert.equal(task().status,'completed');
  const diff='diff --git a/example b/example\n';
  assert.deepEqual(await client.diff(input),{diff,digest:createHash('sha256').update(diff).digest('hex'),providerId:'task-e1',repository:slug,branch:'main',revision});
  assert.equal((await client.preview(base)).environmentId,input.environmentId);
});

test('only current published sources in the stored project qualify; old revisions, forks and unknown PRs do not submit',async t=>{
  const {client,projects,state,input,base,calls}=await setup(t);
  state.sha=nextRevision;
  await assert.rejects(client.start(input),/公開元が更新/);
  await assert.rejects(client.start({...input,repoId:'other'}),/属する/);
  await projects.mutate(value=>projects.find(base.id,value).pullRequests.push({repoId:'r1',url:'https://github.com/'+slug+'/pull/18'}));
  assert.equal((await client.preview({...base,pullNumber:18})).branch,'village/work');
  await assert.rejects(client.preview({...base,pullNumber:19}),/保存されたPR/);
  state.prRepo='unrelated/fork';await assert.rejects(client.preview({...base,pullNumber:18}),/同じリポジトリ/);
  state.allow=false;await assert.rejects(client.preview(base),/接続/);assert.equal(calls.length,0);
});

test('uncertain submission survives restart; recovery reads only the selected Cloud environment and never redispatches',async t=>{
  const {client,cloud,projects,state,input,calls,base,data}=await setup(t);
  state.error=true;await client.start(input);assert.equal(projects.find(base.id).cloudTasks[0].status,'unknown');
  assert.equal(JSON.parse(await readFile(path.join(data,'projects.json'),'utf8')).items[0].cloudTasks[0].id,input.requestId);
  const restarted=cloud();await restarted.start(input);
  state.listed=[{id:'task-e1',environment_id:'other-env',title:input.requestId}];
  await restarted.refresh({...input,providerId:'task-e1'});assert.equal(projects.find(base.id).cloudTasks[0].providerId,null);
  state.listed=[{id:'task-e1',environment_id:input.environmentId,title:'A2ACraft '+input.requestId}];
  state.status='READY';await restarted.observePending();await restarted.observePending();
  assert.equal(projects.find(base.id).cloudTasks[0].providerId,'task-e1');assert.equal(projects.find(base.id).cloudTasks[0].status,'completed');
  assert.equal(calls.filter(c=>c.args[0]==='exec').length,1);
  assert.equal(calls.filter(c=>c.args[0]==='status').length,1);
});

test('CLI status reads PENDING despite the provider CLI exit code 1 and uses an isolated authentication home',async t=>{
  const {projects,data,base,input}=await setup(t);
  const executable=path.join(data,'cloud-fixture');
  await writeFile(executable,`#!/bin/sh\n[ "$1" = cloud ] || exit 2\n[ "$PWD" = '${data}/cloud-control' ] || exit 2\n[ "$CODEX_HOME" = '${data}/codex' ] || exit 2\ncase "$2" in list) echo '{"tasks":[]}';; exec) cat >/dev/null; echo 'https://chatgpt.com/codex/tasks/task-fixture';; status) echo '[PENDING] Work started'; exit 1;; diff) exit 8;; esac\n`,{mode:0o700});
  const cloud=new ProjectCloud({projects,data,executable,authorized:()=>true});
  await cloud.start(input);await cloud.refresh(input);
  const task=projects.find(base.id).cloudTasks[0];assert.equal(task.providerStatus,'PENDING');assert.equal(task.providerId,'task-fixture');
});
