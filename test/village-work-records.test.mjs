import test from 'node:test';
import assert from 'node:assert/strict';
import {projectVillageWorkRecords} from '../public/village-work-records.js';
import {villageDemoActivityState, villageDemoChats} from '../public/village-demo.js';

const now = Date.UTC(2026, 11, 6, 5);
const head = '1'.repeat(40), merged = '2'.repeat(40), old = '3'.repeat(40);
const url = 'https://github.com/town/tools/pull/2';
function fixture(github, projectChanges = {}) {
  const project = {id: 'project', name: 'Tools', goal: 'Repair login', repositories: [{id: 'r1', name: 'tools'}],
    jobs: [{id: 'publish', kind: 'publish', title: 'Publish the work', status: 'done', repoId: 'r1', url, conversationId: 'owner'}],
    pullRequests: [{repoId: 'r1', url, createdAt: now - 50000, github}], ...projectChanges};
  return {projects: {items: [project]}};
}
const snapshot = fields => ({headSha: head, state: 'open', baseRef: 'main', headRef: 'fix', fetchedAt: now, updatedAt: now - 1000, ...fields});
const record = (gh, options = {}) => projectVillageWorkRecords(fixture(gh), [], {now, ...options})[0];

test('the tracked PR differentiates an unqueried PR, failed CI, waiting for review, merging and release', () => {
  assert.equal(record(null).stage, 'PR作成済み・状態未取得');
  const failed = record(snapshot({ci: {status:'failure', checks:[{name:'macOS smoke',status:'failure',url:url+'/checks'}]}}));
  assert.equal(failed.stage, 'CI失敗');
  assert.ok(failed.evidence.some(row => row.label === 'macOS smoke' && row.url === url+'/checks'));
  assert.equal(record(snapshot({ci:{status:'success'}})).stage, 'CI成功・PR確認待ち');
  assert.equal(record(snapshot({ci:{status:'success'},canMerge:true})).needsDecision,true);
  assert.equal(record(snapshot({ci:{status:'success'},canMerge:true}),{offline:true}).needsDecision,false);
  assert.equal(record(snapshot({state:'closed',ci:{status:'success'}})).stage, 'マージせず終了');
  assert.equal(record(snapshot({ci:{status:'success',headSha:old}})).stage, 'PRあり・CI未確認');
  const gh = snapshot({state:'merged',mergeSha:merged,mergedAt:now,delivery:{evidence:[
    {kind:'release',sha:old,status:'success',label:'v0.4.29'}, {kind:'installation',sha:head,status:'success',label:'PR build'}]}});
  assert.equal(record(gh).stage, 'mainにマージ済み');
  assert.ok(!record(gh).evidence.some(row => row.detail.includes('v0.4.29')));
  gh.delivery.evidence.push({kind:'deployment',sha:merged,status:'success',label:'github-pages',at:now});
  assert.equal(record(gh).stage, 'Web公開済み');
  gh.delivery.evidence.push({kind:'web-test',sha:merged,status:'success',label:'Public site',at:now});
  assert.equal(record(gh).stage,'Web公開済み・操作確認済み');
  gh.delivery.evidence.push({kind:'asset',sha:merged,status:'success',label:'App.zip'},
    {kind:'release',sha:merged,status:'success',label:'v0.4.30'});
  assert.equal(record(gh).stage, 'リリース公開済み');
  gh.delivery.evidence.push({kind:'signature',sha:merged,status:'success'},{kind:'notarization',sha:merged,status:'success'});
  assert.equal(record(gh).stage, 'リリース公開済み');
  const binary = {sha:merged,status:'success',url:'https://github.com/town/tools/actions/runs/5/job/11',detail:`App.zip · macos-15 · sha256:${'a'.repeat(64)}`};
  gh.delivery.evidence.push({...binary,kind:'download'}, {...binary,kind:'installation',url:binary.url + '2'});
  assert.equal(record(gh).stage, 'リリース公開済み');
  gh.delivery.evidence.push({...binary,kind:'installation'});
  assert.equal(record(gh).stage, '配布版の起動確認済み');
});

test('a failed or expired poll keeps last known evidence and observations, never fabricates a review time', () => {
  for (const [gh, options] of [
    [snapshot({ci:{status:'success'},fetchedAt:now - 301000}), {}],
    [snapshot({ci:{status:'success'},stale:true,error:'Network interrupted',attemptedAt:now}), {}],
    [snapshot({state:'merged',mergeSha:merged}), {offline:true}],
  ]) {
    const item = record(gh, options);
    assert.equal(item.stale,true); assert.equal(item.status,'unknown');
    assert.equal(item.observedAt,gh.fetchedAt); assert.equal(item.updatedAt,gh.updatedAt);
    assert.ok(item.evidence.some(row=>row.detail===head));
  }
  const legacy = record(null);
  assert.equal(legacy.observedAt,null);
  assert.deepEqual(projectVillageWorkRecords({projects:{items:[null,{}, {id:'old',jobs:null}]}}, [null,{}]),[]);
});

test('project requests, answers, previous work and private conversations retain owner, membership and source evidence', () => {
  const state = fixture(null,{jobs:[{id:'task',title:'Repair',task:'Fix the login button',role:'Engineer',kind:'implement',status:'blocked',
    repoId:'r1',conversationId:'owner',branch:'fix-login',checks:[{command:'npm test',exitCode:1,at:now-4000}],
    artifacts:[{title:'Report',target:'report.md'},{title:'Untrusted link',target:'javascript:alert(1)'}]}],
    events:[{id:'decision',jobId:'task',kind:'question',status:'open',question:'Which account?',updatedAt:now-3000}]});
  const chats = [{id:'owner',characterName:'Luca',status:'completed',messages:[]}, {id:'other',title:'Repair',status:'completed',messages:[
    {role:'user',text:'First draft'}, {role:'assistant',text:'Old reply'}, {role:'user',text:'Second draft'}, {role:'assistant',text:'Your corrected draft'}]},
    {id:'unused',status:'idle',messages:[]}];
  const records=projectVillageWorkRecords(state,chats,{now});
  assert.equal(records.length,3);
  const [job]=records;
  const chat = records.find(record=>record.request==='Second draft');
  assert.equal(job.request,'Fix the login button'); assert.equal(job.owner,'Luca'); assert.equal(job.eventId,'decision');
  assert.equal(job.stage,'回答待ち'); assert.equal(job.updatedAt,now-3000);
  assert.equal(job.needsDecision,true);
  assert.equal(job.nextAction,'Which account?');
  assert.ok(job.evidence.some(row=>row.detail==='Which account?')); assert.ok(job.evidence.some(row=>row.detail==='npm test · exit 1'));
  assert.ok(job.evidence.every(row=>row.url===null));
  assert.equal(chat.request,'Second draft'); assert.equal(chat.stage,'返答を受信'); assert.equal(chat.observedAt,null);
  assert.deepEqual(chat.evidence.map(row=>row.detail),['Your corrected draft']); assert.equal(chat.projectId,null);
});

test('recorded PR data does not leak to another repository publish job', () => {
  const state=fixture(snapshot({ci:{status:'success'}}));
  state.projects.items[0].jobs[0].url='https://github.com/town/other/pull/2';
  const [row]=projectVillageWorkRecords(state,[],{now});
  assert.equal(row.stage,'工程完了');assert.equal(row.prUrl,undefined);
});

test('a retry keeps old job evidence but only the latest result for the same published ZIP and OS sets its stage', () => {
  const verifier='https://github.com/town/tools/actions/runs/';
  const target={sha:merged,detail:'A.zip · macos-15 · sha256:'+'f'.repeat(64)};
  const step=(run,kind,status,at,label=kind)=>({...target,label,kind,status,at,url:verifier+run+'/job/12'});
  const rows=[step(1,'download','success',now-200),step(1,'signature','failure',now-190,'ad hoc · macos-15')];
  const gh=snapshot({state:'merged',mergeSha:merged,delivery:{evidence:rows}});
  assert.equal(record(gh).stage,'公開ZIPにアドホック署名');
  rows.push(step(2,'download','success',now-80),step(2,'installation','success',now-50));
  const later=record(gh);
  assert.equal(later.stage,'配布版の起動確認済み');
  assert.ok(later.evidence.some(item=>item.detail.includes('ad hoc')));
  gh.delivery.evidence=[step(3,'candidate-signature','success',now-15),step(3,'candidate-notarization','running',now-10)];
  assert.equal(record(gh).stage,'配布候補は署名済み・公証中');
});

test('a Cloud job is independent of a local job and needs provider confirmation before displaying success', () => {
  const task = {id:'dispatch-1',title:'Cloud review',status:'completed',createdAt:now-2000,checkedAt:now,
    repository:'town/tools',revision:head,environmentId:'mac-test',branch:'main'};
  const state = fixture(null,{cloudTasks:[task]});
  const find = () => projectVillageWorkRecords(state,[],{now}).find(row=>row.cloudTaskId);
  assert.equal(find().status,'unknown');
  task.providerId='job-101';task.url='https://chatgpt.com/codex/tasks/job-101';
  assert.equal(find().stage,'Cloud作業完了'); assert.equal(find().owner,'mac-test');
  assert.ok(find().evidence.some(row=>row.url===task.url));
  task.status='running';task.checkedAt=now-301000;
  assert.equal(find().stale,true);
});

test('a job links only to recorded predecessors and an attachment-only request remains attributable', () => {
  const state = fixture(null, {jobs:[
    {id:'plan', title:'Design', role:'Designer', status:'done'},
    {id:'verify', title:'Check', status:'queued', dependencies:['plan','missing']},
  ]});
  const [queued, completed, request] = projectVillageWorkRecords(state,[{id:'incoming',projectContextId:'project',title:'Screenshot',status:'completed',messages:[
    {role:'user',text:'',attachments:[{name:'screen.png'}]}, {role:'assistant',text:'I see the error.'},
  ]}], {now});
  assert.equal(queued.jobId,'verify');
  assert.deepEqual(queued.dependencies,[{id:'project:project:plan',title:'Design',owner:'Designer'}]);
  const chat = [completed,request].find(row=>row.conversationId==='incoming');
  assert.equal(chat.projectId,'project'); assert.equal(chat.projectName,'Tools');
  assert.ok(chat.evidence.some(row=>row.label==='依頼の添付' && row.detail==='screen.png'));
});

test('a sample quest exposes its real source and ordered assignments, and historical work cannot claim to be active', () => {
  const state = villageDemoActivityState({});
  const chats = villageDemoChats();
  const activities = () => projectVillageWorkRecords(state,chats,{now}).filter(row=>row.activity);
  const rows = activities();
  assert.equal(rows.length,4);
  const running = rows.find(row=>row.status==='running');
  assert.equal(running.activity.todoId,'village-sample-work');
  assert.equal(running.activity.questId,state.party.quest.id);
  assert.equal(running.conversationId,state.party.quest.steps[1].conversationId);
  assert.ok(running.evidence.some(row=>row.detail.includes(state.party.quest.steps[0].output)));
  assert.ok(rows.some(row=>row.status==='queued'));
  const paused = rows.find(row=>row.status==='attention');
  assert.equal(paused.nextAction,'次は画面の崩れを確認します。');
  assert.ok(paused.evidence.some(item=>item.detail.endsWith(paused.nextAction)));
  assert.ok(rows.some(row=>row.status==='completed'));
  state.party.quest = null;
  assert.equal(activities().find(row=>row.activity.todoId==='village-sample-work').status,'unknown');
});

test('a next step comes from the matching interrupted run and does not replace stale or uncertain guidance', () => {
  const job = {id:'prepare',status:'blocked',error:'Blocked while testing v2.4. Next step: check v2.3 first. Only resume if it passes.'};
  const state = fixture(null,{jobs:[job]});
  const run = {id:'retry',questId:'q2',status:'paused',error:'No handoff was recorded.'};
  state.todos = {items:[{id:'receipt',title:'Delivery',assignee:{type:'party'},runs:[
    {id:'first',questId:'q1',status:'paused',error:'Next, obsolete instruction.'},run
  ]}]};
  const read = kind => projectVillageWorkRecords(state,[],{now}).find(r=>r.id.startsWith(kind+':')).nextAction;
  assert.equal(read('activity'),'依頼を開いて中断の経緯を確認する');
  assert.equal(read('project'),'Next step: check v2.3 first. Only resume if it passes.');
  run.error = 'Paused at review. Next, confirm the current document.';
  assert.equal(read('activity'),'Next, confirm the current document.');
  run.status = 'running'; // A saved running snapshot without a live runner is unverified.
  assert.equal(read('activity'),'依頼の実行記録を確認する');
  state.projects.items[0].events = [{jobId:'prepare',kind:'uncertain',status:'open'}];
  assert.equal(read('project'),'作業ログと実行先を照合する');
});

test('the village tracks current district membership after a move and Cloud setup without local placeholder jobs', () => {
  const state = fixture(null, {executionEnvironment:'cloud', paused:true, jobs:[
    {id:'prepare',kind:'prepare',attempt:0,status:'queued'}, {id:'plan',kind:'plan',attempt:0,status:'queued'},
  ]});
  state.world = {links:{c:'project'}};
  const chat = {id:'c',projectContextId:'original',status:'completed',messages:[{role:'user',text:'A question'},{role:'assistant',text:'An answer'}]};
  let rows = projectVillageWorkRecords(state,[chat],{now});
  assert.equal(rows.length,2);
  assert.equal(rows[0].id,'cloud-setup:project');
  assert.equal(rows[1].conversationId,'c');
  assert.equal(rows[1].projectId,'project');
  state.projects.items[0].cloudTasks = [{id:'cloud-1',status:'queued',providerId:'id',title:'Implement',createdAt:now}];
  rows = projectVillageWorkRecords(state,[],{now});
  assert.deepEqual(rows.map(row=>row.id),['cloud:project:cloud-1']);
});

test('the original request and its attachments retain an exact message link when the chat takes another task', () => {
  const chat = {id:'c',title:'Troubleshoot',status:'running',updatedAt:now,messages:[
    {id:'initial',role:'user',text:'Fix the login button',attachments:[{name:'before.png'}]},
    {id:'steer',role:'user',text:'It happens on macOS',steer:true},
    {id:'reply',role:'assistant',text:'I have updated the button.'},
    {id:'new',role:'user',text:'Run tests'}, {role:'assistant',channel:'analysis',text:'Internal text'},
  ]};
  const rows=projectVillageWorkRecords({},[chat],{now});
  assert.deepEqual(rows.map(row=>row.sourceMessageAnchor),['new','initial']);
  assert.equal(rows[0].status,'running'); assert.equal(rows[1].status,'completed');
  assert.ok(rows[1].evidence.some(item=>item.detail==='before.png'));
  assert.ok(rows[1].evidence.some(item=>item.detail==='It happens on macOS'));
  assert.ok(!JSON.stringify(rows).includes('Internal text'));
  const oldId=rows[1].id;
  chat.messages.splice(3); chat.status='completed';
  assert.equal(projectVillageWorkRecords({},[chat],{now})[0].id,oldId);
});

test('UX measurements and screenshots link to the recorded artifact, an absent measurement stays absent', () => {
  const run='https://github.com/town/tools/actions/runs/506';
  const gh=snapshot({ci:{status:'failure'},delivery:{evidence:[
    {kind:'actions',status:'failure',sha:head,label:'Pages',detail:'pull_request · failure',url:run},
    {kind:'ux',status:'unknown',sha:head,label:'visual-ux',detail:'Pages · failure',url:run+'/artifacts/66'},
    {kind:'ux',status:'success',sha:old,label:'old measurements',url:run+'/artifacts/65'},
  ]}});
  const row=record(gh);
  assert.equal(row.stage,'CI失敗');
  assert.ok(row.evidence.some(item=>item.url===url+'/commits/'+head));
  assert.ok(row.evidence.some(item=>item.url===url+'/files'));
  assert.ok(row.evidence.some(item=>item.url===run));
  const artifact=row.evidence.find(item=>item.url===run+'/artifacts/66');
  assert.match(artifact.detail,/visual-ux/);
  assert.doesNotMatch(artifact.detail,/成功|クリック/);
  assert.ok(!row.evidence.some(item=>item.url===run+'/artifacts/65'));
});

test('a merge request and a release from a different revision remain separate evidence', () => {
  const gh = snapshot({mergeBlock:'read-only',ci:{status:'success'},delivery:{latestRelease:{tag:'v1',sha:old,url:'https://github.com/town/tools/releases/tag/v1'}}});
  const state = fixture(gh);
  state.projects.items[0].pullRequests[0].mergeAttempt={headSha:head,status:'requested',requestedAt:now-50};
  const [row]=projectVillageWorkRecords(state,[],{now});
  assert.equal(row.stage,'CI成功・マージ権限待ち');
  assert.ok(row.evidence.some(e=>e.label==='マージ依頼' && e.detail.includes('未確認')));
  assert.ok(row.evidence.some(e=>e.label==='別コミットの最新リリース' && e.detail.includes(old)));
});

test('a missing delivery observation preserves its last source without marking the current commit as released', () => {
  const state = fixture(snapshot({state:'merged',mergeSha:merged,delivery:{evidence:[],unavailable:['release']}}));
  const last = now - 12345, eventTime = now - 54321, downloadUrl='https://github.com/town/tools/releases/tag/v1';
  const release = {kind:'release',status:'success',sha:merged,label:'v1',detail:'release',url:downloadUrl,at:eventTime};
  const previous = snapshot({state:'merged',mergeSha:merged,delivery:{observedAt:last,evidence:[release]}});
  const pr=state.projects.items[0].pullRequests[0];
  pr.githubHistory=[previous,previous];
  const [row]=projectVillageWorkRecords(state,[],{now});
  assert.equal(row.stage,'mainにマージ済み');
  const historical=row.evidence.filter(item=>item.url===downloadUrl);
  assert.equal(historical.length,1);
  assert.match(historical[0].label,/過去の記録/);
  assert.ok(historical[0].detail.includes(new Date(last).toISOString()));
  assert.equal(historical[0].at,eventTime);
  pr.github.delivery.evidence=[release];
  const current = projectVillageWorkRecords(state,[],{now})[0];
  assert.equal(current.stage,'リリース公開済み');
  assert.ok(!current.evidence.some(item=>item.url===downloadUrl && item.label.includes('過去')));
});

test('a verified Cloud change keeps its original task and only its own published PR', () => {
  const cloudTask = {id:'source',providerId:'task_7',repoId:'r1',title:'Fix login',status:'completed'};
  const verify = {id:'cloud-7',kind:'cloud-verify',repoId:'r1',status:'done',publishUrl:url,
    cloudImport:{taskId:'source',providerId:'task_7'}};
  const local = {id:'publish',kind:'publish',repoId:'r1',status:'done'};
  const state = fixture(null,{jobs:[verify,local],cloudTasks:[cloudTask],
    pullRequests:[{repoId:'r1',jobId:'cloud-7',url,github:snapshot({ci:{status:'failure'}})}]});
  const records = projectVillageWorkRecords(state,[],{now});
  const job = records.find(r=>r.jobId===verify.id);
  assert.equal(job.stage,'CI失敗');
  assert.deepEqual(job.dependencies.map(d=>d.id),['cloud:project:source']);
  assert.equal(records.find(r=>r.jobId===local.id).prUrl,undefined);
});
