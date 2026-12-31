import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile, symlink, link, mkdtemp, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {ConversationWorkspaces} from '../conversation-workspace.mjs';
import {ResidentWork, previewHeaders} from '../resident-work.mjs';
import {projectVillage} from '../public/village-model.js';
import {moduleFixture, authorizeWork} from './modules-fixture.mjs';

async function fixture(t) {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'resident-test-')));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const workspaces = new ConversationWorkspaces({directory, guard:()=>false, changed:()=>{}, save:async()=>{}});
  const chats = ['a','b'].map(id=>({id, title:'Night', characterName:'Aoba', status:'idle', messages:[{role:'user',text:'Hello'}]}));
  for (const c of chats) await workspaces.change(c,'work');
  const work = new ResidentWork(workspaces, id=>chats.find(c=>c.id===id));
  return {work, workspaces, chats, root:path.join(directory,'chats','a')};
}

test('versions are bound to the resident, file revision, current permission and one preview', async t => {
  const {work,workspaces,chats:[a,b],root} = await fixture(t);
  const file = path.join(root,'index.html');
  await writeFile(file,'<b>first</b>');
  await writeFile(path.join(workspaces.snapshot(b).cwd,'index.html'),'<b>second</b>');
  const [row] = await work.list(a);
  assert.equal(row.fromWork,false);
  await assert.rejects(work.use(b,row.version));
  await assert.rejects(work.use(a,'../b/index.html'));
  assert.equal((await work.use(a,row.version,true)).content,'<b>first</b>');
  const issue = async () => (await work.use(a,row.version)).preview.split('/').pop();
  const token = await issue();
  assert.equal(await work.preview(token),'<b>first</b>');
  await assert.rejects(work.preview(token));
  assert.match(previewHeaders['Content-Security-Policy'],/sandbox allow-scripts;/);
  assert.doesNotMatch(previewHeaders['Content-Security-Policy'],/allow-same-origin/);
  assert.match(previewHeaders['Content-Security-Policy'],/connect-src 'none'/);
  const pending = await issue();
  await workspaces.change(a,'chat');
  await assert.rejects(work.preview(pending));
  await assert.rejects(work.list(a));
  await workspaces.change(a,'work');
  await writeFile(file,'<b>revised document</b>');
  await assert.rejects(work.use(a,row.version));
  a.workPermitFor = b.id;
  await assert.rejects(work.list(a));
});

test('only intended files in the chat and its output folders can be read', async t => {
  const {work,chats:[a],root} = await fixture(t);
  await mkdir(path.join(root,'dist'));
  await writeFile(path.join(root,'dist','notes.txt'),'実際の本文');
  for (const file of ['.secret.txt','private-notes.txt','tool.mjs','credentials.md','copy.md']) await writeFile(path.join(root,file),'sample');
  await writeFile(path.join(root,'big.txt'),Buffer.alloc(2*1024*1024+1));
  await symlink(path.join(root,'dist','notes.txt'),path.join(root,'alias.md'));
  await symlink(path.join(root,'dist'),path.join(root,'outputs'));
  await link(path.join(root,'copy.md'),path.join(root,'hardlink.md'));
  const list = await work.list(a);
  assert.deepEqual(list.map(f=>f.name), ['dist/notes.txt']);
  assert.equal((await work.use(a,list[0].version)).content,'実際の本文');
  a.project = {id:'elsewhere'};
  await assert.rejects(work.list(a));
});

test('workspace evidence builds a site without claiming that the app passed tests', async t => {
  const {work,workspaces,chats:[a],root} = await fixture(t);
  const start = async readOnly => {
    a.activity = {id:'next'};
    await work.begin(a,workspaces.snapshot(a,{readOnly}));
  };
  await start(true);
  await writeFile(path.join(root,'before.txt'),'Earlier');
  a.status = 'completed';
  assert.equal(await work.finish(a),false);
  await start(false);
  await writeFile(path.join(root,'index.html'),'New');
  assert.equal(await work.finish(a),true);
  const rows = await work.list(a);
  assert.deepEqual(rows.filter(r=>r.fromWork).map(r=>r.name),['index.html']);
  const [site] = projectVillage([a]).projects;
  assert.equal(site.stage,'complete');
  assert.equal(site.source,'workspace');
  assert.deepEqual(a.activity.workRevisions, [rows.find(r=>r.fromWork).version]);
  assert.equal(site.evidence[0].kind,'workspace');
  assert.equal(projectVillage([a]).stats.stages.complete,1);
  assert.equal(projectVillage([a],[{conversationId:a.id,kind:'software',stage:'testing'}]).projects[0].stage,'testing');
  assert.equal(projectVillage([a],[{conversationId:a.id,kind:'resident',stage:'auto'}]).projects.length,0);
  await start(false);
  a.activity = {id:'newer'};
  await writeFile(path.join(root,'index.html'),'Replaced');
  assert.equal(await work.finish(a),false);
  assert.equal((await work.list(a)).some(r=>r.fromWork),false);
});

test('failed, interrupted and unchanged work never completes the building from old files',async t=>{
  const {work,workspaces,chats:[chat],root}=await fixture(t);
  const target=path.join(root,'index.html');
  chat.activity={id:'first'};
  await work.begin(chat,workspaces.snapshot(chat));
  await writeFile(target,'first delivery');
  chat.status='completed';
  assert.ok(await work.finish(chat));
  const revisions=chat.workRevisions;
  for(const status of ['starting','running','stopping','failed','cancelled']){
    chat.status=status;
    assert.notEqual(projectVillage([chat]).projects[0].stage,'complete');
  }
  chat.activity={id:'second'};
  chat.status='completed';
  await work.begin(chat,workspaces.snapshot(chat));
  await work.finish(chat);
  assert.deepEqual(chat.workRevisions,revisions);
  assert.deepEqual(chat.activity.workRevisions,[]);
  assert.notEqual(projectVillage([chat]).projects[0].stage,'complete');
  chat.activity={id:'third'};
  await work.begin(chat,workspaces.snapshot(chat));
  await writeFile(target,'another delivery');
  await work.finish(chat);
  assert.notDeepEqual(chat.activity.workRevisions,revisions);
  assert.equal(projectVillage([chat]).projects[0].stage,'complete');
});

test('0.4.36 history only credits the matching revision inside the completed activity',async t=>{
  const {work,chats:[chat],root}=await fixture(t);
  const file=path.join(root,'index.html');
  await writeFile(file,'previous delivery');
  const [{version,modified}]=await work.list(chat);
  chat.status='completed'; chat.workRevisions=[version];
  const recent={startedAt:modified-500,completedAt:modified+500};
  chat.activity={...recent};
  assert.ok(await work.restoreActivity(chat));
  assert.equal(projectVillage([chat]).projects[0].stage,'complete');
  assert.equal(await work.restoreActivity(chat),false);
  chat.activity={...recent,startedAt:modified+1};
  await work.restoreActivity(chat);
  assert.deepEqual(chat.activity.workRevisions,[]);
  chat.activity={...recent};
  await writeFile(file,'updated outside the app');
  await work.restoreActivity(chat);
  assert.deepEqual(chat.activity.workRevisions,[]);
  chat.activity={...recent};
  delete chat.workPermitFor;
  assert.equal(await work.restoreActivity(chat),false);
});

test('server indexes real files from the assigned turn directory and reopens them after restart', async t => {
  const f = await moduleFixture(t,{localWork:true,holdTurnCompletions:true});
  const [{id}, other] = f.chats;
  const files = () => f.post('resident-work/list',{id});
  assert.equal((await files()).status,400);
  assert.equal((await authorizeWork(f,id)).status,200);
  assert.equal((await f.post('send',{id,model:'fixture-model',text:'Night desk',requestId:'file-check'})).status,200);
  assert.equal((await files()).status,400);
  const {params} = (await f.log()).find(x=>x.method==='turn/start');
  assert.equal(path.basename(params.cwd),id);
  assert.match(await readFile(path.join(params.cwd,'AGENTS.md'),'utf8'),/Standing security instructions/);
  await writeFile(path.join(params.cwd,'index.html'),'<p>Night desk</p>');
  await f.update({holdTurnCompletions:false});
  await f.until(s=>s.conversations.some(c=>c.id===id&&c.status==='completed'&&c.workRevisions?.length===1));
  const [file] = (await files()).body.files;
  assert.equal(file.fromWork,true);
  assert.equal(file.name,'index.html');
  await f.restart({connect:false});
  assert.deepEqual((await files()).body.files,[file]);
  const open = chatId => f.post('resident-work/open',{id:chatId,version:file.version,source:true});
  assert.equal((await open(id)).body.content,'<p>Night desk</p>');
  assert.equal((await open(other.id)).status,400);
  await f.post('conversation-mode',{id,mode:'chat'});
  assert.equal((await open(id)).status,400);
});

test('resident documents receive neither desktop bridge', async () => {
  const {runInNewContext} = await import('node:vm');
  const code = name => readFile(new URL('../' + name,import.meta.url),'utf8');
  const location = new URL('http://127.0.0.1:4317/api/resident-work/view/sample');
  const window = {top:{}};
  runInNewContext(await code('src-tauri/bridge.js'),{window,location});
  assert.equal(window.desktop,undefined);
  const preload = await code('electron/preload.cjs');
  for (const page of [location, new URL('/',location)]) {
    runInNewContext(preload, {
      location:page, process:{isMainFrame:false,platform:'darwin'},
      require:()=>({contextBridge:{exposeInMainWorld:()=>assert.fail('subframe received desktop access')}})
    });
  }
});
