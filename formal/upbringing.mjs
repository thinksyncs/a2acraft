import assert from 'node:assert/strict';
import {compare} from './check.mjs';
import {familyView,transitionFamily,voicePlan} from '../resident-family.mjs';

const learned=['ask','reply','accept'];
const linked=[...learned,'compare','same','approve'];
const cases={
  waiting:['ask','unrelated','restart'],
  dismissed:['ask','reply','close'],
  consent:[...learned,'compare','same','restart'],
  approved:[...linked,'more','restart'],
  separate:['ask','more','reply','accept','compare','different','approve','stale'],
  reset:[...linked,'rest','resetVoice','restart'],
  restore:[...linked,'more','resetExperience'],
  overwrite:[...linked,'manual','restart'],
  failure:['ask','reply','failure','restart'],
  repeat:['more','rest','restart']
};
const prompt='ふねのなまえは？', alias='ふねのなをおしえて。';

function observe(name,trace){
  let chats=['A','B','C'].map(id=>({id,status:'completed',messages:[]}));
  chats[0].family={id:'F',revision:1,childId:'C',parentIds:['A','B'],entries:[],
    stage:'child',firstTurn:{userId:'u',answerId:'r'},traits:{interests:['森','海']}};
  chats[2].familyOriginId='F';
  chats[2].messages=[{id:'start',role:'assistant',residentQuestion:true},
    {id:'u',role:'user',text:'Where?',replyTurnId:'x'},
    {id:'r',role:'assistant',text:'森で星を見た。',replyTurnId:'x'}];
  const view=()=>familyView(chats).families[0];
  let serial=0;
  for(const event of trace){
    const book=view(), q=book.consultation;
    const apply=(action,extra={})=>transitionFamily(chats,
      {id:'F',revision:book.revision,actorId:'C',action,...extra},{now:10}).family;
    const save=(action,extra)=>{chats[0].family=apply(action,extra);};
    if(event==='restart'){chats=structuredClone(chats);continue;}
    if(event==='ask')save('askParent',{parentId:'A',prompt});
    if(event==='compare')save('askParent',{parentId:'A',prompt:alias,compareDigest:book.voiceSources[0].digest});
    if(['reply','same','different','unrelated'].includes(event)){
      const id=String(++serial);
      chats[0].messages.push(
        {id:'q'+id,role:'user',text:q.text,replyTurnId:id,parentConsultId:event==='unrelated'?'old':q.id,parentConsultModel:'gpt-fixture'},
        {id:'a'+id,role:'assistant',text:event==='reply'?'すずのうた。':event.toUpperCase(),
          replyTurnId:id,origin:'responses',provider:'openai',model:'gpt-fixture'});
    }
    if(event==='accept')save('learnParent',book.parentAdvice);
    if(event==='close')save('closeParent');
    if(event==='approve'){
      if(book.parentLessonStatus==='alias')save('approveAlias',book.parentAdvice);
      else assert.throws(()=>apply('approveAlias',book.parentAdvice));
    }
    if(event==='manual')save('teachVoice',{prompt,answer:'かわのうた。'});
    if(event==='resetVoice'||event==='resetExperience')save(event);
    if(event==='failure')apply('learnParent',book.parentAdvice); // No commit.
    if(event==='stale')assert.throws(()=>apply('closeParent',{revision:0}));
    if(event==='more'||event==='rest'){
      const entry={...book.experienceOptions[0],focus:event==='more'?'星':'森',choice:event};
      if(book.experiences?.length)assert.throws(()=>apply('rememberExperience',entry));
      else save('rememberExperience',entry);
    }
  }
  const b=view();
  assert.deepEqual(b.traits.interests,['森','海']);
  const talk=!b.consultation?0:b.consultation.compare?
    (!b.parentAdvice?3:b.parentLessonStatus==='alias'?4:5):b.parentAdvice?2:1;
  const source=voicePlan(b,prompt).source;
  const knowledge=voicePlan(b,alias).source==='alias'?2:{unknown:0,parent:1,manual:3}[source];
  return [talk,knowledge,['森','星','海'].indexOf(b.currentTopics[0]?.topic)];
}
await compare('upbringing',['talk','learned','interest'],cases,observe);
