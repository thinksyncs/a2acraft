import test from 'node:test';
import assert from 'node:assert/strict';
import {commandProjectId, projectChatInstruction, projectChatTarget} from '../public/project-chat-command.js';
import {handleProjectChatCommand} from '../project-chat-commands.mjs';

const head = 'a'.repeat(40);
const repository = 'example/first';
const repo = (id, github) => ({id,github,source:'https://github.com/'+github+'.git',base:'main'});
const pull = (number, github = {number,state:'open',headSha:head,baseRef:'main',fetchedAt:Date.now()}, item = repo('one',repository)) =>
  ({repoId:item.id,url:'https://github.com/'+item.github+'/pull/'+number,github});
const project = () => ({id:'p',name:'Village',jobs:[],events:[],repositories:[repo('one',repository)],pullRequests:[pull(7)]});
const chat = () => ({id:'personal',projectContextId:'former',messages:[]});
const links = {personal:'p'};

test('only explicit affirmative imperatives select project actions; status accepts questions',()=>{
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

test('merge commands hand off the exact pull request without invoking application credentials',async()=>{
  const p=project(),c=chat(),text='マージして';
  const target=projectChatTarget(p,projectChatInstruction(text)),input={requestId:'merge-command',text,target};
  let mergeCalls=0;
  const service={find:()=>p,record:async msg=>c.messages.push(msg),mergePullRequest:async()=>{mergeCalls++;}};
  await handleProjectChatCommand(service,c,input,links);
  assert.equal(mergeCalls,0);assert.equal(c.messages.length,2);
  assert.deepEqual(c.messages[0].projectInstruction,{projectId:'p',action:'merge',...target});
  assert.match(c.messages[1].text,/GitHub/);assert.match(c.messages[1].text,/https:\/\/github\.com\/example\/first\/pull\/7/);
  assert.match(c.messages[1].text,new RegExp(head));
  await handleProjectChatCommand(service,c,input,links);
  assert.equal(c.messages.length,2);assert.equal(mergeCalls,0);
});
