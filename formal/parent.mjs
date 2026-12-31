import assert from 'node:assert/strict';
import {compare} from './check.mjs';
import {transitionFamily, familyView} from '../resident-family.mjs';

const cases = {
  local:['offer','chooseA','draft','restart'],
  success:['chooseA','draft','replyA','unrelated','restart'],
  rejected:['chooseB','replyA','orphan','chooseA','otherModel','failed','stale','restart'],
  retained:['chooseB','replyB','failed','restart'],
  reuse:['chooseA','close','chooseB','replyA','replyB'],
  closeAgain:['chooseB','replyB','close','restart'],
  replay:['chooseA','replyA','close','chooseA','stale'],
};

function observe(name,trace) {
  let chats=['A','B','C'].map(id=>({id,status:'completed',messages:[]}));
  chats[0].family={id:'F',revision:5,stage:'infant',childId:'C',entries:[],parentIds:['A','B']};
  chats[2].familyOriginId='F';
  let old, serial=0;
  for (const e of trace) {
    const book=chats[0].family, q=book.consultation;
    if (e==='restart') {chats=structuredClone(chats); continue;}
    if (e==='offer'||e==='draft') continue;
    if (e.startsWith('choose')||e==='close') {
      const input={id:'F',revision:book.revision,actorId:'C',prompt:'そらはなぜあおい？',
        action:e==='close'?'closeParent':'askParent',parentId:e.at(-1)};
      const apply=()=>transitionFamily(chats,input,{now:10});
      if (q && e!=='close') {assert.throws(apply,Error);continue;}
      if(e==='close')old=q;
      chats[0].family=apply().family;
      continue;
    }
    const id=e.startsWith('reply')?e.at(-1):q.parentId;
    const parent=chats.find(c=>c.id===id), turn=String(++serial);
    if(e==='failed' && name==='retained'){
      parent.status='failed';
      parent.error='unrelated later failure';
      continue;
    }
    parent.messages.push(
      {role:'user',id:'u'+turn,text:e==='unrelated'?'Another question':q.text,
        parentConsultId:e==='stale'?(old?.id??'old'):q.id,parentConsultModel:'gpt-test',replyTurnId:turn},
      {role:'assistant',id:'a'+turn,text:id+' answers.',unconfirmedTurn:e==='failed',
        replyTurnId:e==='orphan'?'different':turn,origin:e==='otherModel'?'gemini':'responses',
        provider:'openai',model:'gpt-test'});
  }
  const [book]=familyView(chats).families;
  const index=id=>book.parentIds.indexOf(id)+1;
  return [index(book.consultation?.parentId),index(book.parentAdvice?.excerpt[0])];
}
await compare('parent',['target','answer'],cases,observe);
