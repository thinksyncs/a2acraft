import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {access,mkdir,mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {agentExchange} from '../agent-exchange.mjs';
import {moduleFixture} from './modules-fixture.mjs';

const mcp = fileURLToPath(new URL('../agent-exchange-mcp.mjs',import.meta.url));
const call = (method,params,id) => ({jsonrpc:'2.0',method,params,id});
function viaMcp(profile, requests) {
  const messages = [
    call('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'fixture',version:'1'}},1),
    call('notifications/initialized',{}),
    ...requests
  ];
  const child = spawnSync(process.execPath,[mcp,'--profile',profile],{
    input:messages.map(message=>JSON.stringify(message)+'\n').join(''),encoding:'utf8',timeout:10000
  });
  assert.equal(child.status,0,child.stderr);
  const [init,...replies] = child.stdout.trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(init.result.protocolVersion,'2025-11-25');
  return replies;
}

test('an MCP host can discover and use paired questions; the village only observes the exchange',async t=>{
  const app=await moduleFixture(t);
  const base=await mkdtemp(path.join(tmpdir(),'a2acraft-owner-'));
  t.after(()=>rm(base,{force:true,recursive:true}));
  const sender=path.join(base,'sender'),recipient=path.join(app.dir,'data','agent-exchange'),folder=path.join(base,'pair');
  const overview=async()=>{
    const response=await fetch(app.origin+'/api/agent-exchange');
    assert.equal(response.status,200);
    return response.json();
  };
  assert.equal((await overview()).initialized,false);
  await assert.rejects(access(recipient),{code:'ENOENT'});
  await mkdir(folder);
  const {card:a}=await agentExchange(sender,'init',{name:'Sender'});
  const {card:b}=await agentExchange(recipient,'init',{name:'Recipient'});
  await agentExchange(sender,'pair',{card:b,folder});
  await agentExchange(recipient,'pair',{card:a,folder});
  const invoke=(name,args,id=3)=>call('tools/call',{name:'village_'+name,arguments:args},id);
  const [listed,unpaired,asked] = viaMcp(sender,[
    call('tools/list',{},2),invoke('pair',{card:b,folder}),invoke('ask',{peer:b.id,id:'one',text:'Which day works?'},4)
  ]);
  assert.deepEqual(listed.result.tools.map(tool=>tool.name).sort(),['answer','ask','decline','inbox','peers','status'].map(name=>'village_'+name).sort());
  assert.equal(unpaired.error.code,-32602);
  assert.equal(asked.result.structuredContent.request.receivedAt,null);
  const before=await overview();
  assert.deepEqual(before.card,{name:'Recipient',id:b.id});
  assert.deepEqual(before.peers,[{name:'Sender',id:a.id}]);
  assert.equal(before.requests[0].question,'Which day works?');
  assert.equal(before.requests[0].receivedAt,null,'Viewing a message in the village must not sign an agent receipt');
  const [inbox,answer] = viaMcp(recipient,[invoke('inbox',{}),invoke('answer',{peer:a.id,id:'one',text:'Thursday.'},4)]);
  assert.equal(inbox.result.structuredContent.requests.length,1);
  assert.ok(inbox.result.structuredContent.requests[0].receivedAt);
  assert.equal(answer.result.structuredContent.request.state,'answered');
  await app.restart({connect:false});
  const final=await overview();
  assert.equal(final.requests.length,1);
  assert.equal(final.requests[0].response,'Thursday.');
  const [status]=viaMcp(sender,[invoke('status',{peer:b.id,id:'one'})]);
  assert.equal(JSON.parse(status.result.content[0].text).request.response,'Thursday.');
});
