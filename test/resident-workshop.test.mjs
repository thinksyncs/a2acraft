import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {moduleFixture,authorizeWork} from './modules-fixture.mjs';
import {ResidentWork} from '../resident-work.mjs';
import {ConversationWorkspaces} from '../conversation-workspace.mjs';
import {delivery,organizeNote,proposals,readingChoice,readableNote,workshopView} from '../public/village-workshop.js';
import {harvest} from '../public/village-harvest.js';
import {paintVillage} from '../public/village-horizon.js';

const a='a'.repeat(64), b='b'.repeat(64);
const note=['# Water','- [ ] Label the map',...Array(10).fill('Private notebook entry'),
  '## Shore','- [ ] Count birds','~~~md','# Appendix','- [ ] fake','~~~'].join('\n');
const sample=()=>({id:'one',workMode:'work',workPermitFor:'one',workReadersFor:'one',activity:{id:'T1'},
  status:'completed',workRevisions:[a]});
function scene(chats) {
  const {counts,rows}=harvest(chats);
  const commands=[];
  const ctx={createLinearGradient(){return {addColorStop(){}};},
    fillRect(...args){commands.push([this.fillStyle,...args]);}};
  const canvas={dataset:{},getContext:()=>ctx};
  paintVillage(canvas,counts,rows.reduce((n,r)=>n+(r.deliveries||0),0));
  return JSON.stringify(commands);
}

test('WS-01/05/06 count accepted turns, hide on revoke, preserve an old workshop without inventing past deliveries',()=>{
  const c=sample(),initial=scene([c]);
  assert.equal(harvest([c]).counts.shop,1);
  assert.equal(harvest([c]).rows[0].deliveries,undefined);
  const r=delivery(c,[a,b],a,organizeNote(note).report);
  assert.equal(r.total,1);
  c.workshop=r;
  assert.notEqual(scene([c]),initial);
  assert.equal(delivery(c,[a,b],a,{}),r);
  assert.equal(delivery({...c,activity:{id:'T2'}},[]),r);
  for(const patch of [{status:'failed'},{status:'cancelled'},{error:'stop'},{workPermitFor:'different'},
    {project:{}},{workMode:'chat'}]){
    assert.equal(delivery({...c,activity:{id:'T2'},...patch},[a]),r);
  }
  assert.deepEqual(workshopView({...c,workPermitFor:'other'}),{});
  assert.deepEqual(workshopView({...c,workRevisions:[b]}),{deliveries:1});
  assert.deepEqual(workshopView({...c,workshop:{...r,owner:'other'}}),{});
  assert.equal(workshopView({...c,workReadersFor:'other'}).report,undefined);
  assert.equal(scene([c]),scene([c,c]));
});

test('WS-02/03/04 real headings and unresolved lines yield separate actions, dissent requires both interests',()=>{
  const x=organizeNote(note);
  assert.deepEqual(x.report,{lines:12,heads:2,left:2,groups:2});
  assert.deepEqual(x.sections,[{line:1,label:'Water'},{line:13,label:'Shore'}]);
  assert.deepEqual(x.pending,[{line:2,label:'Label the map'},{line:14,label:'Count birds'}]);
  assert.deepEqual(proposals(x.report),{chapter:true,queue:true,conflict:true});
  for(const [source,want] of [[note.replace('Private notebook entry',''),[false,true,false]],
    [note.replaceAll('[ ]','[x]'),[true,false,false]],
    [note.replace('## Shore','# Shore').replace('- [ ] Count birds','- [x] Count birds'),[true,true,false]],
    [note.replace('## Shore',''),[true,true,false]],
    ['```\n# hi\n- [ ] ignore\n```\n- [x] done\n- [ ]  ',[false,false,false]]]){
    const {chapter,queue,conflict}=proposals(organizeNote(source).report);
    assert.deepEqual([chapter,queue,conflict],want);
  }
  assert.equal(readingChoice(x.report,a,{version:a,mode:'pending'}),'pending');
  assert.equal(readingChoice(x.report,b,{version:a,mode:'pending'}),'none');
  assert.equal(readingChoice(organizeNote('# Overview').report,a,{version:a,mode:'pending'}),'none');
  assert.equal(readableNote({name:'A.MD',kind:'text',size:131072}),true);
  for(const patch of [{size:131073},{name:'x.csv'},{kind:'app'},{name:'x.md.exe'},{size:0}])
    assert.equal(readableNote({name:'A.MD',kind:'text',size:1,...patch}),false);
});

test('WS-01–05 a week of one file, a disagreement, a resolution, a failed turn, restart and revoke over HTTP',async t=>{
  const f=await moduleFixture(t,{localWork:true,holdTurnCompletions:true,turnDelay:30});
  const {id}=f.chats[0], target=join(f.dir,'data','workspace','chats',id,'manual.md');
  const get=s=>s.conversations.find(c=>c.id===id);
  const ok=async(route,args)=>{
    const response=await f.post(route,args);
    assert.equal(response.status,200,response.body?.error);
    return response.body;
  };
  await ok('resident-twin/configure',{enabled:false,sourceIds:[]});
  const {permit}=await ok('castle/permit',{tool:'files',id});
  await ok('conversation-mode',{id,mode:'work',permit,readers:true});
  let last=null;
  const seen=new Set();
  for(let i=1;i<=7;i++){
    await f.update({holdTurnCompletions:true});
    await ok('send',{id,text:'Edit field notes '+i,model:'fixture-model'});
    await f.until(s=>get(s).status==='running');
    const text=(i===7?note.replaceAll('[ ]','[x]'):note)+'\nRevision '+i;
    await writeFile(target,text);
    if(i===3)await writeFile(join(target,'..','photo.csv'),'day,year');
    await f.update({holdTurnCompletions:false});
    const c=get(await f.until(s=>get(s).workshop?.total===i));
    assert.equal(c.status,'completed');
    assert.equal(harvest([c]).counts.shop,1);
    seen.add(scene([c]));
    const receipt=c.workshop;
    assert.equal(receipt.report.left,i===7?0:2);
    assert.equal(proposals(receipt.report).conflict,i!==7);
    assert.doesNotMatch(JSON.stringify(receipt),/manual|Water|Private|Shore/);
    if(last)assert.notEqual((await f.post('resident-work/open',{id,version:last})).status,200);
    last=receipt.note;
    assert.equal((await ok('resident-work/open',{id,version:last})).content,text);
    assert.equal(await readFile(target,'utf8'),text);
    assert.equal(get(await f.state()).workshop.total,i);
    if(i===4) {
      await f.restart();
      assert.deepEqual(get(await f.state()).workshop,receipt);
    }
  }
  assert.equal(seen.size,7);
  await f.update({failTurnNumber:4}); // fourth turn after the restart
  await ok('send',{id,text:'Fail',model:'fixture-model'});
  await f.until(s=>get(s).status==='failed');
  assert.equal(get(await f.state()).workshop.total,7);
  await ok('conversation-mode',{id,mode:'chat'});
  assert.notEqual((await f.post('resident-work/open',{id,version:last})).status,200);
  await f.restart();
  assert.equal(harvest([get(await f.state())]).rows.length,0);
  assert.equal((await authorizeWork(f,id)).status,200);
  const restored=get(await f.state());
  assert.equal(restored.workReadersFor,undefined);
  assert.equal(restored.workshop.report,undefined);
  assert.equal(restored.workshop.total,7);
  assert.equal((await f.log()).filter(x=>x.method==='turn/start').length,8);
});

test('WS-01/02/05 no implicit readers or extra file jobs, no counting stale completions',async t=>{
  const directory=await realpath(await mkdtemp(join(tmpdir(),'workshop-')));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const c=sample();delete c.workReadersFor;
  const folder=join(directory,'chats',c.id);
  await mkdir(folder,{recursive:true});
  const files=new ResidentWork({directory,assertAvailable(){assert.fail('implicit opening');}},()=>c);
  const scope={thread:{sandbox:'workspace-write'}};
  await files.begin(c,scope);
  await writeFile(join(folder,'manual.txt'),note);
  assert.ok(await files.finish(c));
  assert.equal(c.workshop.report,undefined);
  assert.equal(c.workshop.total,1);
  assert.equal(await files.finish(c),false);
  c.activity={id:'T2'};
  await files.begin(c,scope);
  await files.finish(c);
  assert.equal(c.workshop.total,1);
  c.activity={id:'T3'};
  await files.begin(c,scope);
  await writeFile(join(folder,'manual.txt'),'updated');
  const stale=files.finish(c);
  c.activity={id:'T4'};
  assert.equal(await stale,false);
  assert.equal(c.workshop.total,1);
  const before=structuredClone(c);
  const broken=new ConversationWorkspaces({directory,save:async()=>{throw Error('disk');},guard:()=>false,changed:()=>{}});
  await assert.rejects(broken.change(c,'work',true),/disk/);
  assert.deepEqual(c,before);
});

test('WS-02/05 consent must span the work turn and cannot be restored by a later grant',async t=>{
  const directory=await realpath(await mkdtemp(join(tmpdir(),'workshop-')));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const c=sample(),folder=join(directory,'chats',c.id);
  await mkdir(folder,{recursive:true});
  let checks=0;
  const files=new ResidentWork({directory,assertAvailable(){checks++;}},()=>c);
  const scope={thread:{sandbox:'workspace-write'}};
  await files.begin(c,scope);
  await writeFile(join(folder,'one.md'),note);
  const finishing=files.finish(c);
  files.revoke(c);
  assert.ok(await finishing);
  assert.equal(checks,0);
  assert.equal(c.workshop.report,undefined);
  c.activity={id:'T2'};
  await files.begin(c,scope);
  await writeFile(join(folder,'two.md'),new Uint8Array([255,0]));
  assert.ok(await files.finish(c));
  assert.equal(c.workshop.total,2);
  assert.equal(c.workshop.report,undefined);
  assert.equal(checks,1);
});
