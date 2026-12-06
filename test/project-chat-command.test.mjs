import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {commandProjectId, projectChatInstruction, projectChatTarget} from '../public/project-chat-command.js';
import {handleProjectChatCommand} from '../project-chat-commands.mjs';
import {ProjectService} from '../projects.mjs';

const head = 'a'.repeat(40), second = 'b'.repeat(40), merge = 'c'.repeat(40);
const repository = 'example/first';
const repo = (id, github) => ({id,github,source:'https://github.com/'+github+'.git',base:'main'});
const pull = (number, github = {number,state:'open',headSha:head,baseRef:'main',fetchedAt:Date.now()}, item = repo('one',repository)) =>
  ({repoId:item.id,url:'https://github.com/'+item.github+'/pull/'+number,github});
const project = () => ({id:'p',name:'Village',jobs:[],events:[],repositories:[repo('one',repository)],pullRequests:[pull(7)]});
const chat = () => ({id:'personal',projectContextId:'former',messages:[]});
const links = {personal:'p'};

test('only explicit affirmative imperatives can trigger project writes; status accepts questions',()=>{
  for (const text of ['マージして？','マージしてください?','merge it?!','merge?','PR #7 をマージして？','マージしていい？','マージする','merge if ready','Can you merge?','fix ci?','CIエラーの修正？']) assert.equal(projectChatInstruction(text),null,text);
  for (const text of ['merge PR #7','#7 をマージしてください','PR7 マージして！']) assert.deepEqual(projectChatInstruction(text),{action:'merge',number:7},text);
  assert.deepEqual(projectChatInstruction('fix ci for PR #7'),{action:'repair',number:7});
  assert.deepEqual(projectChatInstruction('進捗は？'),{action:'status'});
  assert.deepEqual(projectChatInstruction('status?'),{action:'status'});
});

test('selection accounts for missing snapshots and duplicate numbers in separate repositories',()=>{
  const p=project(), secondRepo=repo('two','example/second'), request=text=>projectChatTarget(p,projectChatInstruction(text));
  p.repositories.push(secondRepo);
  p.pullRequests.push(pull(8,null,secondRepo));
  assert.equal(request('merge'),null);
  assert.equal(request('merge PR #7').repository,repository);
  assert.equal(request('merge PR #8'),null);
  p.pullRequests[1]=pull(7,null,secondRepo);
  assert.equal(request('merge PR #7'),null);
  p.pullRequests[1]=pull(8,{state:'merged',stale:true},secondRepo);
  assert.equal(request('merge'),null);
  p.pullRequests[1].github.stale=false;
  p.pullRequests[1].github.fetchedAt=Date.now()-360000;
  assert.equal(request('merge'),null);
  p.pullRequests[1].github.fetchedAt=Date.now();
  assert.equal(request('merge').number,7);
  p.pullRequests[0].github.stale=true;
  assert.equal(request('merge PR #7'),null);
});

test('personal district links scope reads; stale, missing and unverified evidence is labeled',async()=>{
  const p=project(), c=chat(), lookups=[];
  p.pullRequests[0].github.fetchedAt=Date.now()-360000;
  p.pullRequests.push(pull(8,null),pull(9,{headSha:head,state:'open',stale:true,fetchedAt:Date.now()}),pull(10,{headSha:head,state:'open'}));
  const service={find:id=>{lookups.push(id);return p;},record:async message=>c.messages.push(message)};
  assert.equal(commandProjectId(c,links),'p');
  assert.equal(commandProjectId(c,{}),'former');
  assert.equal(commandProjectId({...c,project:{id:'job'}},links),'');
  await handleProjectChatCommand(service,c,{text:'status?',requestId:'read',locale:'en'},links);
  assert.deepEqual(lookups,['p']);
  assert.deepEqual(c.messages[0].projectInstruction,{projectId:'p',action:'status'});
  assert.equal(c.messages[1].text.match(/update unavailable/g).length,3);
  assert.match(c.messages[1].text,/pull\/8 · unverified/);
});

test('an old unfinished receipt cannot authorize a new target; receipt persistence precedes writes',async()=>{
  const p=project(),c=chat(),text='merge',target=projectChatTarget(p,projectChatInstruction(text));
  const service={find:()=>p,record:async()=>{throw Error('disk full');},mergePullRequest:()=>assert.fail('merge not authorized')};
  await assert.rejects(handleProjectChatCommand(service,c,{text,target,requestId:'write'},links),/disk full/);
  c.messages.push({id:'project-command:write',text,role:'user'});
  await assert.rejects(handleProjectChatCommand(service,c,{text,target,requestId:'write'},links),/対象/);
});

test('a lost chat reply and restart reconcile the original PR with a new provider read and one exact merge',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'a2-command-retry-'));
  const p=project(), c=chat(), actions=[];
  let merged=false, failReply=true;
  const workspaces={githubApi:async(_id,args)=>{
    if(args.includes('PUT')){
      assert.deepEqual(args,['--method','PUT','repos/example/first/pulls/7/merge','-f','sha='+head,'-f','merge_method=merge']);
      assert.equal(merged,false);assert.equal(c.messages[0].projectInstruction.headSha,head);
      actions.push('merge');merged=true;return {merged:true,sha:merge};
    }
    assert.equal(args[0],'graphql');assert.ok(args.includes('number=7'));actions.push('read');
    const check={__typename:'CheckRun',name:'build',status:'COMPLETED',conclusion:'SUCCESS'};
    return {data:{repository:{nameWithOwner:repository,viewerPermission:'WRITE',pullRequest:{number:7,state:merged?'MERGED':'OPEN',isDraft:false,
      headRepository:{nameWithOwner:repository},headRefName:'working',headRefOid:head,baseRefName:'main',mergeStateStatus:'CLEAN',
      mergedAt:merged?new Date().toISOString():null,mergeCommit:merged?{oid:merge}:null,
      commits:{nodes:[{commit:{oid:head,statusCheckRollup:{state:'SUCCESS',contexts:{totalCount:1,nodes:[check]}}}}]}}}}};
  }};
  const record=async msg=>{
    if(msg.role==='assistant'&&failReply)throw Error('simulated lost chat acknowledgement');
    c.messages.push(msg);
  };
  let service=new ProjectService(dir,{workspaces,record});
  t.after(async()=>{await service.close();await rm(dir,{force:true,recursive:true});});
  await service.mutate(value=>value.items.push(p));
  await service.refreshPullRequest({id:'p',repoId:'one',number:7,includeDelivery:false});
  const text='マージして',target=projectChatTarget(service.find('p'),projectChatInstruction(text)),input={requestId:'merge-command',text,target};
  await assert.rejects(handleProjectChatCommand(service,c,input,links),/lost chat/);
  assert.equal(merged,true);
  assert.deepEqual(c.messages[0].projectInstruction,{projectId:'p',action:'merge',...target});
  await service.mutate(value=>value.items[0].pullRequests.push(pull(8)));
  await service.close();
  service=await new ProjectService(dir,{workspaces,record}).load();
  failReply=false;
  const before=actions.length;
  await assert.rejects(handleProjectChatCommand(service,c,{...input,target:{...target,headSha:second}},links));
  await assert.rejects(handleProjectChatCommand(service,c,{...input,target:projectChatTarget(service.find('p'),projectChatInstruction(text))},links));
  assert.equal(actions.length,before);
  await Promise.all([handleProjectChatCommand(service,c,input,links),handleProjectChatCommand(service,c,input,links)]);
  assert.deepEqual(actions.slice(before),['read']);
  assert.equal(actions.filter(x=>x==='merge').length,1);
  assert.equal(c.messages.length,2);
  assert.match(c.messages[1].text,/example\/first #7/);
  await handleProjectChatCommand(service,c,input,links);
  assert.deepEqual(actions.slice(before),['read']);
  await assert.rejects(handleProjectChatCommand(service,c,input,{personal:'another'}));
});
