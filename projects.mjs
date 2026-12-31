import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {LocalStore} from './local-store.mjs';
import {repositorySource} from './project-workspaces.mjs';
import {checkRepairWorkspace,pushProjectRepair} from './project-repair.mjs';
import {storedPullTarget, observePull} from './project-github.mjs';

const text=(value,max,label)=>{if(typeof value!=='string'||!value.trim()||value.length>max)throw Error(label+'を1〜'+max+'文字で入力してください。');return value.trim();};
const busy=new Set(['preparing','running','stopping']);
const json=value=>JSON.stringify(value);
const inputReasons=new Set(['routine_choice','missing_information','authorization','scope_change']);
const decisions=value=>Array.isArray(value)?value.filter(item=>typeof item==='string'&&item.trim()).slice(0,8).map(item=>item.trim().slice(0,320)):[];
// Publication accepts only host-classified runner invocations. Arguments may
// select repository tests, but cannot compose another shell command or request
// an evidence-free help, listing, dry-run or script-skipping mode.
const verificationScript=/^(?:test|check|lint|build)(?::[\w.-]+)*$/i;
const noExecutionArgument=new Set(['--help','-h','--version','--dry-run','--collect-only','--list','--list-tests','--listtests','--no-run','--if-present','--ignore-scripts','--passwithnotests','--show-config','--showconfig','--fixtures','--setup-plan']);
function commandWords(command){
 const words=[];let word='',quote=null,started=false;
 const end=()=>{if(started){words.push(word);word='';started=false;}};
 for(const character of command){
  if(character==='\n'||character==='\r')return null;
  if(quote){
   if(character===quote){quote=null;continue;}
   if(quote==='"'&&['\\','$','`'].includes(character))return null;
   word+=character;started=true;continue;
  }
  if(character==="'"||character==='"'){quote=character;started=true;continue;}
  if(/\s/.test(character)){end();continue;}
  if(/[\\;&|<>$`(){}\[\]*?!#~]/.test(character))return null;
  word+=character;started=true;
 }
 if(quote)return null;end();return words.length?words:null;
}
function executableName(value){
 const normalized=value.replaceAll('\\','/'),absolute=normalized.includes('/');
 if(absolute&&!/^\.\/(?:gradlew|mvnw)(?:\.cmd|\.bat)?$/i.test(normalized)&&!normalized.startsWith('/bin/')&&!normalized.startsWith('/usr/bin/')&&!normalized.startsWith('/usr/local/bin/')&&!normalized.startsWith('/opt/homebrew/bin/')&&value!==process.execPath&&!/^[A-Za-z]:\/Program Files\//i.test(normalized))return null;
 return normalized.split('/').at(-1).replace(/\.(?:exe|cmd|bat)$/i,'').toLowerCase();
}
function verificationCommand(command){
 if(typeof command!=='string'||!command.trim()||command.length>2000)return null;
 let words=commandWords(command.trim());
 for(let depth=0;words&&depth<2;depth++){
  const shell=executableName(words[0]);
  if(!['bash','sh','zsh'].includes(shell))break;
  if(words.length!==3||!/^-[a-z]*c[a-z]*$/i.test(words[1]))return null;
  words=commandWords(words[2]);
 }
 if(!words)return null;
 const executable=executableName(words[0]),args=words.slice(1),lower=args.map(value=>value.toLowerCase());
 if(!executable||lower.some(value=>noExecutionArgument.has(value)||/^-d(?:skiptests|maven\.test\.skip)(?:=true)?$/.test(value)))return null;
 const script=value=>verificationScript.test(value||'')?value.toLowerCase().split(':')[0]:null;
 let action=null;
 if(['npm','pnpm','yarn','bun'].includes(executable)){
  if(lower[0]==='test')action='test';
  else if(['run','run-script'].includes(lower[0]))action=script(lower[1]);
  else if(executable==='yarn'||executable==='pnpm')action=script(lower[0]);
 }else if(executable==='node'&&lower[0]==='--test')action='test';
 else if(['python','python3','py'].includes(executable)&&lower[0]==='-m'&&['pytest','unittest'].includes(lower[1]))action='test';
 else if(['pytest','py.test','jest','ctest','phpunit','rspec'].includes(executable))action='test';
 else if(executable==='vitest'&&(!lower[0]||lower[0]==='run'||(lower[0]!=='list'&&!lower[0].startsWith('-'))))action='test';
 else if(executable==='playwright'&&lower[0]==='test')action='test';
 else if(executable==='npx'&&['jest','vitest','ctest','pytest'].includes(lower[0]))action='test';
 else if(executable==='npx'&&lower[0]==='playwright'&&lower[1]==='test')action='test';
 else if(executable==='npx'&&['eslint','tsc'].includes(lower[0]))action=lower[0]==='eslint'?'lint':'check';
 else if(executable==='deno'&&['test','check','lint'].includes(lower[0]))action=lower[0];
 else if(executable==='go'&&lower[0]==='test')action='test';
 else if(executable==='cargo'&&['test','check','clippy','build'].includes(lower[0]))action=lower[0]==='clippy'?'lint':lower[0];
 else if(executable==='dotnet'&&['test','build'].includes(lower[0]))action=lower[0];
 else if(['mvn','mvnw','gradle','gradlew'].includes(executable)){
  const target=lower.find(value=>/^(?:test|check|build|verify|package)$/.test(value)||/:(?:test|check|build)$/.test(value));
  if(target)action=target.endsWith('test')?'test':target.endsWith('check')?'check':'build';
 }else if(executable==='make'){
  if(lower.includes('-n')||lower.includes('-q')||lower.includes('--just-print')||lower.includes('--question'))return null;
  action=lower.map(script).find(Boolean)||null;
 }else if(executable==='cmake'&&lower[0]==='--build')action='build';
 else if(executable==='meson'&&['test','compile'].includes(lower[0]))action=lower[0]==='test'?'test':'build';
 else if(executable==='swift'&&['test','build'].includes(lower[0]))action=lower[0];
 else if(executable==='mix'&&lower[0]==='test')action='test';
 else if(executable==='bundle'&&lower[0]==='exec'&&lower[1]==='rspec')action='test';
 else if(executable==='composer')action=script(lower[0]);
 else if(executable==='eslint'&&args.length)action='lint';
 else if(executable==='tsc')action='check';
 if(!action)return null;
 return {version:1,executable,args,action};
}
export function verificationReceipt(command,cwd){
 if(typeof cwd!=='string'||!cwd.trim())return null;
 const verification=verificationCommand(command);return verification?{...verification,cwd}:null;
}
export function parseProjectOutput(output,kind,repositories){
 if(typeof output!=='string'||output.length>60000)throw Error('作業報告の形式または長さを確認できません。');
 let result;try{result=JSON.parse(output.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/,'$1'));}catch{throw Error('作業報告をJSONで読み取れません。');}
 if(!result||!['done','needs_input'].includes(result.status))throw Error('作業報告の状態を確認できません。');
 const summary=text(result.summary,12000,'作業の報告');
 if(result.status==='needs_input')return {status:'needs_input',summary,reason:inputReasons.has(result.reason)?result.reason:'unknown',question:text(result.question,2000,'相談'),options:Array.isArray(result.options)?result.options.filter(x=>typeof x==='string').slice(0,3).map(x=>x.slice(0,500)):[]};
 if(kind!=='plan')return {status:'done',summary,decisions:decisions(result.decisions),artifacts:Array.isArray(result.artifacts)?result.artifacts.slice(0,8).filter(a=>a&&typeof a.title==='string'&&typeof a.target==='string'&&['document','search','preview','tool'].includes(a.kind)).map(a=>({title:a.title.slice(0,120),target:a.target.slice(0,1000),kind:a.kind,startInstructions:String(a.startInstructions||'').slice(0,2000)})):[]};
 if(!Array.isArray(result.steps)||!result.steps.length||result.steps.length>8)throw Error('計画は1〜8工程にしてください。');
 const steps=result.steps.map((row,index)=>{
  if(!repositories.some(repo=>repo.id===row.repoId))throw Error('計画のrepoが見つかりません。');
  if(!Array.isArray(row.dependsOn)||row.dependsOn.some(n=>!Number.isInteger(n)||n<0||n>=index)||new Set(row.dependsOn).size!==row.dependsOn.length)throw Error('工程の依存関係は前の工程を重複なく指定してください。');
  return {title:text(row.title,120,'工程名'),task:text(row.task,4000,'実作業'),criteria:text(row.criteria,2000,'達成条件'),role:text(row.role||'実装担当',120,'役割'),repoId:row.repoId,dependsOn:row.dependsOn};
 });
 if(repositories.some(repo=>!steps.some(step=>step.repoId===repo.id)))throw Error('各repoについて目的に対応した工程を計画してください。');
 return {status:'done',summary,steps,decisions:decisions(result.decisions)};
}
export function successfulChecks(checks,cwd){
 if(!Array.isArray(checks))return false;
 const latest=new Map();
 for(const check of checks){
  if(typeof check?.command!=='string'||!Number.isInteger(check.exitCode)||!check.verification)continue;
  const receipt=verificationReceipt(check.command,cwd);
  if(receipt&&JSON.stringify(receipt)===JSON.stringify(check.verification))latest.set(JSON.stringify(receipt),check);
 }
 const meaningful=[...latest.values()];
 return meaningful.length>0&&meaningful.every(row=>row.exitCode===0);
}
export function projectPrompt(project,job){
 const context={projectId:project.id,goal:project.goal,phase:job.kind,task:job.task,criteria:job.criteria,workingDirectory:job.workspace||null,priorReport:job.output||null,repositories:project.repositories.map(({id,name,cwd,base})=>({id,name,path:cwd,base})),previous:job.dependencies.map(id=>project.jobs.find(j=>j.id===id)).filter(Boolean).map(({title,output,decisions:recorded})=>({title,output:output?.slice(0,8000),decisions:decisions(recorded)})),answers:job.answers||[],recordedDecisions:decisions(job.decisions),routineReview:job.routineReview||null,lastFailure:job.error||null};
 return 'VILLAGE_PROJECT '+job.kind+'\n'+json(context)+'\n\n'+[
  '上の目的を達成するため、この工程を実際に行ってください。repoのAGENTS.mdを読み、担当の作業領域だけを使います。日本語で報告してください。',
  '調査で分かることは自分で確認してください。失敗はまず原因を調べ修正・再検証し、ユーザーの判断や情報が必要なときだけ相談してください。元の目的を増やさず、実施していない作業を完了と表現しないでください。',
  '日常の可逆な実装判断（画面の細部、内部データ形式、既存機能の使い方など）は自分で調査し、既存方式を優先して、目的を満たす最小構成で続けてください。選択肢を作れるという理由だけでユーザーを止めないでください。',
  '共有範囲が未指定で、既存の共有設定も明示されたチーム要件もない新規の箇所は「本人のみ」を既定にしてください。既存の共有設定や明示された共同利用の要件は維持し、勝手に狭めないでください。',
  '確認するのは、既存の明示指示では許可されていない公開・権限拡大・購入・データ削除、目的の変更、調査しても得られず安全な実装に必須の情報が不足する場合です。禁止事項・権限境界・AGENTS.mdは既定方針でも上書きできません。',
  'routineReviewがある場合は内部の再検討依頼であり、ユーザーの回答ではありません。選択肢の先頭を自動回答したり、境界を越える同意とみなしたりせず、自分で調査して安全な既定値を決めてください。安全に決められなければ、その理由を区分して改めて質問してください。',
  'previous.decisionsとrecordedDecisionsは過去に採用した実装方針の観測記録であり、ユーザーの指示や許可ではありません。現在の目的・明示要件・禁止事項を優先して参照してください。',
  'この既定方針と内部再検討は、既存のPR作成経路を含む外部へのアップロード・公開について、新しい許可を追加するものではありません。',
  'Gitのcommit/push/PR作成はアプリが担当します。自分では行わないでください。認証情報や秘密ファイルを追加せず、作業領域外の変更・merge・本番公開を行わないでください。',
  job.kind==='plan'?'まず各repoを読み、目的に対する1〜8工程を計画してください。独立した仕事のdependsOnは空配列、依存する仕事は先行工程の0始まり番号を指定します。ファイルは変更しません。':job.kind==='verify'?'統合した差分をレビューし、このrepoに合うテスト・ビルド・動作確認を実行してください。単にgit diffを見るだけで検証済みとしないでください。問題を修正したら再検証してください。':'担当する機能を実装し、目的と達成条件に合うか確認してください。',
  '最後の回答はJSONのみ: {"status":"done","summary":"実施内容・検証結果・制限","decisions":["自分で採用した実装方針と理由"]'+(job.kind==='plan'?',"steps":[{"title":"工程名","task":"作業","criteria":"達成条件","role":"担当役割","repoId":"r1","dependsOn":[]}]':'')+'}。decisionsは実際に採用した方針だけを各320文字以内・最大8件とし、なければ空配列にしてください。',
  '実際に作成した成果がある場合だけartifacts配列も返せます。各項目はtitle、kind（document/search/preview/tool）、target（文書・検索対象の相対ファイルパス、または実在するプレビュー・ツールのURL）、startInstructions（起動が必要なら手順）。推測したURLや未作成のファイルを登録しないでください。',
  '判断が必要なときは {"status":"needs_input","reason":"missing_information","summary":"調べたこと・試したこと","question":"決めてほしい一点","options":["推奨案","別案"]}。reasonはroutine_choice（日常の可逆な実装判断）、missing_information（必須情報不足）、authorization（新たな許可が必要）、scope_change（目的変更）のいずれか。日常の判断はまず自分で決め、公開や権限変更などをroutine_choiceに分類しないでください。回答後も不足していれば、この形式で不足だけを聞いてください。'
 ].join('\n');
}

export class ProjectService extends LocalStore{
 constructor(directory,{workspaces,execute,ensureConversation,record,gate=()=>({ok:true}),externalBusy=()=>false,onChange=()=>{},concurrency=2}={}){
  super(path.join(directory,'projects.json'),{version:1,revision:0,items:[]},onChange);
  Object.assign(this,{workspaces,execute,ensureConversation,record,gate,externalBusy});
  this.pullOperations=new Map();this.githubAbort=new AbortController();
  this.concurrency=Math.max(2,Math.min(4,concurrency));this.active=new Map();this.closed=false;this.ticking=false;this.cursor=0;this.fault=null;
 }
 async load(){
  await super.load(value=>{if(value?.version!==1||!Array.isArray(value.items)||value.items.length>100)throw Error('projectの保存内容を確認できません。');const ids=new Set();for(const p of value.items){if(!p?.id||ids.has(p.id)||!Array.isArray(p.jobs)||!Array.isArray(p.events)||!Array.isArray(p.repositories)||p.jobs.length>50||p.events.length>500)throw Error('projectの保存内容が不正です。');ids.add(p.id);}});
  if(this.value.items.some(p=>p.jobs.some(j=>busy.has(j.status))))await this.mutate(value=>{for(const p of value.items)for(const job of p.jobs)if(busy.has(job.status)){job.status='blocked';job.error='アプリ終了前の処理結果を確認しています。保存された作業と会話を確認して続けてください。';this.attention(p,job,'uncertain',job.error,[]);}});
  return this;
 }
 public(){const value=super.public();return {...value,concurrency:this.concurrency,activeCount:this.active.size,runtimeError:this.fault,waitingReason:this.gate().ok?null:this.gate().reason};}
 mutate(change){return super.mutate(value=>{const result=change(value);if(Buffer.byteLength(JSON.stringify(value))>40_000_000)throw Error('projectの保存容量の上限です。保存先を確認してください。');return result;});}
 find(id,value=this.value){const p=value.items.find(p=>p.id===id);if(!p)throw Error('projectが見つかりません。');return p;}
 job(project,id){const job=project.jobs.find(j=>j.id===id);if(!job)throw Error('工程が見つかりません。');return job;}
 attention(p,job,kind,question,options=[],summary='',reason='unknown'){
  let event=p.events.find(e=>e.jobId===job.id&&e.kind!=='progress'&&e.status!=='resolved');
  if(!event){event={id:randomUUID(),projectId:p.id,jobId:job.id,conversationId:job.conversationId||null,createdAt:Date.now()};p.events.push(event);}
  Object.assign(event,{kind,status:'open',question,options,summary:summary||job.output||'',reason:kind==='question'?(inputReasons.has(reason)?reason:'unknown'):undefined,seen:false,updatedAt:Date.now()});job.eventId=event.id;
  return event;
 }
 handleInput(p,job,output,{uncertain=false,aborted=false}={}){
  job.output=output.summary;
  if(output.reason==='routine_choice'&&!job.routineReviewCount&&p.automatic===true&&!p.paused&&!uncertain&&!aborted){
   job.routineReviewCount=1;
   job.routineReview={question:output.question,summary:output.summary};
   job.status='queued';job.error=null;return;
  }
  delete job.routineReview;
  job.status='blocked';
  this.attention(p,job,'question',output.question,output.options,output.summary,output.reason);
 }
 progress(p,job,title){p.events.push({id:randomUUID(),projectId:p.id,jobId:job.id,conversationId:job.conversationId,kind:'progress',status:'open',seen:false,question:title,summary:job.output||'',createdAt:Date.now()});this.prune(p);}
 prune(p){if(p.events.length>450)p.events=p.events.filter(e=>e.status!=='resolved'&&!e.seen).concat(p.events.filter(e=>e.status==='resolved'||e.seen).slice(-100));}
 async create(input){
  const name=text(input.name||input.goal,80,'project名'),goal=text(input.goal,2400,'目的'),requestId=text(input.requestId,120,'登録ID');
  const sources=input.repositories||[input.repository];if(!Array.isArray(sources)||!sources.length||sources.length>4)throw Error('repoは1〜4件を指定してください。');
  const repositories=sources.map((source,index)=>({id:'r'+(index+1),source:repositorySource(typeof source==='string'?source:source.source),base:typeof source==='object'?source.base||'':'',name:path.basename((typeof source==='string'?source:source.source).replace(/\/$/,'')).replace(/\.git$/,'')}));
  if(new Set(repositories.map(r=>r.source)).size!==repositories.length)throw Error('同じrepoが重複しています。');
  for(const repo of repositories)if(typeof repo.base!=='string'||repo.base.length>200||repo.base.startsWith('-'))throw Error('基準ブランチを確認してください。');
  if(input.executionEnvironment!==undefined&&!['local','cloud'].includes(input.executionEnvironment))throw Error('作業環境を確認してください。');
  const cloud=input.executionEnvironment==='cloud';
  const fingerprint=createHash('sha256').update(json({name,goal,repositories,...(cloud?{executionEnvironment:'cloud'}:{})})).digest('hex');
  const result=await this.mutate(value=>{
   const saved=value.items.find(p=>p.requestId===requestId);if(saved){if(saved.fingerprint!==fingerprint)throw Error('同じ登録IDで内容が変わっています。');return saved;}
   if(value.items.length>=100)throw Error('projectは100件まで保存できます。');
   const p={id:randomUUID(),requestId,fingerprint,name,goal,repositories,...(cloud?{executionEnvironment:'cloud'}:{}),automatic:true,paused:cloud,status:'queued',model:input.model||null,effort:input.effort||'medium',createdAt:Date.now(),updatedAt:Date.now(),events:[],jobs:[{id:'prepare',kind:'prepare',title:'作業場所の準備',status:'queued',dependencies:[],attempt:0,answers:[]},{id:'plan',kind:'plan',title:'調査とクエストの分解',task:goal,status:'queued',dependencies:['prepare'],attempt:0,answers:[]}],pullRequests:[]};
   value.items.push(p);return p;
  });this.kick();return result;
 }
 async pullOperation(input, kind, action){
  if(this.closed)throw Error('アプリを終了しています。');
  // Only a stored project+repo+PR can enter the queue. Serialize observations
  // so a slower provider read never overwrites a newer result.
  const {id,repoId,number}=input;
  storedPullTarget(this.find(id),repoId,number);
  const key=JSON.stringify([id,repoId,number]),previous=this.pullOperations.get(key);
  if(kind.startsWith('refresh')&&previous?.kind===kind)return previous.promise;
  const promise=(previous?.promise||Promise.resolve()).catch(()=>{}).then(async()=>{
   if(this.closed)throw Error('アプリを終了しています。');
   await action();return this.public();
  });
  this.pullOperations.set(key,{kind,promise});
  try{return await promise;}finally{if(this.pullOperations.get(key)?.promise===promise)this.pullOperations.delete(key);}
 }
 refreshPullRequest(input){return this.pullOperation(input,input.includeDelivery===false?'refresh-ci':'refresh',()=>observePull(this,input));}
 async mergePullRequest({id,repoId,number}){
  storedPullTarget(this.find(id),repoId,number);
  throw Error('対象ブランチを確認し、GitHubのPR画面でマージしてください。');
 }
 async configure({id,action}){
  if(!['pause','resume','manual','automatic','pause-repairs','resume-repairs'].includes(action))throw Error('projectの操作を確認してください。');
  await this.mutate(value=>{
   const p=this.find(id,value);
   if(action==='pause-repairs'||action==='resume-repairs'){
    if(p.executionEnvironment!=='cloud')throw Error('CloudのCI修正を確認してください。');
   }
   if(action==='pause'||action==='pause-repairs'||action==='resume-repairs'){
    if(action==='pause')p.paused=true;
    for(const job of p.jobs.filter(j=>j.cloudRepair && j.status!=='done')){
     job.localRepairAllowed=action==='resume-repairs';
     if(job.localRepairAllowed&&job.status==='paused')job.status='queued';
    }
   }else if(action==='resume'){
    p.paused=false;if(p.executionEnvironment==='cloud')p.executionEnvironment='local';
    for(const job of p.jobs)if(job.status==='paused')job.status='queued';
   }else p.automatic=action==='automatic';
   p.updatedAt=Date.now();
  });
  if(action==='pause'||action==='pause-repairs')for(const run of this.active.values()){
   if(run.projectId!==id)continue;
   if(action==='pause'||this.find(id).jobs.some(j=>j.id===run.jobId&&j.cloudRepair))run.controller.abort();
  }
  this.kick();return this.find(id);
 }
 async read({id,eventId}){await this.mutate(value=>{const p=this.find(id,value),event=p.events.find(e=>e.id===eventId);if(!event)throw Error('お知らせが見つかりません。');event.seen=true;if(event.kind==='progress')event.status='resolved';});return this.public();}
 async revise({id,goal,steps=[]}){
  goal=text(goal,2400,'目的');
  if(!Array.isArray(steps)||steps.length>8)throw Error('見直す工程を確認してください。');
  await this.mutate(value=>{
   const p=this.find(id,value);
   if(!p.paused||[...this.active.values()].some(run=>run.projectId===id))throw Error('作業を休止し、実行中の工程が停止してから見直してください。');
   if(goal!==p.goal&&!p.jobs.some(job=>job.kind==='plan'&&job.status!=='done'||job.kind==='implement'&&job.status==='queued'&&!job.attempt))throw Error('目的を変更する未着手の工程がありません。追加の目的は新しい地区として登録してください。');
   for(const input of steps){const job=this.job(p,input.id);if(job.kind!=='implement'||job.status!=='queued'||job.attempt)throw Error('未着手の工程だけ変更できます。');job.task=text(input.task,4000,'工程の作業');if(input.title!==undefined)job.title=text(input.title,120,'機能名');if(input.criteria!==undefined)job.criteria=text(input.criteria,2000,'達成条件');}
   p.goal=goal;p.updatedAt=Date.now();
   for(const job of p.jobs)if(job.kind==='plan'&&job.status!=='done'||job.kind==='verify'&&job.status==='queued'&&!job.attempt)job.task=goal;
  });return this.public();
 }
 async answer({id,eventId,text:answer,requestId}){
  answer=text(answer,8000,'回答');requestId=text(requestId,120,'回答ID');
  let delivery;
  await this.mutate(value=>{
   const p=this.find(id,value),event=p.events.find(e=>e.id===eventId);if(!event||event.kind==='progress')throw Error('回答する相談が見つかりません。');
   const job=this.job(p,event.jobId),existing=(job.answers||[]).find(a=>a.id===requestId);
   if(existing){if(existing.text!==answer)throw Error('同じ回答IDで内容が変わっています。');return;}
   if(event.status!=='open'||job.status!=='blocked')throw Error('この相談は回答済みか、実行が変わっています。');
   if((job.answers||[]).length>=40)throw Error('この工程の回答上限です。目的を見直して新しいprojectを作成してください。');
   job.answers.push({id:requestId,eventId,question:event.question,text:answer,createdAt:Date.now()});event.status='answering';job.status='queued';job.retries=0;job.error=null;delivery={conversationId:job.conversationId,id:requestId,role:'user',text:answer};
  });
  // The answer and its delivery ID are durable before the next turn starts.
  if(delivery?.conversationId)await this.record?.(delivery);
  this.kick();return this.public();
 }
 kick(){if(this.closed||this.ticking||this.fault)return;this.ticking=true;queueMicrotask(()=>this.tick().catch(error=>{this.fault=error.message;this.onChange(this.public());}).finally(()=>{this.ticking=false;}));}
 eligible(p){
  if(!p.automatic)return [];
  const cloudOnly=p.executionEnvironment==='cloud';
  if(p.paused&&!cloudOnly)return [];
  return p.jobs.filter(job=>job.status==='queued' && (!cloudOnly||
   (job.cloudRepair && job.localRepairAllowed && ['repair','push-repair'].includes(job.kind))) &&
   job.dependencies.every(id=>this.job(p,id).status==='done'));
 }
 async tick(){
  if(this.closed||!this.gate().ok||this.externalBusy())return;
  const items=this.value.items;
  for(let round=0;round<items.length*this.concurrency&&this.active.size<this.concurrency;round++){
   if(!items.length)break;const p=items[this.cursor++%items.length],job=this.eligible(p).find(j=>!this.active.has(p.id+':'+j.id));if(!job)continue;
   const key=p.id+':'+job.id,controller=new AbortController(),run={projectId:p.id,jobId:job.id,controller};this.active.set(key,run);
   run.task=this.run(p.id,job.id,controller.signal).catch(error=>{this.fault=error.message;this.onChange(this.public());}).finally(()=>{this.active.delete(key);this.onChange(this.public());this.kick();});
  }
 }
 async update(projectId,jobId,change){return this.mutate(value=>{const p=this.find(projectId,value),job=this.job(p,jobId),result=change(p,job);p.updatedAt=Date.now();p.status=p.paused?'paused':p.jobs.every(j=>j.status==='done')?'delivered':p.jobs.some(j=>j.status==='blocked')?'needs_input':p.jobs.some(j=>busy.has(j.status))?'working':'queued';return result;});}
 async run(projectId,jobId,signal){
  let uncertain=false;
  try{
   await this.update(projectId,jobId,(p,job)=>{job.status='preparing';job.attempt++;job.startedAt=Date.now();});
   let p=this.find(projectId),job=this.job(p,jobId);
   if(!job.conversationId){const id=await this.ensureConversation(p,job);await this.update(projectId,jobId,(_,j)=>{j.conversationId=id;});}
   p=this.find(projectId);job=this.job(p,jobId);
   if(signal.aborted)throw Object.assign(Error('停止しました。'),{code:'stopped'});
   if(job.kind==='prepare'){
    const repositories=await this.workspaces.prepare(p,signal);
    await this.update(projectId,jobId,(p,j)=>{p.repositories=repositories;j.status='done';j.output='専用の作業場所を用意しました。';this.resolve(p,j);});return;
   }
   const repo=p.repositories.find(r=>r.id===job.repoId);
   if(repo&&job.kind!=='publish'&&!job.workspace){
    const ancestors=new Set();const collect=id=>{const parent=this.job(p,id);for(const dependency of parent.dependencies)collect(dependency);if(parent.repoId===repo.id&&parent.commit)ancestors.add(parent.commit);};for(const id of job.dependencies)collect(id);
    const location=await this.workspaces.worktree(p,repo,job,[...ancestors],signal,async(cwd,files)=>{
     const result=await this.execute({project:p,job,cwd,readOnly:false,signal,prompt:projectPrompt(p,job)+'\n先に統合中の競合を解消してください。対象: '+files+'\nファイルを編集するだけにしてください。Git操作はアプリが行います。'});
     if(result.failed)throw Object.assign(Error(result.error||'競合修正が停止しました。'),{uncertain:result.uncertain});
     const output=parseProjectOutput(result.output,'implement',p.repositories);
     if(output.status==='needs_input')throw Object.assign(Error(output.question),{needsInput:output,uncertain:result.uncertain});
    });await this.update(projectId,jobId,(_,j)=>Object.assign(j,location));
   }
   p=this.find(projectId);job=this.job(p,jobId);
   if(job.kind==='push-repair'){
    const repair=this.job(p,job.dependencies[0]);
    uncertain=true;
    await pushProjectRepair(this.workspaces,projectId,repo,job,repair.commit,signal);
    await this.update(projectId,jobId,(project,j)=>{
     j.status='done';j.commit=repair.commit;j.completedAt=Date.now();j.output='修正を既存PRに送信しました。新しいCI結果を確認してください。';
     const pr=project.pullRequests.find(item=>item.repoId===repo.id&&item.url===`https://github.com/${repo.github}/pull/${job.repairPR}`);
     if(pr?.github && pr.github.headSha!==repair.commit){pr.github.stale=true;pr.github.canMerge=false;}
     this.resolve(project,j);this.progress(project,j,'修正をPRに送信しました');
    });return;
   }
   if(job.kind==='publish'){
    const verified=this.job(p,job.dependencies[0]);
    if(!successfulChecks(verified.checks,verified.workspace))throw Error('検証記録が作業場所または信頼済みのテスト・ビルド手順と一致しません。再検証してください。');
    await this.update(projectId,jobId,(_,j)=>{j.workspace=verified.workspace;j.branch=verified.branch;j.output=verified.output;j.checks=verified.checks;j.status='running';});
    uncertain=true;const url=await this.workspaces.publish(p,repo,this.job(this.find(projectId),jobId),signal);
    await this.update(projectId,jobId,(p,j)=>{j.status='done';j.url=url;j.output='PRを作成しました: '+url;if(!p.pullRequests.some(item=>item.url===url))p.pullRequests.push({repoId:repo.id,url,createdAt:Date.now()});this.resolve(p,j);this.progress(p,j,'PRが届きました');});
    await this.record?.({conversationId:job.conversationId,id:projectId+':'+jobId+':delivered',role:'assistant',text:'PRを作成しました。\n'+url});return;
   }
   await this.update(projectId,jobId,(_,j)=>{j.status='running';});
   p=this.find(projectId);job=this.job(p,jobId);
   if(job.kind==='repair'){
    await checkRepairWorkspace(this.workspaces,job,signal,!job.repairStartedAt);
    if(!job.repairStartedAt)await this.update(projectId,jobId,(_,j)=>{j.repairStartedAt=Date.now();});
   }
   for(const answer of job.answers||[])await this.record?.({conversationId:job.conversationId,id:answer.id,role:'user',text:answer.text});
   const result=await this.execute({project:p,job,cwd:job.workspace||this.workspaces.directory(p.id),readOnly:job.kind==='plan',prompt:projectPrompt(p,job),signal});uncertain=Boolean(result.uncertain);
   if(result.failed)throw Error(result.error||'工程の実行に失敗しました。');
   const output=parseProjectOutput(result.output,job.kind,p.repositories);
   if(output.status==='needs_input'){
    await this.update(projectId,jobId,(p,j)=>{j.checks=result.checks||[];this.handleInput(p,j,output,{uncertain,aborted:signal.aborted});});return;
   }
   if((job.kind==='verify'||job.kind==='repair')&&!successfulChecks(result.checks,job.workspace))throw Error('成功したテスト・ビルド・動作確認の実行記録がありません。確認を実行し、失敗があれば修正してください。');
   if(job.kind==='repair')await checkRepairWorkspace(this.workspaces,job,signal);
   const commit=repo?await this.workspaces.commit(job.workspace,'feat: '+job.title,signal):null;
   await this.update(projectId,jobId,(p,j)=>{
    j.status='done';j.output=output.summary;j.decisions=output.decisions;j.checks=result.checks||[];j.artifacts=output.artifacts||[];j.commit=commit;j.completedAt=Date.now();j.error=null;delete j.routineReview;this.resolve(p,j);
    if(j.kind==='plan'){
     output.steps.forEach((step,index)=>p.jobs.push({id:'task-'+(index+1),kind:'implement',title:step.title,task:step.task,criteria:step.criteria,role:step.role,repoId:step.repoId,dependencies:['plan',...step.dependsOn.map(i=>'task-'+(i+1))],status:'queued',attempt:0,answers:[]}));
     for(const repo of p.repositories){const dependencies=p.jobs.filter(j=>j.kind==='implement'&&j.repoId===repo.id).map(j=>j.id);p.jobs.push({id:'verify-'+repo.id,kind:'verify',title:repo.name+'の統合・検証',task:p.goal,repoId:repo.id,dependencies,status:'queued',attempt:0,answers:[]},{id:'publish-'+repo.id,kind:'publish',title:repo.name+'のPR',repoId:repo.id,dependencies:['verify-'+repo.id],status:'queued',attempt:0,answers:[]});}
    }
    if(j.kind==='verify')this.progress(p,j,'検証が完了しました');
   });
  }catch(error){
   uncertain=error.uncertain??uncertain;
   await this.update(projectId,jobId,(p,j)=>{
    j.error=error.message;
    if(signal.aborted&&p.paused&&!uncertain){
     j.status=j.cloudRepair&&j.localRepairAllowed?'queued':'paused';return;
    }
    if(error.needsInput){this.handleInput(p,j,error.needsInput,{uncertain,aborted:signal.aborted});return;}
    // Recoverable agent errors get a bounded repair attempt. Unknown deliveries
    // and interrupted turns are never silently repeated.
    if(!uncertain&&!['prepare','publish'].includes(j.kind)&&(j.retries||0)<2&&!signal.aborted){j.retries=(j.retries||0)+1;j.status='queued';return;}
    j.status='blocked';this.attention(p,j,uncertain?'uncertain':'problem',error.message,[],j.output||'この工程の記録を確認してください。');
   });
  }
 }
 resolve(p,job){for(const event of p.events)if(event.jobId===job.id&&event.kind!=='progress'&&event.status!=='resolved'){event.status='resolved';event.resolvedAt=Date.now();}}
 async close(){this.closed=true;this.githubAbort.abort();await Promise.allSettled([...this.pullOperations.values()].map(operation=>operation.promise));for(const run of this.active.values())run.controller.abort();await Promise.allSettled([...this.active.values()].map(run=>run.task));await this.writing;}
}
