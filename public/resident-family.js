import {getLocale, onLocaleChange, worldText as t} from './i18n-world.js';
import {familyPicture} from './resident-family-art.js';
import {characterPortrait} from './character-appearance.js';

const stages={proposed:'求婚中',married:'結婚',infant:'幼児',child:'子ども',youth:'少年・少女',adult:'成人',independent:'独立'};
const skills={research:'調査',build:'ものづくり',design:'設計',review:'検討'};
const outlooks={inventor:'発明家',explorer:'探検家',helper:'人を助けるのが好き'};
const reports={
  askParent:'日記に相談を置きました。まだ送信していません。',closeParent:'日記の相談を閉じました。',
  learnParent:'姫ピヨが親のひとことを覚えました。',approveAlias:'同じ意味の聞き方を覚えました。',
  rememberExperience:'自分の経験を記録しました。',resetExperience:'経験を消して、生まれたときの関心に戻しました。',
  teachVoice:'ことばを覚えました。',resetVoice:'初めのことばに戻しました。',
  letter:'手紙を日記に残しました。まだ送信していません。',answerLetter:'返事を日記に挟みました。',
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

function passageChooser(name,options) {
  const source=choices(name,[['',t('一節を選ぶ')],...options.map(o=>{
    const period=o.turn?t(o.turn==='first'?'初めての会話':'一人で取り組んだ日')+' · ':'';
    return [o.digest,period+o.excerpt];
  })]);
  const preview=el('blockquote','','family-excerpt');
  preview.hidden=true;
  preview.setAttribute('aria-live','polite');
  const selected=()=>options.find(o=>o.digest===source.value);
  source.addEventListener('change',()=>{
    preview.textContent=selected()?.excerpt||'';
    preview.hidden=!preview.textContent;
  });
  return {source,preview,selected};
}

function letters(f,act,draftLetter) {
  const panel=el('section',undefined,'family-letters');
  const title=el('h4',t('巣立ちの手紙'));
  panel.append(title);
  const letter=f.letter;
  if(!letter) {
    const options=f.letterOptions||[];
    if(!options.length){
      panel.append(hint('今は引用できる返事がありません。会話の終了後に日記を更新してください。'));
      return panel;
    }
    const {source,preview,selected}=passageChooser('source',options);
    const recipient=choices('parentId',[['',t('宛先を選ぶ')],...f.parentIds.map((id,i)=>[id,
      t('{name}へ · {word}',{name:f.names[i],word:f.entries[i].focus})])]);
    const stance=choices('stance',[['',t('今の気持ちを選ぶ')],['keep',t('受け継ぐ')],
      ['question',t('問い直す')],['open',t('まだわからない')]]);
    const note=el('input');
    note.name='note';note.maxLength=160;note.required=true;
    note.placeholder=t('例　本当に鍵がいるのかな？');
    panel.append(el('p',t('{name}の役で、あの頃の自分の言葉に今の一筆を添えます。',{name:f.childName})),
      submission('letter',t('手紙を封じて日記に残す'),({parentId,stance,note})=>{
        const {digest,messageId}=selected();
        act('letter',{actorId:f.childId,parentId,stance,note,digest,messageId});
      },field(t('親と、受け取った言葉'),recipient),field(t('あの頃の自分の言葉'),source),preview,
      field(t('今、どう思う？'),stance),field(t('今の一筆（160文字まで）'),note),
      hint('手紙は一冊に一通。封じた後は書き直せません。この操作では送信しません。')));
    return panel;
  }
  const name=f.names[f.parentIds.indexOf(letter.parentId)];
  const paper=el('article',undefined,'family-book family-letter');
  paper.append(familyPicture(f,'portrait'),el('h4',t('{child}から{name}へ',{child:f.childName,name})),
    el('small',t(letter.quote.turn==='first'?'初めての会話':'一人で取り組んだ日')),
    el('p',letter.text,'family-letter-text'));
  panel.append(paper);
  if(letter.reply) {
    const reply=el('div',undefined,'family-entry family-letter-reply');
    reply.append(el('strong',t('{name}からの返事',{name})),el('p',letter.reply.excerpt));
    paper.append(reply);
  } else if(f.replyOptions?.length) {
    const {source,preview,selected}=passageChooser('replySource',f.replyOptions);
    panel.append(submission('answerLetter',t('返事を日記に挟む'),()=>{
      const {digest,messageId}=selected();
      act('answerLetter',{actorId:letter.parentId,digest,messageId});
    },field(t('{name}からの返事',{name}),source),preview,
    hint('親の会話にあった話題が含まれることがあります。内容を確かめてください。'),
    hint('残せる返事は一節だけです。後から差し替えることはできません。')));
  } else if(draftLetter) {
    panel.append(hint('このまま日記にしまっておいても構いません。下書きには上の手紙だけが入ります。'),
      button('draftLetter',t('{name}の会話で下書きにする',{name}),()=>draftLetter(letter.parentId,letter.text,f.childId)),
      hint('送信すると、選択中のAIに手紙が渡ります。文面を変えずに送り、返事を受け取ったら日記を開き直してください。'));
  }
  return panel;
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

function speaker(portrait,label) {
  const title=el('strong',undefined,'family-speaker');
  title.append(portrait,el('span',label));
  return title;
}

function parentCard(f,act,draftLetter) {
  const q=f.consultation, name=f.names[f.parentIds.indexOf(q.parentId)];
  const box=el('section',undefined,'family-consultation');
  if(f.parentAdvice){
    const {messageId,digest,excerpt}=f.parentAdvice;
    if(q.compare)box.append(el('strong',t('前に教わった質問')),el('p',q.compare.prompt,'family-question'));
    box.append(el('strong',t(q.compare?'今回の聞き方':'姫ピヨからの質問')),el('p',q.prompt,'family-question'),
      speaker(characterPortrait(q.parentId),t('親の{name}の返事（GPT）',{name})),
      el('blockquote',excerpt,'family-advice'));
    if(q.compare){
      if(f.parentLessonStatus==='alias'){
        box.append(hint('親は同じ意味だと答えました。あなたも同じだと思いますか？'),
          button('approveAlias',t('言い換えを覚える'),
            ()=>act('approveAlias',{actorId:f.childId,messageId,digest})));
      }else{
        box.append(hint(f.parentLessonStatus==='different'?'親は別の質問だと答えました。答えは共有しません。':
          '同じ意味とは確認できませんでした。答えは共有しません。'));
      }
    }else if(f.parentLessonStatus==='ready'){
      box.append(button('learnParent',t('姫ピヨに教える'),
        ()=>act('learnParent',{actorId:f.childId,messageId,digest})));
    }else{
      const reason=f.parentLessonStatus==='known'?'この質問には、すでに教えた答えがあります。':
        f.parentLessonStatus==='full'?'教材は12組までです。':
        'このままでは覚えられません。下の欄で、ひらがな24文字以内にして教えてください。';
      box.append(hint(reason));
    }
  }else{
    box.append(el('strong',t('{name}への相談',{name})),el('p',q.text,'family-question'),
      hint('親の会話で GPT を選び、下書きを確認して送信してください。利用枠や料金がかかり、親の会話履歴も使われることがあります。'));
    if(draftLetter)box.append(button('draftParent',t('親の会話に下書きを置く'),
      ()=>draftLetter(q.parentId,q.text,f.childId,true)));
    box.append(hint('文面を変えずに送信してから日記を更新すると、ここに返事が届きます。'));
  }
  const close=f.parentAdvice?t('教えずに閉じる'):t('日記の相談を閉じる');
  box.append(button('closeParent',close,()=>act('closeParent',{actorId:f.childId})),
    hint('閉じても親の会話や下書きは残ります。'));
  return box;
}

const sourceLabels={parent:'親に教わった答え',alias:'確認した言い換え',manual:'手入力の教材',legacy:'以前の教材・出典不明',
  unknown:'まだ教わっていない質問です。今のひとことは未確認です。'};

function showAnswer(output,f,prompt,{answer,source},learned=false) {
  output.replaceChildren(el('strong',t(learned?(source==='alias'?'別の聞き方で質問':'もう一度、同じ質問'):'質問')),
    el('p',prompt,'family-question'),
    speaker(familyPicture(f,'portrait'),t(source==='unknown'?'姫ピヨのつぶやき':'姫ピヨの答え')),
    el('blockquote','「'+answer+'」','family-advice'),el('p',t(sourceLabels[source]??sourceLabels.legacy),'family-origin'));
  if(learned)output.append(el('strong',t(source==='alias'?'次からはこの聞き方でも答えられるよ。':'この答えを覚えました。'),'family-learned'));
}

// Read back through the model. Keep the user's current input independent
// from the stored question, even if it changed while the parent replied.
async function recallLesson(output,f,api,prompt) {
  output.textContent=t('考え中…');
  try {
    const result=await api('resident-voice',{id:f.id,revision:f.revision,prompt});
    showAnswer(output,f,prompt,result,true);
  } catch(error) {
    output.textContent=error.displayReason||t('日記を更新してください。');
  }
}

function voicePanel(f,act,api,draftLetter) {
  const panel=el('details',undefined,'family-voice'), prompt=input('prompt',48), answer=input('answer',24);
  const pairs=f.voiceLessons??[], output=el('section',undefined,'family-spoken');
  output.setAttribute('role','status');
  const offer=el('div');
  let edit=0;
  function invalidate(){
    edit++;
    output.textContent='';
    ask.after(output);
    offer.replaceChildren();
  }
  prompt.addEventListener('input',invalidate);
  const ask=button('askVoice',t('聞く'),async()=>{
    if(!prompt.reportValidity())return;
    ask.disabled=true;
    invalidate();
    const text=prompt.value, submitted=edit;
    output.textContent=t('考え中…');
    try {
      const result=await api('resident-voice',{id:f.id,revision:f.revision,prompt:text});
      if(submitted!==edit||text!==prompt.value)return;
      showAnswer(output,f,text,result);
      if(result.suggestParent&&!f.consultation){
        offer.append(el('strong',t('まだ教わってないよ。親に聞いてみてもいい？')),
          hint('どちらか一人を選ぶと、相談をこの日記に残します。まだ送信しません。'),
          row(...f.parentIds.map((parentId,i)=>button('askParent',t('{name}に相談する',{name:f.names[i]}),()=>{
            if(submitted===edit&&text===prompt.value)act('askParent',{actorId:f.childId,parentId,prompt:text});
          }))));
        const sources=(f.voiceSources??[]).filter(s=>s.kind==='parent'&&s.aliases.length<3);
        if(sources.length){
          const pick=choices('compareDigest',[['',t('前の質問を選ぶ')],...sources.map(s=>[s.digest,s.prompt])]);
          offer.append(field(t('同じことを聞きたかった？'),pick),
            hint('教えてくれた親に二つの質問を見せて、同じ意味か確かめられます。'),
            button('compareParent',t('親に聞き方を確かめる'),()=>{
              if(submitted!==edit||text!==prompt.value||!pick.reportValidity())return;
              const original=sources.find(s=>s.digest===pick.value);
              act('askParent',{actorId:f.childId,parentId:original.parentId,prompt:text,compareDigest:original.digest});
            }));
        }
      }
    } catch(error) {
      if(submitted===edit)output.textContent=error.displayReason||t('日記を更新してください。');
    } finally {ask.disabled=false;}
  });
  const topics=(f.currentTopics??[]).map(({topic})=>button('topic',topic,()=>{
    invalidate();prompt.value=topic;prompt.focus();
  }));
  panel.append(el('summary',t('姫ピヨ · {name}のことば',{name:f.childName})+' ('+pairs.length+'/12)'));
  if(f.consultation){
    panel.open=true;
    prompt.value=f.consultation.prompt;
    panel.append(parentCard(f,act,draftLetter));
  }
  panel.append(hint('日本語の練習です。聞くだけでは覚えません。教えた組だけをこの日記に保存します。'),
    row(...topics),field(t('呼びかけ'),prompt),ask,output,offer,
    field(t('教える返事（ひらがな・姫ピヨ・記号）'),answer),
    button('teachVoice',t('教える'),()=>{
      if(prompt.reportValidity()&&answer.reportValidity())
        act('teachVoice',{prompt:prompt.value,answer:answer.value});
    }));
  for(const [q,a] of pairs){
    const source=f.voiceSources?.find(s=>s.prompt===q);
    const label=source?.kind==='parent'?t('{name}に教わったこと',{name:f.names[f.parentIds.indexOf(source.parentId)]}):
      t(source?.kind==='manual'?sourceLabels.manual:sourceLabels.legacy);
    const item=el('section',undefined,'family-knowledge');
    item.append(el('strong',label),el('p',q+' → '+a));
    for(const alias of source?.aliases??[])item.append(el('p',t('別の聞き方　{prompt}',{prompt:alias.prompt})));
    panel.append(item);
  }
  if(pairs.length){
    const check=el('input');check.type='checkbox';
    const reset=button('resetVoice',t('ことばをリセット'),()=>act('resetVoice'));
    reset.disabled=true;
    check.onchange=()=>{reset.disabled=!check.checked;};
    panel.append(field(t('この子の教材をすべて消す'),check),reset);
  }
  return panel;
}

function experiencePanel(f,act){
  const panel=el('details',undefined,'family-growth'), notes=f.experiences??[];
  const counts=f.consultationCounts??{opened:0,replied:0,taught:0,linked:0};
  const next=f.currentTopics?.[0];
  const card=el('section',undefined,'family-next-topic');
  card.append(speaker(familyPicture(f,'portrait'),t('次に試したいこと')),
    el('p',next?.topic??t('まだ決めていません。'),'family-topic'));
  if(next)card.append(el('p',t(next.source==='experience'?'自分で試して好きになったこと':'親から受け継いだ関心')));
  card.append(el('strong',t('生まれたときの関心')),el('p',f.traits.interests.join(' · ')),
    el('strong',t('親との相談')));
  const stats=el('dl',undefined,'family-counts');
  for(const [label,count] of [['日記に残した相談',counts.opened],['終了時に確認した返事',counts.replied],
    ['教わった答え',counts.taught],['確認した言い換え',counts.linked]]){
    stats.append(el('dt',t(label)),el('dd',String(count)));
  }
  card.append(stats);
  panel.append(el('summary',t('姫ピヨの成長日記')),card,
    el('strong',t('自分の経験')+' ('+notes.length+'/12)'));
  for(const note of notes){
    const entry=el('section',undefined,'family-knowledge');
    entry.append(el('strong',t(note.choice==='more'?'もっと試したい':'ひと休み')+' · '+note.focus),
      el('p',note.excerpt));
    panel.append(entry);
  }
  if(f.experienceOptions?.length){
    const {source,preview,selected}=passageChooser('experienceSource',f.experienceOptions);
    const choice=choices('experienceChoice',[['',t('気持ちを選ぶ')],['more',t('もっと試したい')],['rest',t('ひと休み')]]);
    panel.append(hint('自分の会話から一節を選びます。次に試す話題が変わります。教わった答えは変わりません。'),
      submission('rememberExperience',t('経験を記録する'),values=>{
        const {messageId,userId,digest}=selected();
        act('rememberExperience',{actorId:f.childId,messageId,userId,digest,focus:values.experienceFocus,choice:values.experienceChoice});
      },field(t('自分で答えた一節'),source),preview,
      field(t('一節の中の言葉（24文字まで）'),input('experienceFocus',24)),field(t('今の気持ち'),choice)));
  }else if(notes.length<12){
    panel.append(hint('初めての会話や単独の成果を記録すると、ここで振り返れます。独立後の会話も選べます。'));
  }
  if(notes.length){
    const check=el('input');check.type='checkbox';
    const reset=button('resetExperience',t('経験だけを消す'),()=>act('resetExperience',{actorId:f.childId}));
    reset.disabled=true;
    check.onchange=()=>{reset.disabled=!check.checked;};
    panel.append(field(t('この子の経験をすべて消す'),check),reset);
  }
  return panel;
}

function familyPage(page,f,{openChat,visit,draftLetter,api},save) {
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
    page.append(links,voicePanel(f,act,api,draftLetter),experiencePanel(f,act));
  }
  page.append(stage,nextStep(f,act));
  if(f.stage==='independent')page.append(letters(f,act,draftLetter));
  if(f.childId)page.append(inheritance(f));
}

export function initFamilyDiary({api,openChat,visit,draftLetter,demo}) {
  const get=id=>document.getElementById(id);
  const root=get('resident-family');
  if(!root || demo)return;
  const shelf=get('family-select'),refresh=get('family-refresh'),page=get('family-page'),status=get('family-status');
  root.hidden=false;
  let selected=null, renderedId=null, data, busy=false;
  function render(action) {
    if(!data)return;
    // Both panels share a revision. Updating one must not erase an unsent
    // draft in the other. Never persist it or carry it to a different book.
    const experienceEdit=action==='rememberExperience'||action==='resetExperience';
    const consultEdit=experienceEdit||action==='askParent'||action==='closeParent'||action==='learnParent'||action==='approveAlias';
    const personal=renderedId===selected&&page.querySelector('.family-growth');
    const voiceEdit=action==='teachVoice'||action==='resetVoice'||consultEdit;
    const letterEdit=action==='letter'||action==='answerLetter';
    const panel=voiceEdit?'.family-letters':letterEdit?'.family-voice':null;
    const previous=panel&&selected===renderedId&&page.querySelector(panel);
    const draft=previous?Array.from(previous.querySelectorAll('[name]'),el=>[el.name,el.value]):[];
    const voiceDraft=consultEdit&&renderedId===selected?page.querySelector('.family-voice'):null;
    const {families,candidates}=data;
    const current=families.find(f=>f.id===selected);
    const titles=families.map(f=>[f.id,f.names.join(' · ')+' — '+t(stages[f.stage])]);
    const options=choices('family',[...titles,['',t('新しい交換日記')]]);
    shelf.replaceChildren(...options.children);
    shelf.value=current?.id||'';
    renderedId=current?.id??null;
    page.dataset.stage=current?.stage||'new';
    page.replaceChildren();
    if(current)familyPage(page,current,{openChat,visit,draftLetter,api},save);
    else proposal(page,candidates,save);
    if(personal&&current?.childId){
      const growth=page.querySelector('.family-growth');
      growth.open=experienceEdit||personal.open;
      if(!experienceEdit){
        for(const old of personal.querySelectorAll('[name]')){
          const control=growth.querySelector('[name="'+old.name+'"]');
          if(!control)continue;
          control.value=old.value;
          if(control.tagName==='SELECT')control.dispatchEvent(new Event('change'));
        }
      }
    }
    if(voiceDraft&&current?.childId){
      if(experienceEdit)page.querySelector('.family-voice').open=voiceDraft.open;
      for(const old of voiceDraft.querySelectorAll('[name]')){
        const control=page.querySelector('.family-voice [name="'+old.name+'"]');
        if(control)control.value=old.value;
      }
    }
    const next=previous&&current&&page.querySelector(panel);
    if(next){
      if(letterEdit)next.open=previous.open;
      for(const [key,value] of draft){
        const control=next.querySelector('[name="'+key+'"]');
        if(!control)continue;
        control.value=value;
        if(control.tagName==='SELECT')control.dispatchEvent(new Event('change'));
      }
    }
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
      const savedQuestion=data?.families.find(f=>f.id===selected)?.consultation?.prompt;
      data=action?await api('resident-family',{...values,action,locale:getLocale()}):await read();
      if(action==='propose')selected=findProposal();
      if(action==='decline')selected='';
      if(selected==null)selected=data.families[0]?.id||'';
      const current=data.families.find(f=>f.id===selected);
      status.textContent=action?t(reports[action],{name:current?.childName}):'';
      render(action);
      if(action==='teachVoice'||action==='resetVoice'||action==='closeParent')page.querySelector('.family-voice').open=true;
      if(action==='askParent')reveal=page.querySelector('.family-consultation');
      if(action==='rememberExperience'||action==='resetExperience')reveal=page.querySelector('.family-next-topic');
      if(action==='learnParent'||action==='approveAlias'){
        const panel=page.querySelector('.family-voice');
        panel.open=true;
        reveal=panel.querySelector('.family-spoken');
        panel.querySelector('summary').after(reveal);
        await recallLesson(reveal,current,api,savedQuestion);
      }
      if(action==='letter'||action==='answerLetter')reveal=page.querySelector('.family-letter');
      if(action==='birth')reveal=page.querySelector('.family-ink');
      if(action==='leave')reveal=page.querySelector('.family-stage');
    }catch(error){
      if(action){
        try {
          const latest=await read(), previous=data;
          data=latest;
          if(action==='propose')selected=findProposal()||'';
          // Keep the user's draft on validation errors. Never replay a write.
          if(JSON.stringify(previous)!==JSON.stringify(latest))render(action);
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
