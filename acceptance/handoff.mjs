#!/usr/bin/env node
// Test transport. Account and model discovery are stubs; there is no API key or
// desktop sign-in here. The actual work is sent to a Codex agent by the tester.
// Do not generate or replay the agent's answer in this transport.
import {createInterface} from 'node:readline';
import {writeFileSync,readFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=path.dirname(fileURLToPath(import.meta.url));
const job=JSON.parse(readFileSync(path.join(root,'turn.json'),'utf8'));
const send=m=>process.stdout.write(JSON.stringify(m)+'\n');
const home=path.dirname(root);
let approved;
assert.equal(process.argv[2],'app-server');
assert.equal(process.env.OPENAI_API_KEY,undefined);
assert.equal(process.env.CODEX_API_KEY,undefined);
createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);
 if(m.id===undefined)return;
 const p=m.params||{};
 let result={};
  if(m.method==='config/read')result={config:{forced_login_method:'chatgpt',cli_auth_credentials_store:'file',allow_login_shell:false,mcp_servers:{},hooks:{},features:{apps:false,plugins:false,remote_plugin:false,hooks:false,shell_snapshot:false,skill_mcp_dependency_install:false}}};
 if(m.method==='configRequirements/read')result={requirements:null};
 if(m.method==='account/read')result={account:{type:'chatgpt',planType:'pro',email:'handoff@example.invalid'}};
 if(m.method==='account/rateLimits/read')result={rateLimits:{limitId:'codex',primary:{usedPercent:0,windowDurationMins:300,resetsAt:Math.floor(Date.now()/1000)+3600}}};
 if(m.method==='model/list')result={data:[{model:'handoff-test',displayName:'Codex · テスト中継',supportedReasoningEfforts:[{reasoningEffort:'medium'}]}],nextCursor:null};
 if(m.method==='skills/list')result={data:[{cwd:p.cwds[0],errors:[],skills:[]}]};
 if(m.method==='thread/list')result={data:[],nextCursor:null};
 if(['thread/start','thread/resume'].includes(m.method)){
  assert.equal(p.approvalPolicy,'never');
  assert.equal(p.sandbox,'workspace-write');
  assert.equal(path.basename(path.dirname(p.cwd)),'chats');
  assert.equal(path.basename(path.dirname(path.dirname(p.cwd))),'workspace');
  assert.match(p.developerInstructions,/LOCAL_WORKSPACE_TASK/);
  const rules=readFileSync(path.join(p.cwd,'AGENTS.md'),'utf8');
  for(const term of ['Standing security instructions','SSH directory','Proton','VPN'])assert(rules.includes(term));
  approved=p.cwd;
  result={thread:{id:p.threadId||'work-turn'},cwd:p.cwd,approvalPolicy:'never',sandbox:{type:'workspaceWrite',writableRoots:[p.cwd],networkAccess:false,excludeTmpdirEnvVar:true,excludeSlashTmp:true}};
 }
 if(m.method==='turn/start'){
  assert.equal(p.cwd,approved);assert(approved);
  assert.equal(p.approvalPolicy,'never');
  assert(p.input.some(x=>x.type==='text'&&x.text.includes(job.task)));
  const threadId=p.threadId, turnId='request-'+job.number;
  result={turn:{id:turnId,status:'inProgress'}};
  send({method:'turn/started',params:{threadId,turn:result.turn}});
  writeFileSync(path.join(home,'order'),job.task,{flag:'wx'});
  const timer=setInterval(()=>{
   const out=path.join(home,'delivery.json');
   if(!existsSync(out))return;
   clearInterval(timer);
   const reply=JSON.parse(readFileSync(out,'utf8'));
   assert.equal(reply.number,job.number);
   assert(reply.html.length<35000&&reply.html.includes(String(job.number)));
   assert.equal(typeof reply.message,'string');
   const target=path.join(approved,'index.html');
   writeFileSync(target,reply.html,{flag:'wx'});
   const hash=createHash('sha256').update(readFileSync(target)).digest('hex');
   writeFileSync(path.join(home,'receipt'),JSON.stringify({id:path.basename(approved),hash}));
   send({method:'item/completed',params:{threadId,turnId,item:{type:'agentMessage',id:'agent-reply',text:reply.message}}});
   send({method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed',error:null}}});
  },350);
 }
 send({id:m.id,result});
});
