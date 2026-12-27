import {getLocale, onLocaleChange, worldText as t} from './i18n-world.js';
import {familyPicture} from './resident-family-art.js';
import {characterPortrait} from './character-appearance.js';

const stages={proposed:'求婚中',married:'結婚',infant:'幼児',child:'子ども',youth:'少年・少女',adult:'成人',independent:'独立'};
const skills={research:'調査',build:'ものづくり',design:'設計',review:'検討'};
const outlooks={inventor:'発明家',explorer:'探検家',helper:'人を助けるのが好き'};
const reports={
  teachVoice:'ことばを覚えました。',resetVoice:'初めのことばに戻しました。',
  propose:'求婚の返事を待っています。',accept:'二人が結婚しました。交換日記の始まりです。',
  decline:'求婚を断りました。',write:'日記に一節を残しました。',reset:'白紙に戻しました。',
  birth:'三人目の筆跡です。{name}が生まれました。',grow:'初めての会話を記録しました。',
  learn:'共同作業を記録しました。',complete:'一人で成し遂げたことを記録し、成人しました。',leave:'{name}が独立しました。'
};
const el=(tag,text,cls)=>{
  const n=document.createElement(tag);
  if(text!==undefined)n.textContent=text;
  if(cls)n.className=cls;
  return n;
};
const row=(...items)=>{const n=el('div',undefined,'twin-actions');n.append(...items);return n;};
const hint=label=>el('p',t(label),'history-help');
function button(action,label,onclick) {
  const n=el('button',label,onclick?'outline':'primary');
  n.type=onclick?'button':'submit';
  n.dataset.familyAction=action;
  if(onclick) n.addEventListener('click',onclick);
  return n;
}
function choices(name,options) {
  const n=el('select');
  n.name=name;
  n.required=true;
  for(const [id,label] of options) {
    const opt=el('option',label);opt.value=id;n.append(opt);
  }
  return n;
}
function input(name,maxLength) {
  const n=el(maxLength>100?'textarea':'input');
  n.name=name;
  n.required=true;
  n.maxLength=maxLength;
  return n;
}
function field(label,control) {
  const n=el('label',label);
  n.append(control);
  return n;
}
function submission(action,label,submit,...items) {
  const form=el('form');
  form.append(...items,button(action,label));
  form.addEventListener('submit',event=>{
    event.preventDefault();
    submit(Object.fromEntries(new FormData(form)));
  });
  return form;
}

function proposal(page,candidates,save) {
  page.append(el('h3',t('新しい交換日記')),
    hint('二人の役を演じて約束を交わします。家族の操作はこの端末に保存され、AIを呼び出しません。'));
  if(candidates.length<2) {
    page.append(hint('発言のある通常の会話か、独立した住民が二人必要です。求婚中、既婚、作業中の人は選べません。'));
    return;
  }
  const options=[['',t('住民を選ぶ')],...candidates.map(c=>[c.id,c.name])];
  const first=choices('parentA',options),second=choices('parentB',options);
  const distinct=()=>{
    for(const option of second.options)option.disabled=!!first.value&&option.value===first.value;
    if(second.value===first.value) second.value='';
  };
  first.addEventListener('change',distinct);
  page.append(submission('propose',t('求婚する'),({parentA,parentB,promise})=>{
    const epoch=candidates.find(c=>c.id===parentA).epoch;
    save('propose',{parentIds:[parentA,parentB],promise,epoch});
  }, row(field(t('求婚する人'),first),field(t('相手'),second)),
    field(t('これから二人で大切にしたいこと'),input('promise',120)),
    hint('例　夜遅く帰る人にも、本を読む時間を作ろう。')));
}

function entryForm(f,act) {
  const index=f.entries.length;
  const options=f.options||[];
  if(!options.length)return hint('書ける一節がありません。元の会話を続けてから日記を更新してください。');
  const pick=choices('messageId',options.map(({digest,excerpt})=>[digest,excerpt]));
  const excerpt=el('blockquote',options[0].excerpt,'family-excerpt');
  const focus=input('focus',32);
  const selected=()=>options.find(o=>o.digest===pick.value);
  pick.addEventListener('change',()=>{excerpt.textContent=selected().excerpt; focus.value='';});
  return submission('write',t('日記に書く'),values=>{
    act('write',{...values,actorId:f.parentIds[index],messageId:selected().messageId,digest:selected().digest});
  }, el('h4',t('次の書き手は{name}です',{name:f.names[index]})),
    field(t('元の会話から一節を選ぶ'),pick),excerpt,
    row(field(t('一節の中の関心語（32文字まで）'),focus),
      field(t('得意なこと'),choices('skill',Object.entries(skills).map(([id,key])=>[id,t(key)])))),
    hint('一節は日記に残ります。子の会話には二人の関心語を使った問いが入ります。'));
}

function notebook(f) {
  const paper=el('article',undefined,'family-book');
  paper.append(el('h4',t(f.stage==='proposed'?'求婚の言葉':'二人の約束')),el('p',f.promise));
  for(const entry of f.entries) {
    const line=el('div',undefined,'family-entry');
    line.append(el('strong',f.names[f.parentIds.indexOf(entry.id)]),el('p',entry.excerpt),
      el('small',t('関心　{interest}　·　得意なこと　{skill}',{interest:entry.focus,skill:t(skills[entry.skill])})));
    paper.append(line);
  }
  if(f.childId) {
    const third=el('div',undefined,'family-entry family-ink');
    third.append(familyPicture(f,'portrait'),el('strong',t('三人目の筆跡 · {name}',{name:f.childName})),el('p',f.question));
    paper.append(third);
  }
  return paper;
}

function inheritance(f) {
  const record=el('div',undefined,'family-record');
  const {traits,names,childName}=f;
  record.append(el('h4',t('{name}が受け継いだもの',{name:childName})));
  names.forEach((name,i)=>{
    const attribute=i?'瞳の色':'髪色',color=i?traits.eyes:traits.hair;
    const swatch=el('span',undefined,'family-swatch');
    swatch.style.backgroundColor=color;
    record.append(row(swatch,el('span',t('{name}から　{focus}、{skill}、{feature}（{color}）',{
      name,focus:traits.interests[i],skill:t(skills[traits.skills[i]]),feature:t(attribute),color}))));
  });
  record.append(el('p',t('本人の視点 · {outlook}',{outlook:t(outlooks[traits.outlook])})));
  if(f.lesson) {
    const i=f.parentIds.indexOf(f.mentorId);
    record.append(el('strong',t('{name}と一緒に学んだこと · {skill}',{name:names[i],skill:t(skills[traits.skills[i]])})),el('p',f.lesson));
  }
  if(f.result)record.append(el('strong',t('一人で成し遂げたこと')),el('p',f.result));
  return record;
}

function nextStep(f,act) {
  const name=f.childName;
  switch(f.stage) {
    case 'proposed': {
      const actorId=f.parentIds[1];
      return row(button('accept',t('{name}として承諾し、結婚する',{name:f.names[1]}),()=>act('accept',{actorId})),
        button('decline',t('断る'),()=>act('decline',{actorId})));
    }
    case 'married': {
      const panel=el('div');
      if(f.entries.length<2)panel.append(entryForm(f,act));
      else panel.append(row(button('birth',t('次のページを開く · 子どもの誕生'),()=>act('birth'))));
      if(f.entries.length)panel.append(button('reset',t('二人の日記を白紙に戻す'),()=>act('reset')));
      return panel;
    }
    case 'infant':return f.canGrow
      ? button('grow',t('初めての会話を記録する'),()=>act('grow'))
      : hint('子の会話を開き、問いに返事をしましょう。回答が完了したら日記を開き直してください。');
    case 'child':return submission('learn',t('一緒に学んだことを記録する'),values=>act('learn',values),
      field(t('一緒に取り組んだ親'),choices('mentorId',f.parentIds.map((id,i)=>[id,f.names[i]]))),
      field(t('一緒に何をしましたか？'),input('lesson',200)));
    case 'youth':return f.canGrow
      ? submission('complete',t('成果を記録して成人する'),values=>act('complete',values),
        field(t('一人で成し遂げたこと'),input('result',200)))
      : hint('子の会話で新しい仕事を一人で任せましょう。回答が完了したら日記を開き直してください。');
    case 'adult':return button('leave',t('{name}が独立して家を持つ',{name}),()=>act('leave'));
    case 'independent':return hint('独立した住民は「新しい交換日記」で新たな家庭を築けます。');
  }
}

function voicePanel(f,act,api) {
  const panel=el('details',undefined,'family-voice'), prompt=input('prompt',48), answer=input('answer',24);
  const pairs=f.voiceLessons??[], output=el('p');
  output.setAttribute('role','status');
  const ask=button('askVoice',t('聞く'),async()=>{
    if(!prompt.reportValidity())return;
    ask.disabled=true;
    const text=prompt.value;
    output.textContent=t('考え中…');
    try {
      const result=await api('resident-voice',{id:f.id,revision:f.revision,prompt:text});
      output.textContent=text+' → '+f.childName+'「'+result.answer+'」';
    } catch(error) {
      output.textContent=error.displayReason||t('日記を更新してください。');
    } finally {ask.disabled=false;}
  });
  const topics=f.traits.interests.map(topic=>button('topic',topic,()=>{
    prompt.value=topic;prompt.focus();
  }));
  panel.append(el('summary',t('姫ピヨ · {name}のことば',{name:f.childName})+' ('+pairs.length+'/12)'),
    hint('日本語の練習です。聞くだけでは覚えません。教えた組だけをこの日記に保存します。'),
    row(...topics),field(t('呼びかけ'),prompt),ask,output,
    field(t('教える返事（ひらがな・姫ピヨ・記号）'),answer),
    button('teachVoice',t('教える'),()=>{
      if(prompt.reportValidity()&&answer.reportValidity())
        act('teachVoice',{prompt:prompt.value,answer:answer.value});
    }));
  for(const [q,a] of pairs)panel.append(el('p',q+' → '+a));
  if(pairs.length){
    const check=el('input');check.type='checkbox';
    const reset=button('resetVoice',t('ことばをリセット'),()=>act('resetVoice'));
    reset.disabled=true;
    check.onchange=()=>{reset.disabled=!check.checked;};
    panel.append(field(t('この子の教材をすべて消す'),check),reset);
  }
  return panel;
}

function familyPage(page,f,{openChat,visit,api},save) {
  const act=(action,params={})=>save(action,{id:f.id,revision:f.revision,...params});
  const name=f.names.join(' · ');
  const plate=el('h3',f.marriedAt?t('二人の家 · {name}',{name}):name);
  const parents=row(...f.parentIds.map((id,i)=>{
    const link=button('parent',t('{name}の元の会話',{name:f.names[i]}),()=>openChat(id));
    link.prepend(characterPortrait(id));
    return link;
  }));
  page.append(f.marriedAt?row(familyPicture(f,'married'),plate):plate,parents,notebook(f));
  const stage=el('h4',t(stages[f.stage]),'family-stage');
  if(f.childId) {
    const links=row(button('talk',t('{name}と話す',{name:f.childName}),()=>openChat(f.childId)));
    if(visit)links.append(button('visit',t('地図で見る'),()=>visit(f.childId)));
    if(f.independentAt)page.append(row(familyPicture(f,'independent'),el('h3',t('独立した家 · {name}',{name:f.childName}))));
    page.append(links,voicePanel(f,act,api));
  }
  page.append(stage,nextStep(f,act));
  if(f.childId)page.append(inheritance(f));
}

export function initFamilyDiary({api,openChat,visit,demo}) {
  const get=id=>document.getElementById(id);
  const root=get('resident-family');
  if(!root || demo)return;
  const shelf=get('family-select'),refresh=get('family-refresh'),page=get('family-page'),status=get('family-status');
  root.hidden=false;
  let selected=null, data, busy=false;
  function render() {
    if(!data)return;
    const {families,candidates}=data;
    const current=families.find(f=>f.id===selected);
    const titles=families.map(f=>[f.id,f.names.join(' · ')+' — '+t(stages[f.stage])]);
    const options=choices('family',[...titles,['',t('新しい交換日記')]]);
    shelf.replaceChildren(...options.children);
    shelf.value=current?.id||'';
    page.dataset.stage=current?.stage||'new';
    page.replaceChildren();
    if(current)familyPage(page,current,{openChat,visit,api},save);
    else proposal(page,candidates,save);
  }
  async function read() {
    const response=await fetch('/api/resident-family',{headers:{'X-Chat-UI':'1'},cache:'no-store'});
    if(!response.ok)throw new Error();
    return response.json();
  }
  async function save(action,values={}) {
    if(busy)return;
    busy=true;
    refresh.disabled=shelf.disabled=page.inert=true;
    status.textContent=t(action?'保存しています…':'情報を読み込み中…');
    let reveal;
    function findProposal(){
      return data.families.find(f=>f.parentIds[0]===values.parentIds[0]&&
        f.parentIds[1]===values.parentIds[1]&&f.promise===values.promise.trim())?.id;
    }
    try{
      data=action?await api('resident-family',{...values,action,locale:getLocale()}):await read();
      if(action==='propose')selected=findProposal();
      if(action==='decline')selected='';
      if(selected==null)selected=data.families[0]?.id||'';
      const current=data.families.find(f=>f.id===selected);
      status.textContent=action?t(reports[action],{name:current?.childName}):'';
      render();
      if(action==='teachVoice'||action==='resetVoice')page.querySelector('.family-voice').open=true;
      if(action==='birth')reveal=page.querySelector('.family-ink');
      if(action==='leave')reveal=page.querySelector('.family-stage');
    }catch(error){
      if(action){
        try {
          const latest=await read(), previous=data;
          data=latest;
          if(action==='propose')selected=findProposal()||'';
          // Keep the user's draft on validation errors. Never replay a write.
          if(JSON.stringify(previous)!==JSON.stringify(latest))render();
        }catch{page.replaceChildren();}
      }
      status.textContent=error.displayReason||t('日記を取得できませんでした。日記を更新してから、もう一度お試しください。');
    }finally{
      refresh.disabled=shelf.disabled=page.inert=busy=false;
      if(action&&root.open&&root.closest('dialog')?.open) {
        const target=reveal||status;
        target.tabIndex=-1;
        target.focus();
        if(reveal)target.scrollIntoView({block:'center',behavior:'instant'});
      }
    }
  }
  shelf.addEventListener('change',()=>{selected=shelf.value;status.textContent='';render();});
  refresh.addEventListener('click',()=>save());
  root.addEventListener('toggle',()=>{if(root.open)save();});
  onLocaleChange(()=>{status.textContent='';render();});
  return {reopen(){if(root.open)save();}};
}
