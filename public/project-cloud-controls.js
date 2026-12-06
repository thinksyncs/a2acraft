import {getLocale} from './i18n.js';
import {projectLink,writeProjectIssue} from './project-link.js';

const text = (ja,en) => getLocale()==='en' ? en : ja;
function node(tag, value) {
  const element=document.createElement(tag);
  if(value)element.textContent=value;
  return element;
}
function action(caption, work, feedback) {
  const button=node('button',caption); button.type='button';
  button.onclick=async()=>{
    button.disabled=true;
    try { await work(); } catch(error) { writeProjectIssue(feedback,error.message); }
    finally { button.disabled=false; }
  };
  return button;
}
function field(label, input) {
  const element=node('label',label);
  input.setAttribute('aria-label',label);
  element.append(input); return element;
}
function status(task) {
  return ({submitting:text('送信中','Submitting'), queued:text('受付・処理待ち','Pending'),
    running:text('実行中','Running'), completed:text('Cloud作業完了','Cloud task complete'),
    failed:text('Cloud作業失敗','Cloud task failed'), unknown:text('結果未確認','Unconfirmed')})[task.status] || text('未確認','Unconfirmed');
}

export function projectCloudControls(project,{api,onState,render,notify,demo}) {
  const box=node('details');box.className='project-cloud';
  box.open=project.executionEnvironment==='cloud';
  const heading=node('summary',text('Codex Cloudの作業','Codex Cloud tasks'));
  box.append(heading);
  if(demo){box.append(node('p',text('サンプルの地区ではCloud作業は実行できません。','Cloud tasks are available in your personal projects.')));return box;}
  function receive(result, row) {
    const updated=result.items.find(item=>item.id===project.id);
    onState(result);
    if(!updated || (row ? !row.isConnected : !box.isConnected))return;
    // Refresh only the cloud card; other open project forms may have unsaved input.
    const replacement=projectCloudControls(updated,{api,onState,render,notify,demo});
    if(row){
      const next=[...replacement.querySelectorAll('[data-cloud-task]')].find(item=>item.dataset.cloudTask===row.dataset.cloudTask);
      if(next)row.replaceWith(next);
    }else {replacement.open=true;box.replaceWith(replacement);}
  }
  const tasks=project.cloudTasks||[];
  for(const task of [...tasks].reverse()) {
    const row=node('article'); row.className='project-job';row.dataset.cloudTask=task.id;
    row.append(node('strong',task.title),node('span',status(task)),node('p',`${task.repository} · ${task.branch} @ ${String(task.revision||'').slice(0,8)} · ${task.environmentId}`));
    if(task.checkedAt)row.append(node('small',text('最終確認 ','Last checked ')+new Date(task.checkedAt).toLocaleString(getLocale())));
    if(task.error)row.append(node('p',task.error));
    if(/^[\w-]{1,160}$/.test(task.providerId||'') && task.url==='https://chatgpt.com/codex/tasks/'+task.providerId)row.append(projectLink(text('Cloudで開く','Open Cloud task'),task.url,'project-pr',notify));
    const verification=(project.jobs||[]).filter(j=>j.kind==='cloud-verify'&&j.cloudImport?.taskId===task.id).at(-1);
    if(verification){
      const state=verification.status==='done'?text('この端末で検証済み','Verified on this device'):verification.status==='running'?text('この端末で検証中…','Verifying on this device…'):verification.error;
      if(state)row.append(node('p',state));
      const published=(project.pullRequests||[]).find(pr=>pr.jobId===verification.id&&pr.url===verification.publishUrl);
      if(published && published.url.startsWith('https://github.com/'+task.repository+'/pull/')&&/\/pull\/[1-9]\d*$/.test(published.url)){
        row.append(projectLink(text('検証した変更のPR','Pull request for verified changes'),published.url,'project-pr',notify));
      }
    }
    const feedback=node('p');feedback.setAttribute('role','status');
    if(!task.providerId && ['unknown','submitting'].includes(task.status)) {
      const reconnect=node('details'), idInput=node('input');
      reconnect.append(node('summary',text('既存タスクを照合','Match an existing task')),field(text('このCloud環境で確認したタスクID','Task ID you verified in this Cloud environment'),idInput));
      reconnect.append(action(text('関連付けて状態を確認','Link task and check status'),async()=>{
        const result=await api('projects/cloud/refresh',{id:project.id,requestId:task.id,providerId:idInput.value.trim()});
        receive(result,row);
      },feedback));row.append(reconnect);
    }
    row.append(action(text('状態を更新','Refresh status'),async()=>{
      const result=await api('projects/cloud/refresh',{id:project.id,requestId:task.id});receive(result,row);
    },feedback));
    if(task.status==='completed'&&task.providerId){
      const publication=node('div');
      function showPublication(job) {
        publication.replaceChildren();
        if(job?.status!=='done'||!job.commit||job.publishUrl||job.cloudImport.revision!==task.revision)return;
        const input={projectId:project.id,taskId:task.id,expectedDigest:job.cloudImport.digest,
          expectedRevision:task.revision,expectedCommit:job.commit};
        publication.append(node('p',text('PRの宛先 ','PR destination ')+task.repository+' · '+task.branch+' · '+job.commit.slice(0,8)),
          action(text('検証済みの変更でPRを作成','Create PR for verified changes'),async()=>{
            feedback.textContent=text('検証済みのコミットを公開中…','Publishing the verified commit…');
            const response=await api('projects/cloud/publish-pr',input);
            receive(response.projects,row);
            notify(text('PRを作成しました。','Pull request created.'));
          },feedback));
      }
      showPublication(verification);
      const diff=node('pre'), next=node('div');diff.hidden=true;diff.style.whiteSpace='pre-wrap';
      row.append(action(text('差分を見る','View changes'),async()=>{
        if(!diff.hidden){diff.hidden=true;next.replaceChildren();return;}
        const result=await api('projects/cloud/diff',{id:project.id,requestId:task.id});
        diff.textContent=result.diff||text('差分はありません。','There are no changes.');diff.hidden=false;
        next.replaceChildren();
        publication.replaceChildren();
        if(!result.diff || result.revision!==task.revision)return;
        const input={projectId:project.id,taskId:task.id,expectedDigest:result.digest,expectedRevision:result.revision};
        const job=(project.jobs||[]).find(j=>j.kind==='cloud-verify'&&j.cloudImport?.taskId===task.id&&j.cloudImport.digest===result.digest&&j.cloudImport.revision===result.revision);
        if(job?.publishUrl){next.append(node('p',text('この差分のPRは作成済みです。','The pull request for these changes is available.')));return;}
        if(job?.status==='running'){next.append(node('p',text('この端末で差分を検証しています。','Verifying changes on this device.')));return;}
        if(job?.status==='done'){showPublication(job);return;}
        next.append(action(text('この端末で差分を検証する','Verify changes on this device'),async()=>{
          feedback.textContent=text('専用の作業フォルダで差分を検証中…','Checking changes in a dedicated workspace…');
          const response=await api('projects/cloud/prepare-pr',input);
          receive(response.projects,row);
          notify(text('検証が完了しました。','Verification passed.'));
        },feedback));
      },feedback),diff,next,publication);
    }
    row.append(feedback);box.append(row);
  }
  const editor=node('details');editor.open=project.executionEnvironment==='cloud'&&!tasks.length;
  editor.append(node('summary',text('Cloudに依頼する','Start a Cloud task')));box.append(editor);
  const repo=node('select');
  for(const item of project.repositories||[]){const option=node('option',item.name);option.value=item.id;repo.append(option);}
  const reference=node('select');
  const loadReferences=()=>{
    const base=node('option',text('基準ブランチ','Base branch'));base.value='';reference.replaceChildren(base);
    for(const pr of project.pullRequests||[]){
      const match=/\/pull\/(\d+)$/.exec(pr.url||''); if(pr.repoId!==repo.value || !match)continue;
      const option=node('option','PR #'+match[1]);option.value=match[1];reference.append(option);
    }
  };
  loadReferences();
  const destination=node('p'), environment=node('input'), choices=node('datalist'), prompt=node('textarea');
  environment.autocomplete='off';environment.maxLength=160;choices.id='project-cloud-env-'+project.id;
  environment.setAttribute('list',choices.id);prompt.maxLength=8000;prompt.rows=3;
  if(project.executionEnvironment==='cloud'&&!tasks.length)prompt.value=project.goal;
  const feedback=node('p');feedback.setAttribute('role','status');
  let source=null, generation=0, requestId=null, key='';
  const send=action(text('この環境に依頼を送る','Send to this environment'),async()=>{
    if(!source||source.repoId!==repo.value)throw Error(text('公開元を確認してください。','Check the published source first.'));
    const input={...source,id:project.id,environmentId:environment.value.trim(),prompt:prompt.value.trim()};
    if(!input.environmentId||!input.prompt)throw Error(text('環境IDと依頼を入力してください。','Enter an environment ID and a task.'));
    const fingerprint=JSON.stringify(input); if(key!==fingerprint){key=fingerprint;requestId=crypto.randomUUID();}
    const result=await api('projects/cloud/start',{...input,requestId});receive(result);
  },feedback);
  const preview=async()=>{
    const current=++generation;source=null;send.disabled=true;environment.value='';feedback.textContent='';
    destination.textContent=text('GitHubの公開元を確認中…','Checking the published GitHub source…');
    try{
      const result=await api('projects/cloud/preview',{id:project.id,repoId:repo.value,pullNumber:reference.value?Number(reference.value):null});
      if(current!==generation)return;
      source=result;environment.value=result.environmentId||'';
      destination.textContent=`${result.repository} · ${result.branch} @ ${result.revision}`;
      send.disabled=false;
    }catch(error){if(current===generation)writeProjectIssue(destination,error.message);}
  };
  send.disabled=true;
  editor.append(field(text('リポジトリ','Repository'),repo),field(text('Cloudの開始地点','Cloud starting point'),reference),destination,action(text('公開元を更新','Refresh source'),preview,feedback),field(text('このリポジトリに接続したCloud環境ID','Cloud environment ID connected to this repository'),environment),choices,
    action(text('最近使った環境','Recent environments'),async()=>{
      const result=await api('projects/cloud/environments',{id:project.id,repoId:repo.value});choices.replaceChildren();
      for(const item of result.items){const option=node('option');option.value=item.id;option.label=item.label;choices.append(option);}
      if(!result.items.length)feedback.textContent=text('履歴がありません。Codex Cloudで確認した環境IDを入力できます。','No recent environments. Enter the ID from Codex Cloud.');
      else {feedback.textContent=text('環境IDの候補から、このリポジトリに接続したものを選んでください。','Choose the environment that is connected to this repository.');environment.focus();}
    },feedback),field(text('Cloudへの依頼','Task for Cloud'),prompt),node('p',text('選んだ環境に依頼文・公開元・作業ルールを送ります。未コミットの変更や他の会話は送られません。','Sends your task, published source and project rules to the selected environment. Uncommitted files and other conversations stay on this device.')),send,feedback);
  repo.onchange=()=>{loadReferences();void preview();};
  reference.onchange=preview;
  editor.ontoggle=()=>{if(editor.isConnected&&editor.open&&!source)void preview();};
  return box;
}
