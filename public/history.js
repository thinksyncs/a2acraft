import {getLocale} from './i18n.js';
import {chatText, messageCount} from './i18n-chat.js';

import {rolloutSessions} from './history-files.js';
import {historyEntries,parseConversationLink,matchesConversationLink,messageAnchor,findAnchoredMessage,quoteText} from './conversation-history.js';

export function initHistory({getChats,getSelected,isLoaded,getError,onSelect,api,isLocal=()=>true,onImported=()=>{},getDemo=()=>false,getPersistenceError=()=>null,onRetrySave,getProjects=()=>[],getProjectLinks=()=>({}),canQuote=()=>false,onQuote,onCreate}) {
  const dialog=document.querySelector('#history-dialog'),search=document.querySelector('#history-search');
  const list=document.querySelector('#history-list'),status=document.querySelector('#history-status'),error=document.querySelector('#history-error');
  const saveError=document.querySelector('#history-save-error'),retrySave=document.querySelector('#history-retry-save');
  const labels={idle:'待機中',starting:'開始中',running:'実行中',stopping:'停止中',completed:'完了',cancelled:'停止済み',failed:'エラー'};
  const dates={format(value){return new Intl.DateTimeFormat(getLocale(),{dateStyle:'medium',timeStyle:'short'}).format(value);}};
  const savedPanel=document.querySelector('#history-saved'),importPanel=document.querySelector('#history-migration');
  const showSaved=document.querySelector('#history-show-saved'),showImport=document.querySelector('#history-show-import');
  const reload=document.querySelector('#history-reload'),finish=document.querySelector('#history-finish');
  let rendered='',saving=false,retryError='',fromVillage=false;
  const field=id=>document.getElementById(id);
  const project=field('history-project'),create=field('history-create'),quote=field('history-show-quote');
  const editor=field('history-excerpt'),messageList=field('history-message'),body=field('history-quote-text');
  let destination=null,sourceId=null,choices=[],notice='',creating=false,projectKey='';
  function showPanel(importing) {
    destination=null;sourceId=null;notice='';
    editor.hidden=true;field('history-browser').hidden=false;
    savedPanel.hidden=importing;importPanel.hidden=!importing;
    showSaved.setAttribute('aria-pressed',String(!importing));showImport.setAttribute('aria-pressed',String(importing));
    if(importing)migration.openCandidates();
    render();
  }
  showSaved.addEventListener('click',()=>showPanel(false));
  showImport.addEventListener('click',()=>showPanel(true));
  reload.addEventListener('click',()=>location.reload());
  finish.addEventListener('click',()=>{if(fromVillage)dialog.close();else {showPanel(false);search.focus();}});
  const migration=initCodexMigration({api,onImported:async result=>{
    await onImported(result);
    if(result.imported>0||result.skipped>0)finish.hidden=false;
    render();
  },isLocal,getDemo,dates});
  function render() {
    if(!dialog.open)return;
    migration.refresh();
    finish.textContent=fromVillage?chatText('村へ戻る'):chatText('保存した会話を見る');
    if(savedPanel.hidden)return;
    const persistenceError=getPersistenceError();
    saveError.hidden=!persistenceError&&!retryError;saveError.textContent=retryError||persistenceError||'';
    retrySave.hidden=!persistenceError;retrySave.disabled=saving||getDemo()||typeof onRetrySave!=='function';
    retrySave.textContent=saving?chatText('履歴を保存しています…'):chatText('履歴の保存を再試行');
    const chats=getChats(),projects=getProjects();
    const target=chats.find(chat=>chat.id===getSelected());
    quote.hidden=!target||!canQuote(target.id)||!onQuote;
    quote.setAttribute('aria-pressed',String(Boolean(destination)));
    showSaved.setAttribute('aria-pressed',String(!destination));
    const available=JSON.stringify([getLocale(),projects.map(p=>[p.id,p.name])]);
    if(projectKey!==available){
      const previous=project.value;project.replaceChildren();
      for(const [id,name] of [['',chatText('すべてのプロジェクト')],...projects.map(p=>[p.id,p.name])]){
        const option=document.createElement('option');option.value=id;option.textContent=name;project.append(option);
      }
      project.value=projects.some(p=>p.id===previous)?previous:'';
      projectKey=available;
    }
    project.hidden=field('history-project-label').hidden=!projects.length;
    create.hidden=!project.value||!onCreate||getDemo()||Boolean(destination);
    create.disabled=creating;
    if(sourceId)return;
    const failure=getError(),loaded=isLoaded(),all=historyEntries(chats,{projects,links:getProjectLinks(),projectId:project.value});
    const entries=(search.value?historyEntries(chats,{projects,links:getProjectLinks(),projectId:project.value,query:search.value}):all)
      .filter(entry=>!destination||entry.messageCount&&entry.id!==destination);
    error.hidden=!failure;error.textContent=failure||'';reload.hidden=!failure;
    status.textContent=failure?chatText('履歴を読み込めませんでした。'):!loaded?chatText('履歴を読み込んでいます…'):chatText('{shown}件 / {total}件の会話', {shown:entries.length,total:all.length});
    if(notice)status.textContent=notice;
    else if(parseConversationLink(search.value.trim())&&!entries.length&&loaded&&!failure)
      status.textContent=chatText('見つからない会話リンクです。参照できる履歴を「会話を取り込む」から取り込めます。');
    else if(destination&&target)status.textContent=chatText('引用元の会話を選択 · 追加先「{title}」',{title:target.title});
    savedPanel.setAttribute('aria-busy',String(!loaded&&!failure));
    const signature=JSON.stringify([getLocale(),loaded,failure,search.value,getSelected(),entries]);
    if(signature===rendered)return;
    rendered=signature;
    const focused=document.activeElement?.dataset.historyId;
    list.replaceChildren();
    if(!entries.length){
      if(failure||!loaded)return;
      const empty=document.createElement('p');empty.className='history-empty';
      empty.textContent=all.length?chatText('検索に一致する会話はありません。'):chatText('保存された会話はまだありません。会話すると、ここから開けます。');
      list.append(empty);return;
    }
    for(const entry of entries){
      const button=document.createElement('button');button.type='button';button.className='history-entry';button.dataset.historyId=entry.id;
      button.setAttribute('aria-current',String(entry.id===getSelected()));
      const heading=document.createElement('strong');heading.textContent=entry.title;
      const metadata=document.createElement('span');metadata.className='history-metadata';
      metadata.textContent=[entry.projectName||chatText('個人の会話'),entry.characterName,entry.updatedAt===null?chatText('更新日時不明'):dates.format(entry.updatedAt),messageCount(entry.messageCount),chatText(labels[entry.status])||chatText('保存済み')].filter(Boolean).join(' · ');
      const preview=document.createElement('span');preview.className='history-preview';preview.textContent=entry.preview||chatText(entry.messageCount?'本文のないメッセージ':'まだ発言がありません。');
      button.append(heading,metadata,preview);list.append(button);
    }
    if(focused)list.querySelector(`[data-history-id="${CSS.escape(focused)}"]`)?.focus({preventScroll:true});
  }
  function open(options={}){
    fromVillage=options.fromVillage===true;
    if(!dialog.open)dialog.showModal();
    rendered='';
    const importing=fromVillage&&!getDemo();
    showPanel(importing);
    if(options.projectId){project.value=options.projectId;search.value='';render();}
    (importing?showImport:search).focus();
  }
  for(const button of document.querySelectorAll('[data-history-open]'))button.addEventListener('click',open);
  document.querySelector('#history-close').addEventListener('click',()=>dialog.close());
  retrySave.addEventListener('click',async()=>{
    if(saving||getDemo()||typeof onRetrySave!=='function')return;
    saving=true;retryError='';render();
    try{await onRetrySave();}catch(reason){retryError=reason?.message||chatText('履歴を保存できませんでした。');}
    finally{saving=false;render();}
  });
  search.addEventListener('input',()=>{notice='';render();});
  project.addEventListener('change',()=>{notice='';render();});
  create.addEventListener('click',async()=>{
    if(creating||!project.value||!onCreate)return;
    creating=true;render();
    try{await onCreate(project.value);dialog.close();}
    catch(reason){notice=reason.message;render();}
    finally{creating=false;render();}
  });
  quote.addEventListener('click',()=>{
    const id=getSelected();if(!id||!canQuote(id))return;
    showPanel(false);destination=id;rendered='';render();search.focus();
  });
  function author(chat,message){return message.role==='user'?chatText('あなた'):chat.characterName||'AI';}
  function previewMessage(){
    const choice=choices[messageList.value];
    body.value=choice?.text||'';
    field('history-quote-add').disabled=!choice;
    field('history-quote-status').textContent='';
  }
  function pickMessage(chat){
    sourceId=chat.id;choices=[];
    messageList.replaceChildren();
    for(const [index,message] of chat.messages.entries()){
      if(!['user','assistant'].includes(message?.role)||!message.text?.trim())continue;
      const option=document.createElement('option');option.value=String(choices.length);
      option.textContent=author(chat,message)+' · '+message.text.trim().replace(/\s+/gu,' ').slice(0,90);
      choices.push({text:message.text,anchor:messageAnchor(message,index)});messageList.append(option);
    }
    messageList.value=String(choices.length-1);previewMessage();
    field('history-browser').hidden=true;editor.hidden=false;
    field('history-source-title').textContent=chat.title;
    field('history-quote-add').textContent=chatText('「{title}」の下書きに追加',{title:getChats().find(c=>c.id===destination)?.title||''});
    messageList.focus();
  }
  messageList.addEventListener('change',previewMessage);
  field('history-quote-back').addEventListener('click',()=>{
    sourceId=null;editor.hidden=true;field('history-browser').hidden=false;render();search.focus();
  });
  field('history-quote-add').addEventListener('click',()=>{
    const source=getChats().find(chat=>chat.id===sourceId),choice=choices[messageList.value];
    const ref=source&&choice&&findAnchoredMessage(source,choice.anchor);
    const feedback=field('history-quote-status');
    if(!ref||ref.message.text!==choice.text){feedback.textContent=chatText('元の発言が更新または削除されました。会話から発言を選び直してください。');return;}
    if(getSelected()!==destination||!canQuote(destination)){feedback.textContent=chatText('追加先が変わりました。引用を開き直してください。');return;}
    const excerpt=body.selectionEnd>body.selectionStart?body.value.slice(body.selectionStart,body.selectionEnd):body.value;
    const label=chatText('出典 · {title} · {author}',{title:source.title,author:author(source,ref.message)});
    const draft=quoteText(source,ref.message,source.messages.indexOf(ref.message),excerpt,label);
    if(!draft){feedback.textContent=chatText('元の発言に含まれる箇所を選んでください。');return;}
    const problem=onQuote(destination,draft);
    if(problem){feedback.textContent=problem;return;}
    dialog.close();
  });
  function openReference(url){
    const reference=parseConversationLink(url);if(!reference)return;
    const matches=getChats().filter(chat=>matchesConversationLink(chat,reference));
    if(matches.length===1){
      const found=reference.message&&findAnchoredMessage(matches[0],reference.message);
      if(!reference.message||found){if(dialog.open)dialog.close();onSelect(matches[0].id,found?.domId);return;}
    }
    open();project.value='';search.value=url;
    notice=chatText(!matches.length?'見つからない会話リンクです。参照できる履歴を「会話を取り込む」から取り込めます。':matches.length>1?'同じ出典の履歴が複数あります。開く会話を選んでください。':'元の発言が更新または削除されました。会話から発言を選び直してください。');render();search.focus();
  }
  list.addEventListener('click',event=>{
    const button=event.target.closest('[data-history-id]');
    if(!button||!getChats().some(chat=>chat.id===button.dataset.historyId))return;
    const id=button.dataset.historyId;
    const chat=getChats().find(item=>item.id===id);
    if(destination){pickMessage(chat);return;}
    const reference=parseConversationLink(search.value.trim());
    const found=reference?.message&&findAnchoredMessage(chat,reference.message);
    dialog.close();onSelect(id,found?.domId);
  });
  return {render,open,openReference};
}

function importSummary(imported, skipped, failed) {
  return chatText('{count}件を取り込みました。',{count:imported||0}) + (skipped?chatText(' {count}件は取り込み済みです。',{count:skipped}):'') + (failed?chatText(' {count}件でエラーが発生しました。',{count:failed}):'');
}

function initCodexMigration({api,onImported,isLocal,getDemo,dates}) {
  const element=id=>document.getElementById(id);
  const fields=element('history-migration-fields'),archived=element('history-codex-archived'),fileSource=element('history-file-source');
  const load=element('history-codex-load'),more=element('history-codex-more'),list=element('history-codex-list');
  const selection=element('history-codex-selection'),select=element('history-codex-select'),submit=element('history-codex-import');
  const files=element('history-codex-files'),status=element('history-migration-status'),error=element('history-migration-error'),warnings=element('history-migration-warnings');
  const batchSize=20;
  let busy=false,rows=[],cursor=null,selected=new Set(),message='',requested=false;
  function refresh() {
    const unavailable=getDemo()||typeof api!=='function';
    fields.disabled=busy||unavailable;
    files.disabled=busy||unavailable;
    element('history-finish').disabled=busy;
    fields.setAttribute('aria-busy',String(busy));
    load.textContent=requested?chatText('一覧を再読み込み'):chatText('このアプリの履歴を表示');
    more.hidden=!cursor;
    selection.hidden=!rows.length&&!cursor;
    submit.disabled=busy||unavailable||!selected.size;
    submit.textContent=selected.size?chatText('選択した{count}件を取り込む', {count:selected.size}):chatText('選択した会話を取り込む');
    select.textContent=selected.size?chatText('選択を解除'):chatText('全件を選択');
    status.textContent=getDemo()?chatText('デモではCodexの履歴を取り込みません。'):message;
  }
  function fail(value){error.textContent=value||'';error.hidden=!value;}
  function importProgress(){
    let imported=0,skipped=0,failed=0;
    const notices=new Set(),details=[];
    return {
      count:()=>imported+skipped,
      add(result){
        imported+=result.imported||0;skipped+=result.skipped||0;
        for(const warning of result.warnings||[]){
          const value=typeof warning==='string'?warning:warning?.message;
          if(value&&notices.size<10)notices.add(value.slice(0,500));
        }
      },
      error(label,reason){
        failed++;
        if(details.length<10)details.push(String(label).slice(0,200)+' · '+String(reason).slice(0,500));
      },
      finish(interruption){
        if(failed>details.length)details.push('…');
        if(interruption)details.push(String(interruption.message||interruption).slice(0,500));
        message=importSummary(imported,skipped,failed);fail(details.join('\n'));showWarnings([...notices]);
      }
    };
  }
  // Both endpoints validate a batch before committing it. Split a rejected
  // batch in input order so a single corrupt chat cannot hide its neighbours.
  async function importBatch(items,request,accepted,failed){
    let result;
    try{result=await request(items);}catch(reason){
      const detail=String(reason?.displayReason||reason?.message||reason);
      // Transport and storage errors affect the entire operation. A dropped
      // response can also follow a commit; leave the selection available to retry.
      if(reason instanceof TypeError||reason?.name==='AbortError'||reason?.name==='SyntaxError'||
        /(?:\b(?:ENOSPC|EROFS|ECONNREFUSED)\b|会話を保存できません|Codexに接続してください)/u.test(detail))throw reason;
      if(items.length===1){failed(items[0],detail);return;}
      const half=Math.ceil(items.length/2);
      await importBatch(items.slice(0,half),request,accepted,failed);
      await importBatch(items.slice(half),request,accepted,failed);
      return;
    }
    // UI errors after a successful commit are never treated as bad input.
    await accepted(items,result);
  }
  function showWarnings(values=[]) {
    warnings.replaceChildren();
    for(const value of [...new Set(values.map(value=>typeof value==='string'?value:value?.message).filter(Boolean))]){
      const item=document.createElement('li');item.textContent=value;warnings.append(item);
    }
    warnings.hidden=!warnings.childElementCount;
  }
  function renderRows() {
    list.replaceChildren();
    for(const row of rows){
      const label=document.createElement('label');label.className='history-codex-row';
      const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.dataset.codexHistoryId=row.id;checkbox.checked=selected.has(row.id);
      const text=document.createElement('span'),title=document.createElement('strong'),metadata=document.createElement('small');
      title.textContent=row.title||chatText('タイトルのない会話');
      const timestamp=typeof row.updatedAt==='number'?row.updatedAt:Date.parse(row.updatedAt);
      metadata.textContent=[Number.isFinite(timestamp)&&timestamp>0&&timestamp<=8640000000000000?dates.format(timestamp):chatText('更新日時不明'),row.imported?chatText('保存済み・更新可'):''].filter(Boolean).join(' · ');
      text.append(title,metadata);label.append(checkbox,text);list.append(label);
    }
    refresh();
  }
  async function run(action) {
    if(busy||getDemo()||typeof api!=='function')return;
    busy=true;fail('');showWarnings();refresh();
    try{await action();}catch(reason){message=chatText('操作を完了できませんでした。内容を確認して再試行してください。');fail(reason?.message||chatText('履歴の取り込みに失敗しました。'));}
    finally{busy=false;refresh();}
  }
  async function readPage(pageCursor) {
    const result=await api('history/codex/list',{cursor:pageCursor,archived:archived.checked});
    if(!Array.isArray(result.data))throw Error(chatText('Codexの会話一覧を読み込めませんでした。'));
    return result;
  }
  function appendPage(result,known) {
    for(const row of result.data){
      if(typeof row.id==='string'&&!known.has(row.id)){rows.push(row);known.add(row.id);}
    }
    cursor=result.nextCursor||null;
  }
  async function loadRows(append) {
    const requestedCursor=append?cursor:null;
    if(append&&!requestedCursor)return;
    await run(async()=>{
      requested=true;load.hidden=false;
      message=chatText('Codexの会話を読み込んでいます…');refresh();
      const result=await readPage(requestedCursor);
      if(!append){rows=[];selected.clear();}
      appendPage(result,new Set(rows.map(row=>row.id)));
      message=rows.length?chatText('{count}件の会話を表示しています。',{count:rows.length}):chatText('該当する会話はありません。Codex アプリの履歴ファイルも取り込めます。');
      if(!rows.length&&!cursor)fileSource.open=true;
      renderRows();
    });
  }
  load.addEventListener('click',()=>loadRows(false));
  more.addEventListener('click',()=>loadRows(true));
  archived.addEventListener('change',()=>{
    rows=[];cursor=null;selected.clear();renderRows();loadRows(false);
  });
  list.addEventListener('change',event=>{
    const checkbox=event.target.closest('[data-codex-history-id]');if(!checkbox)return;
    if(checkbox.checked)selected.add(checkbox.dataset.codexHistoryId);else selected.delete(checkbox.dataset.codexHistoryId);
    refresh();
  });
  select.addEventListener('click',()=>run(async()=>{
    if(selected.size){selected.clear();renderRows();return;}
    const known=new Set(rows.map(row=>row.id)),visited=new Set();
    while(cursor){
      if(visited.has(cursor))throw Error(chatText('履歴のページを確認できません。再読み込みしてください。'));
      visited.add(cursor);
      message=chatText('Codexの会話を読み込んでいます…');refresh();
      appendPage(await readPage(cursor),known);
    }
    selected=known;message=chatText('{count}件の会話を表示しています。',{count:rows.length});renderRows();
  }));
  submit.addEventListener('click',()=>run(async()=>{
    const ids=[...selected],byId=new Map(rows.map(row=>[row.id,row])),progress=importProgress();
    const request=threadIds=>api('history/codex/import',{threadIds,archived:archived.checked,locale:getLocale()});
    async function accepted(threadIds,result){
      for(const id of threadIds){
        const row=byId.get(id);
        if(row)row.imported=true;
        selected.delete(id);
      }
      progress.add(result);
      await onImported(result);
    }
    let interrupted;
    try{
      for(let i=0;i<ids.length;i+=batchSize){
        message=chatText('会話を取り込み中（{done}/{total}）',{done:i,total:ids.length});refresh();
        await importBatch(ids.slice(i,i+batchSize),request,accepted,(id,detail)=>progress.error(byId.get(id)?.title||id,detail));
      }
    }catch(reason){interrupted=reason;}
    progress.finish(interrupted);renderRows();
  }));
  files.addEventListener('change',()=>{
    const chosen=[...files.files];files.value='';
    if(!chosen.length)return;
    run(async()=>{
      const progress=importProgress(),encoder=new TextEncoder();
      const targetBytes=4*1024*1024;
      let pending=[],bytes=0;
      const request=part=>api('history/codex/file',{name:'rollout-bundle.jsonl',
        text:part.map(item=>item.text).join('\n'),locale:getLocale()});
      async function flush(){
        if(!pending.length)return;
        await importBatch(pending,request,async(part,result)=>{
          progress.add(result);await onImported(result);
          message=chatText('取り込み済み {count}件 · {name}',{count:progress.count(),name:part.at(-1).name});refresh();
        },(item,detail)=>progress.error(item.label,detail));
        pending=[];bytes=0;
      }
      async function* fileEntries(){
        for(const [index,file] of chosen.entries()){
          message=chatText('ファイルを取り込んでいます（{index}/{total}）: {name}', {index:index+1,total:chosen.length,name:file.name});refresh();
          try{
            if(!/\.jsonl$/i.test(file.name))throw Error(chatText('rollout-*.jsonl の履歴ファイルを選択してください。'));
            let number=0;
            for await(const item of rolloutSessions(file)){
              const label=file.name+' #'+(++number);
              if(item.error)progress.error(label,item.error);
              else yield {name:file.name,label,text:item.text};
            }
          }catch(reason){progress.error(file.name,reason?.message||chatText('取り込みに失敗しました。'));}
        }
      }
      let interrupted;
      try{
        for await(const item of fileEntries()){
          const length=encoder.encode(item.text).length;
          if(pending.length&&bytes+length+1>targetBytes)await flush();
          bytes+=length+(pending.length?1:0);pending.push(item);
          // A valid individual session can exceed the normal batch byte target.
          if(pending.length===batchSize||bytes>=targetBytes)await flush();
        }
        await flush();
      }catch(reason){interrupted=reason;}
      progress.finish(interrupted);
    });
  });
  refresh();
  return {refresh,openCandidates(){
    if(isLocal()){fileSource.open=true;load.hidden=false;return;}
    if(!requested)loadRows(false);
  }};
}
