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
const independent = [...adult, 'leave'];
const sealed = [...independent, 'letterA'];
const cases = {
  rejected:['propose','acceptA','decline'],
  singleVoice:['propose','acceptB','writeB','writeA','birth'],
  changed:[...pages,'edit','birth'],
  reset:[...pages,'reset','writeA','writeB','birth'],
  conflict:[...pages,'stale','birth','birth','restart'],
  tooEarly:[...born,'grow','learn','leave'],
  freshTurn:[...born,'reply','grow','reply','learn','complete'],
  adult, home:[...adult,'leave','restart','leave'],
  earlyLetter:[...adult,'letterA'],
  refusedLetter:[...independent,'badAuthor','badExcerpt'],
  sealedOnce:[...sealed,'restart','letterB','stale'],
  notSent:[...sealed,'answerA'],
  wrongExchange:[...sealed,'matchB','editedLetter','answerA'],
  orphan:[...sealed,'orphanAnswer','restart','answerA'],
  recovered:[...sealed,'orphanAnswer','restart','matchA','answerA'],
  wrongReply:[...sealed,'matchA','answerB','badReply'],
  fromA:[...sealed,'matchA','restart','answerA','restart','answerA'],
  fromB:[...independent,'letterB','restart','matchB','editedLetter','answerB'],
};

async function observe(name, trace) {
  // Keep valid selections for retry attempts after the UI stops offering them.
  let selectedPassage, selectedReply;
  let chats = ['library','lockers'].map((text,i)=>({
    id:i?'B':'A', status:'completed', messages:[{id:'m'+i,role:'user',text}],
  }));
  for (const [step,event] of trace.entries()) {
    if (event === 'restart') { chats = JSON.parse(JSON.stringify(chats)); continue; }
    if (event === 'edit') { chats[0].messages[0].text = 'trains'; continue; }
    if (event === 'reply') {
      chats[2].messages.push({id:'u'+step,role:'user',text:'hello',replyTurnId:'t'+step},
        {id:'a'+step,role:'assistant',text:'Hi!',replyTurnId:'t'+step});
      continue;
    }
    const book = familyView(chats).families[0];
    if (event === 'orphanAnswer') {
      const parent = chats.find(c => c.id === book.letter.parentId);
      parent.messages.push({id:'failed'+step,role:'user',text:book.letter.text,replyTurnId:'failed'+step},
        {id:'orphan'+step,role:'assistant',text:'Different request.',replyTurnId:'other'+step});
      continue;
    }
    if (['matchA','matchB','editedLetter'].includes(event)) {
      const recipient = event === 'editedLetter' ? book.letter.parentId : event.at(-1);
      const parent = chats.find(c => c.id === recipient);
      const text = book.letter.text + (event === 'editedLetter' ? ' edited' : '');
      parent.messages.push({id:'prompt'+step,role:'user',text,replyTurnId:'t'+step},
        {id:'reply'+step,role:'assistant',replyTurnId:'t'+step,text:'I remember our first library.'});
      continue;
    }
    const input = {id:book?.id, revision:book?.revision, action:event};
    if (event === 'propose') Object.assign(input,{parentIds:['A','B'],promise:'Read together'});
    if (event === 'decline') input.actorId='B';
    if (event.startsWith('accept')) Object.assign(input,{action:'accept',actorId:event.at(-1)});
    if (event.startsWith('write')) Object.assign(input,book.options[0],{action:'write',actorId:event.at(-1),
      focus:book.options[0].excerpt,skill:'design'});
    if (event === 'stale') Object.assign(input,{action:'birth',revision:book.revision-1});
    if (event === 'learn') Object.assign(input,{mentorId:'A',lesson:'Draw a shelf'});
    if (event === 'complete') input.result='My shelf';
    if (['letterA','letterB','badAuthor','badExcerpt'].includes(event) || (event === 'stale' && book.letter)) {
      const option = selectedPassage ??= book.letterOptions?.[0];
      Object.assign(input, {action:'letter', actorId:event === 'badAuthor' ? 'A' : book.childId,
        parentId:event === 'letterB' ? 'B' : 'A', stance:'question', note:'Which shelf would you choose?',
        messageId:option?.messageId, digest:event === 'badExcerpt' ? 'wrong' : option?.digest});
    }
    if (['answerA','answerB','badReply'].includes(event)) {
      const option = selectedReply ??= book.replyOptions?.[0];
      Object.assign(input, {action:'answerLetter', actorId:event === 'answerB' ? 'B' : 'A',
        messageId:option?.messageId, digest:event === 'badReply' ? 'wrong' : option?.digest});
    }
    let change;
    try {
      change=transitionFamily(chats,input,{familyId:'F', childId:'C'+step, now:step+1});
    } catch (err) {
      assert.equal(err.constructor,Error,name);
      continue;
    }
    // A state-only comparison cannot detect an illicit second write with
    // identical contents. Once sealed, neither page may be overwritten.
    if (input.action === 'letter') assert.ok(!book.letter, name);
    if (input.action === 'answerLetter') assert.ok(!book.letter.reply, name);
    chats[0].family=change.family;
    if (change.child) chats.push({id:change.family.childId, familyOriginId:change.family.id,
      status:'completed', messages:[{id:'q',role:'assistant',text:change.child.question,residentQuestion:true}]});
  }
  const family=familyView(chats).families[0];
  const letter=family?.letter;
  return [stages.indexOf(family?.stage ?? 'single'), family?.entries.length ?? 0,
    chats.length-2, family?.traits?.interests.length ?? 0, Boolean(family?.lesson), Boolean(family?.result),
    letter ? family.parentIds.indexOf(letter.parentId)+1 : 0,
    Boolean(letter?.reply || family?.replyOptions?.length), Boolean(letter?.reply)];
}

await compare('family', ['stage','pages','children','inherited','mentored','solo',
  'recipient','matched','answered'], cases, observe);
