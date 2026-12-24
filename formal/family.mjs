// Compare actual accepted and rejected commands to the abstract diary stages.
// Durable I/O, restart and independent side effects have their own API tests.
import assert from 'node:assert/strict';
import {compare} from './check.mjs';
import {familyView, transitionFamily} from '../resident-family.mjs';

const stages = ['single', 'proposed', 'married', 'infant', 'child', 'youth', 'adult', 'independent'];
const pages = ['propose', 'acceptB', 'writeA', 'writeB'];
const born = [...pages, 'birth'];
const youth = [...born, 'reply', 'grow', 'learn'];
const adult = [...youth, 'reply', 'complete'];
const cases = {
  rejected:['propose','acceptA','decline'],
  singleVoice:['propose','acceptB','writeB','writeA','birth'],
  changed:[...pages,'edit','birth'],
  reset:[...pages,'reset','writeA','writeB','birth'],
  conflict:[...pages,'stale','birth','birth','restart'],
  tooEarly:[...born,'grow','learn','leave'],
  freshTurn:[...born,'reply','grow','reply','learn','complete'],
  adult, home:[...adult,'leave','restart','leave'],
};

async function observe(name, trace) {
  let chats = ['library','lockers'].map((text,i)=>({
    id:i?'B':'A', status:'completed', messages:[{id:'m'+i,role:'user',text}],
  }));
  for (const [step,event] of trace.entries()) {
    if (event === 'restart') { chats = JSON.parse(JSON.stringify(chats)); continue; }
    if (event === 'edit') { chats[0].messages[0].text = 'trains'; continue; }
    if (event === 'reply') {
      chats[2].messages.push({id:'u'+step,role:'user',text:'hello'}, {id:'a'+step,role:'assistant',text:'Hi!'});
      continue;
    }
    const book = familyView(chats).families[0];
    const input = {id:book?.id, revision:book?.revision, action:event};
    if (event === 'propose') Object.assign(input,{parentIds:['A','B'],promise:'Read together'});
    if (event === 'decline') input.actorId='B';
    if (event.startsWith('accept')) Object.assign(input,{action:'accept',actorId:event.at(-1)});
    if (event.startsWith('write')) Object.assign(input,book.options[0],{action:'write',actorId:event.at(-1),
      focus:book.options[0].excerpt,skill:'design'});
    if (event === 'stale') Object.assign(input,{action:'birth',revision:book.revision-1});
    if (event === 'learn') Object.assign(input,{mentorId:'A',lesson:'Draw a shelf'});
    if (event === 'complete') input.result='My shelf';
    let change;
    try {
      change=transitionFamily(chats,input,{familyId:'F', childId:'C'+step, now:step+1});
    } catch (err) {
      assert.equal(err.constructor,Error,name);
      continue;
    }
    chats[0].family=change.family;
    if (change.child) chats.push({id:change.family.childId, familyOriginId:change.family.id,
      status:'completed', messages:[{id:'q',role:'assistant',text:change.child.question,residentQuestion:true}]});
  }
  const family=chats[0].family;
  return [stages.indexOf(family?.stage ?? 'single'), family?.entries.length ?? 0,
    chats.length-2, family?.traits?.interests.length ?? 0, Boolean(family?.lesson), Boolean(family?.result)];
}

await compare('family', ['stage','pages','children','inherited','mentored','solo'], cases, observe);
