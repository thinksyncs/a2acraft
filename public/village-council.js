import {getLocale} from './i18n.js';
import {characterPortrait} from './character-appearance.js';
import {observeVillage,newCouncil,councilView,intervene} from './village-beliefs.js';

const say=(ja,en)=>getLocale()==='ja'?ja:en;
const issue=id=>id==='guidance'?say('何を信じる？','Whom to trust?'):say('どう働く？','How to work?');
function side(id,sign){
  if(!sign)return say('迷っている','Undecided');
  if(id==='guidance')return sign>0?say('神託を頼る','Trust the oracle'):say('自分で確かめる','Check for myself');
  return sign>0?say('協力する','Work together'):say('一人で進める','Work alone');
}
function mood(t){
  return t.status==='truce'?say('休戦中','Truce'):t.status==='conflict'?say('対立中','Conflict'):
    t.people.length?say('穏やか','Calm'):say('まだ声がない','No voices yet');
}
function el(tag,text,css){
  const node=document.createElement(tag);
  if(css)node.className=css;
  if(text)node.textContent=text;
  return node;
}
function button(label,fn){
  const b=el('button',label);
  b.type='button';
  b.onclick=fn;
  return b;
}
const row=(...nodes)=>{
  const group=el('div','','prayer-controls');
  group.append(...nodes);
  return group;
};
const demoNames=()=>[say('リン','Rin'),say('カイ','Kai'),say('スイ','Sui')];
// Private, synthetic example. Nothing is read from or written to the user's village.
function sampleVillage(wait=false){
  const chats=['神託を信じます。協力したい。','祈りが届いた。','自分で確かめます。一人で進めます。']
    .map((text,i)=>({id:String(i),messages:[1,2].flatMap(n=>[
      {id:'q'+n,role:'user',villageTurnId:String(n)},
      {id:'a'+n,role:'assistant',text,villageTurnId:String(n),createdAt:n}
    ])}));
  if(wait){
    for(let n=3;n<=6;n++)chats[2].messages.push(
      {id:'q'+n,role:'user',villageTurnId:String(n)},
      {id:'a'+n,role:'assistant',text:'自分で確かめたい。',villageTurnId:String(n),createdAt:n});
  }
  return observeVillage({chats});
}

export function createVillageCouncil(host,{api,demo,identity,redraw}){
  let visible=false,data=null,selected='',target='',busy=false,failed=false,dirty=false,timer,signature='';
  let sample=demo?newCouncil():null;
  let observations=demo?sampleVillage():null;
  const name=id=>demo?demoNames()[Number(id)]:(identity(id)?.name||say('住民','Resident'));
  const title=el('strong'),summary=el('span'),open=button('',()=>{
    if(busy)return;
    target='';selected='';
    prompt.showModal();
    return refresh();
  });
  open.className='prayer-summary';
  open.setAttribute('aria-haspopup','dialog');
  open.append(title,summary);
  const prompt=el('dialog'),heading=el('h2'),close=button('',()=>prompt.close());
  const header=el('div','','prayer-row'),result=el('p'),body=el('div');
  heading.id='prayer-title';
  prompt.setAttribute('aria-labelledby',heading.id);
  result.setAttribute('role','status');
  header.append(heading,close);
  prompt.append(header,result,body);
  prompt.onclose=()=>{if(dirty)schedule();redraw();};
  host.replaceChildren(open,prompt);
  function describe(){
    title.textContent=say('村の祈り','Village prayers');
    heading.textContent=title.textContent+(demo?say(' · 見本／保存なし',' · Sample / unsaved'):'');
    close.textContent=say('見守る','Watch');
    const guidance=data?.topics[0],faith=guidance?.positive||0;
    const notes=[];
    const requests=data?.topics.filter(t=>t.petition).length||0;
    host.dataset.waiting=String(requests>0);
    if(requests)notes.push(say('願い '+requests+'件',requests+' pending'));
    if(demo)notes.push(say('見本','Sample'));
    if(faith>=2)notes.push(say('信仰 '+faith+'人',faith+' believers'));
    const disputes=data?.topics.filter(t=>t.status==='conflict').length;
    host.dataset.conflict=String(Boolean(disputes));
    if(disputes)notes.push(say('対立 '+disputes+'件',disputes+' in dispute'));
    if(data?.topics.some(t=>t.status==='truce'))notes.push(say('休戦中','Truce'));
    if(data?.spring)notes.push(say('広場の泉','Spring'));
    if(!notes.length)notes.push(say('住民の声を聞く','Hear the residents'));
    summary.textContent=failed?say('再読する ↻','Retry ↻'):notes.join(' · ')+'  ›';
  }
  function resident(p,t){
    const detail=el('details'),label=el('summary');
    const stance=side(t.id,p.stance)+(p.convinced?say('（確信）',' (certain)'):'');
    label.append(characterPortrait(p.id),el('strong',name(p.id)),el('span',' · '+stance));
    if(p.doubt)label.append(el('span',say(' · 返事待ち',' · waiting')));
    const source={meeting:say('住民同士の会話','Encounter'),voice:say('本人の返事','Reply'),
      diary:say('子が選んだ経験','Diary choice'),job:say('仕事の完了','Completed task')};
    const list=el('ol');
    for(const e of p.evidence)list.append(el('li',source[e.source]+' · '+side(t.id,e.sign)));
    const delta=p.nudge?side(t.id,p.nudge)+' (1)':say('なし','None');
    const own=side(t.id,p.own)+' ('+Math.abs(p.own)+')';
    detail.append(label,el('p',say('本人は「'+own+'」　神の影響 '+delta+'（新しい順）',
      'Personal · '+own+' · Divine '+delta+' (newest first)')),list);
    return detail;
  }
  function wishes(t){
    const w=t.petition,answer=t.answer;
    if(!w&&!answer)return;
    const note=el('section','','resident-petition');
    if(w){
      const person=t.people.find(p=>p.id===w.actor);
      const intro=el('strong',name(w.actor)+say(' からの願い',' asks for help'));
      const wording=t.id==='guidance'?
        say('神さま、私はあなたを信じています。自分で確かめたい人たちと、どう話せばいいですか。',
          'I trust you. How can I talk with those who want to see for themselves?'):
        w.side>0?say('みんなで働きたいけれど、一人で進めたい人もいます。どう分け合えばいいですか。',
          'I want us to work together. How can we make room for those who prefer to work alone?'):
        say('一人で進めたい仕事もあります。仲間にどう伝えたらいいですか。',
          'There is work I want to do on my own. How can I tell my friends?');
      const delay=w.waited===4?say('4件以上','4+'):String(w.waited)+say('件','');
      const effect=person.doubt?(person.convinced?
        say('返事を待ち続けても、まだ確信は揺らいでいません。','Still certain despite the long wait.'):
        say('返事がなく、少し迷い始めました。','The silence has left me uncertain.')):
        say('同じ議題で4件待つと、確信が揺らぐことがあります。','After four events on this issue, confidence may waver.');
      const listen=button(say('願いを聞いたと伝える','Acknowledge the prayer'),
        ()=>act(t,'listen',{actor:w.actor,petitionId:w.id}));
      const controls=row(listen);
      if(demo&&t.id==='guidance'&&w.waited<4){
        controls.append(button(say('見本で4件進める','Simulate 4 more voices'),()=>{
          observations=sampleVillage(true);
          return refresh();
        }));
      }
      note.append(characterPortrait(w.actor),intro,el('p',wording),
        el('p',say('願いのあとに届いた声や経験　','Events since the prayer · ')+delay+'　'+effect),
        controls,el('small',say('聞くだけなら、立場も対立もそのままです。','Acknowledging leaves opinions and the dispute intact.')));
    }else{
      const how={listen:say('傾聴','acknowledgement'),mediate:say('仲裁','mediation'),miracle:say('奇跡','miracle'),
        oracle:say('神託','oracle'),reveal:say('啓示','revelation')}[answer.action];
      const delay=answer.waited===4?say('4件以上','4+'):String(answer.waited)+say('件','');
      note.append(el('strong',say('前の願いに応えました','Prayer answered')+' · '+name(answer.actor)),
        el('p',say('待った出来事は'+delay+'。届いた返事は「'+how+'」。',
          'Waited through '+delay+' events. Response · '+how+'.')));
    }
    body.append(note);
  }
  function panel(){
    body.replaceChildren();
    if(failed){
      body.append(button(say('村の様子を再読','Refresh village'),()=>refresh()));
      return;
    }
    if(!data)return;
    const t=data.topics.find(t=>t.id===selected)||data.topics.find(t=>t.petition)||data.topics.find(t=>t.status==='conflict')||
      data.topics.find(t=>t.people.length)||data.topics[0];
    selected=t.id;
    const tabs=row(...data.topics.map(topic=>{
      const b=button(issue(topic.id)+' · '+mood(topic),()=>{selected=topic.id;target='';result.textContent='';panel();});
      b.setAttribute('aria-pressed',String(topic===t));
      return b;
    }));
    body.append(tabs);
    wishes(t);
    const last=data.last;
    if(last?.topic===t.id&&last.action!=='listen'){
      const action={oracle:say('神託','Oracle'),reveal:say('啓示','Revelation'),
        miracle:say('泉の奇跡','Spring miracle'),mediate:say('仲裁','Mediation')}[last.action];
      const who=last.actor?' · '+name(last.actor):'';
      const effect=last.sign===undefined?'':' · '+(last.sign?side(t.id,last.sign):say('取り消し','Withdrawn'));
      body.append(el('p',say('前回の介入　','Last decision · ')+action+who+effect));
    }
    const guide=t.id==='guidance';
    if(!t.people.length){
      body.append(el('p',guide?
        say('住民と話してみましょう。「祈りが届いた」「自分で確かめたい」など、本人の返事や出会いから立場が育ちます。',
          'Talk with residents. Their replies and encounters count, for example “My prayer was answered” or “I will check for myself”.'):
        say('共同作業や一人での仕事を終えた経験と、本人の発言がここに残ります。',
          'Finishing a task together or alone and speaking about work shape opinions here.')));
      return;
    }
    const faith=guide&&t.positive>=2;
    body.append(el('p',(faith?say('神託を信じる輪ができました。','A circle of faith has formed. '):'')+
      say('確信を持つ人　','Certain residents · ')+side(t.id,1)+' '+t.positive+' / '+side(t.id,-1)+' '+t.negative));
    body.append(el('p',say('名前を開くと理由が読めます。本人の経験が同じ側に2件以上積み重なると確信が育ちます。',
      'Open a name to see why. Certainty needs at least two supporting observations of their own.')));
    for(const p of t.people)body.append(resident(p,t));
    const options=el('div','','prayer-choices');
    if(t.status==='conflict'){
      options.append(el('p',say('仲裁で次の変化まで休戦。奇跡なら広場に泉も残ります。村で一度だけです。',
        'Mediate until the next change. A miracle also leaves a permanent spring, once per village.')));
      const peace=row(button(say('仲裁する','Mediate'),()=>act(t,'mediate')));
      if(!data.spring)peace.append(button(say('奇跡で泉を湧かす','Create a spring'),()=>act(t,'miracle')));
      options.append(peace);
    }else if(t.status==='truce')options.append(el('p',say('考えは変わらず、今は休戦しています。','A truce. Both sides keep their views.')));
    const choose=el('select');
    choose.setAttribute('aria-label',say('誰に伝える？','Who will hear you?'));
    const option=(id,label)=>{const o=el('option',label);o.value=id;choose.append(o);};
    option('',say('神託 · この議題の全員','Oracle · all participants'));
    for(const p of t.people)option(p.id,say('啓示 · ','Revelation · ')+name(p.id));
    if(!t.people.some(p=>p.id===target))target='';
    choose.value=target;
    const choices=row();
    function buttons(){
      target=choose.value;
      choices.replaceChildren(...[1,-1,0].map(sign=>{
        const b=button(sign?side(t.id,sign):say('影響を消す','Withdraw'),()=>act(t,target?'reveal':'oracle',
          target?{actor:target,sign}:{sign}));
        b.disabled=t.people.filter(p=>!target||target===p.id).every(p=>p.nudge===sign);
        return b;
      }));
    }
    choose.onchange=buttons;
    buttons();
    options.append(choose,el('p',say('選んだ側へ一歩だけ促します。前の影響を置き換えます。',
      'Nudge one step. Replaces previous influence.')),choices);
    if(data.spring)options.append(el('p',say('広場に泉が湧いています。','The spring flows in the square.')));
    body.append(options);
    if(demo)body.append(button(say('見本を最初に戻す','Reset sample'),()=>{sample=newCouncil();observations=sampleVillage();selected=target='';return refresh();}));
  }
  function act(t,action,fields={}){
    return refresh({topic:t.id,action,stamp:t.stamp,revision:data.revision,...fields});
  }
  async function refresh(input={action:'view'}){
    if(!visible||busy)return;
    busy=true;dirty=false;clearTimeout(timer);
    open.disabled=true;body.inert=true;
    result.textContent=say('村の様子を確認中…','Checking the village…');
    try{
      if(demo){
        if(input.action!=='view')sample=intervene(sample,data,input);
        data=councilView(observations,sample,JSON.stringify);
      }else data=await api('village/council',input);
      failed=false;
      const t=data.topics.find(t=>t.id===input.topic);
      result.textContent=input.action==='listen'?say('願いを聞いたことが伝わりました。','Your acknowledgement reached the resident.'):
        t?issue(t.id)+' · '+mood(t)+(input.action==='miracle'?say(' · 泉が湧きました',' · A spring appeared'):''):'';
    }catch{
      failed=true;
      result.textContent=say('変更を確認できません。再読してから選び直してください。','Could not confirm. Refresh before choosing again.');
    }finally{
      busy=false;open.disabled=false;body.inert=false;
      if(visible){describe();if(prompt.open)panel();else if(dirty)schedule();redraw();}
    }
  }
  function schedule(){
    dirty=true;
    if(!visible||busy||prompt.open)return;
    clearTimeout(timer);
    timer=setTimeout(()=>refresh(),200);
  }
  describe();
  return {
    view:()=>data,
    setVisible(value){
      if(visible===value)return;
      visible=value;host.hidden=!visible;
      if(!visible){clearTimeout(timer);if(prompt.open)prompt.close();}
      else schedule();
    },
    sync(state,changed){
      if(!visible||demo)return;
      const e=state.encounters?.encounters?.[0];
      const key=[state.councilRevision,state.todos?.revision,e?.id,e?.updatedAt,e?.status].join('/');
      if(changed||key!==signature){signature=key;schedule();}
    },
    localize(){describe();if(prompt.open&&!busy)panel();}
  };
}
