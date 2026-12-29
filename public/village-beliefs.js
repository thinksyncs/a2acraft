// A local game projection. Only bounded, attributed evidence goes to the rules.
// No prose, user instructions or inferred traits enter a resident's prompt.
export const issues = ['guidance', 'work'];
export function newCouncil() {
  return {version:1,revision:0,spring:false,last:null,
    topics:issues.map(id=>({id,influence:[],truce:null}))};
}

const speech = {
  guidance:[
    /^(?:(?:神託|神の言葉|神様の教え|神様|神)を(?:信じ(?:る|ます|たい)|(?:頼りに|信頼)(?:する|します|したい))|しんたくをしんじ(?:る|ます|たい)|神託に従(?:う|います|いたい)|祈りが届(?:いた|きました)|祈ってよかった|i (?:believe in|trust|follow) (?:god|the oracle)|my prayer was answered)$/u,
    /^(?:自分で(?:確かめ|決め)(?:る|ます|たい)|自分で(?:試す|判断する|(?:試し|判断し)(?:ます|たい))|神託(?:は|を)信じ(?:ない|ません)|じぶんでたしかめ(?:る|ます|たい)|自分の目で確かめ(?:る|ます|たい)|i (?:will |want to |prefer to )?(?:check for myself|decide for myself|trust my own judgment|test it myself))$/u
  ],
  work:[
    /^(?:(?:みんな|皆|仲間)と(?:協力し(?:ます|たい)|働き(?:ます|たい)|働く)|(?:みんなで|一緒に)(?:やり(?:たい|ます)|働く|働き(?:たい|ます)|進め(?:たい|ます|る))|協力(?:する|します|したい)|力を合わせ(?:たい|ます|る)|i (?:will |want to |prefer to )?(?:work together|work with others|cooperate))$/u,
    /^(?:(?:一人|ひとり|自分)で(?:進め(?:る|たい|ます)|働く|働き(?:たい|ます)|や(?:る|りたい|ります))|単独で進め(?:る|ます|たい)|i (?:will |want to |prefer to )?work (?:alone|on my own|solo))$/u
  ]
};
const focus = {
  guidance:[/^(神託|祈り|神への信頼|oracle|prayer)$/u,/^(自分で確かめる|自分で試す|自分の判断|self-reliance)$/u],
  work:[/^(協力|共同作業|teamwork|cooperation)$/u,/^(単独作業|一人で働く|solo work)$/u]
};

function readPosition(topic,text,diary=false) {
  if(typeof text!=='string'||text.length>2400)return 0;
  const clean=text.normalize('NFKC').trim().toLowerCase();
  if(/["「」『』“”‘’<>｀\x60]|~~~|^\s*>/mu.test(clean))return 0;
  const signs=new Set();
  const patterns=(diary?focus:speech)[topic];
  for(const line of (diary?[clean]:clean.split(/[。！!.]+/u))){
    const part=line.trim().replace(/^(?:私|僕|ぼく|わたし|俺)(?:は|も)[、, ]*/u,'')
      .replace(/^(?:やっぱり|これからも|今回は|今度は|次も|まずは)[、, ]*/u,'')
      .replace(/たいです$/u,'たい');
    if(patterns[0].test(part))signs.add(1);
    if(patterns[1].test(part))signs.add(-1);
  }
  return signs.size===1?[...signs][0]:0;
}

function spokenPairs(chat) {
  const pairs=[];
  let question;
  for(const row of chat.messages||[]){
    if(row.role==='user'){question=row;continue;}
    const turn=row.replyTurnId??row.villageTurnId;
    if(row.role!=='assistant'||!question||!question.id||!row.id||
       typeof turn!=='string'||!turn||turn!==(question.replyTurnId??question.villageTurnId)||
       row.unconfirmedTurn||row.localRecord||row.residentQuestion||row.origin==='resident-twin'||
       (row.channel&&row.channel!=='final')||(row.recipient&&!['all','user'].includes(row.recipient)))continue;
    const ask=question;
    question=null;
    if(ask.localRecord||ask.sentAs||ask.parentConsultId||ask.scheduleId||ask.teamsDraftId||
       ask.partyQuestId||ask.steer||ask.attachments?.length||ask.contextIds?.length)continue;
    pairs.push({key:turn,userId:ask.id,answerId:row.id,at:row.createdAt,text:row.text});
  }
  return pairs;
}

// Keys include source kind. An experience selected in the diary replaces
// (rather than seconding) that turn's vote on the same question.
export function observeVillage({chats=[],encounters=[],items=[]}={}) {
  const people=new Map(),books=new Map();
  for(const c of chats){
    // A diary child carries a migration marker for its *initial question*.
    // Its later confirmed turns belong to the child, not the parents.
    const child=c.familyOriginId&&c.residentTwin?.method==='family-diary'&&c.migration?.source==='resident-twin';
    if(!c.id||(c.migration&&!child)||c.project)continue;
    if(c.family?.childId)books.set(c.family.childId,c.family);
    people.set(c.id,{chat:c,guidance:new Map(),work:new Map()});
  }
  function add(id,topic,key,source,sign,at) {
    const rows=people.get(id)?.[topic];
    if(!rows||!sign||rows.has(key))return;
    rows.set(key,{key,source,sign,at:Number.isFinite(at)?at:0});
  }
  for(const [id,{chat}] of people){
    const book=books.get(id);
    const diary=book&&book.id===chat.familyOriginId&&Array.isArray(book.experiences)?book.experiences:[];
    for(const pair of spokenPairs(chat)){
      const choice=diary.find(x=>x.choice==='more'&&x.userId===pair.userId&&x.messageId===pair.answerId);
      for(const topic of issues){
        const voice=readPosition(topic,pair.text);
        const experience=choice&&readPosition(topic,choice.focus,true);
        // Interest in a topic does not cancel an explicit rejection.
        const personal=experience&&(!voice||voice===experience);
        add(id,topic,'turn:'+pair.key,personal?'diary':'voice',personal?experience:voice,pair.at);
      }
    }
  }
  for(const meeting of encounters){
    if(meeting.status!=='completed'||!meeting.id||meeting.participants?.length!==2)continue;
    for(const id of meeting.participants){
      const words=meeting.turns.filter(turn=>turn.conversationId===id).map(turn=>turn.text).join('。');
      for(const topic of issues)add(id,topic,'meeting:'+meeting.id,'meeting',readPosition(topic,words),meeting.updatedAt);
    }
  }
  for(const item of items)for(const run of item.runs||[]){
    const steps=run.steps||run.stepReceipts;
    if(run.status!=='completed'||!run.id||!Number.isFinite(run.completedAt)||!steps?.length||
       steps.some(step=>step.status!=='completed'||!step.conversationId))continue;
    const workers=new Set(steps.map(s=>s.conversationId));
    for(const id of workers)add(id,'work','job:'+run.id,'job',workers.size>1?1:-1,run.completedAt);
  }
  return issues.map(id=>{
    const members=[];
    for(const [actor,row] of people){
      if(!row[id].size)continue;
      const evidence=[...row[id].values()].sort((a,b)=>b.at-a.at||(a.key<b.key?1:-1)).slice(0,6);
      const own=Math.max(-3,Math.min(3,evidence.reduce((v,e)=>v+e.sign,0)));
      members.push({id:actor,own,evidence});
    }
    members.sort((a,b)=>a.id<b.id?-1:1);
    return {id,members};
  });
}

export function councilView(observations,state,fingerprint) {
  const topics=observations.map(({id,members})=>{
    const record=state.topics.find(x=>x.id===id);
    const influence=new Map(record.influence);
    const stamp=fingerprint([members,record.influence]);
    const people=members.map(m=>{
      const nudge=influence.get(m.id)||0;
      const stance=Math.sign(m.own+nudge);
      const convinced=Math.abs(m.own)>=2&&Math.abs(m.own+nudge)>=2;
      return {id:m.id,own:m.own,nudge,stance,convinced,
        evidence:m.evidence.map(({source,sign,at})=>({source,sign,at}))};
    });
    const circle=sign=>people.filter(p=>p.stance===sign&&p.convinced).length;
    const split=people.some(p=>p.stance===1)&&people.some(p=>p.stance===-1);
    const status=split?(record.truce===stamp?'truce':'conflict'):'calm';
    return {id,stamp,people,status,positive:circle(1),negative:circle(-1)};
  });
  return {revision:state.revision,spring:state.spring,last:state.last,topics};
}

const invalid=()=>{throw Error('村の様子を確認し直してください。 / Refresh the village.');};
export function intervene(state,view,input) {
  const topic=view.topics.find(t=>t.id===input.topic);
  if(!topic||!topic.people.length||state.revision!==input.revision||input.stamp!==topic.stamp||
     !Number.isSafeInteger(state.revision+1))invalid();
  const {action,actor,sign}=input;
  const next=structuredClone(state),record=next.topics.find(t=>t.id===topic.id);
  const last={topic:topic.id,action};
  if(action==='oracle'||action==='reveal'){
    if(![-1,0,1].includes(sign)||(action==='oracle'&&actor!==undefined))invalid();
    const targets=topic.people.filter(p=>action==='oracle'||p.id===actor);
    if(!targets.some(p=>p.nudge!==sign))invalid();
    const influence=new Map(record.influence);
    for(const p of targets){
      if(sign)influence.set(p.id,sign);
      else influence.delete(p.id);
    }
    const current=new Set(topic.people.map(p=>p.id));
    record.influence=[...influence].filter(([id])=>current.has(id));
    record.truce=null;
    last.sign=sign;
    if(action==='reveal')last.actor=actor;
  }else if(action==='mediate'||action==='miracle'){
    if(topic.status!=='conflict'||actor!==undefined||sign!==undefined)invalid();
    if(action==='miracle'){
      if(state.spring)invalid();
      next.spring=true;
    }
    record.truce=topic.stamp;
  }else invalid();
  next.revision++;
  next.last=last;
  return next;
}
