import test from 'node:test';
import assert from 'node:assert/strict';
import {currentTopics,familyView,transitionFamily,voicePlan} from '../resident-family.mjs';
import {restore} from '../resident-himepiyo.mjs';
import {lessons,voice,question} from '../resident-voice.mjs';

test('HP-04 two independent heads, no mutation of initial weights',()=>{
  const a=restore([['合言葉','つき']]),b=restore([['合言葉','ほし']]);
  assert.equal(a.reply('合言葉'),'つき');
  assert.equal(b.reply('合言葉'),'ほし');
  assert.equal(restore([]).reply('名前は？'),'姫ピヨだよ。ぴよっ！');
  assert.notDeepEqual(a.A,b.A);
});
test('HP-05 limits and normalized replacement',async()=>{
  const full=Array.from({length:12},(_,i)=>['問い'+i,'はい']);
  assert.throws(()=>lessons(full,'新規','はい'));
  assert.deepEqual(lessons(full,'問い０？','いいえ').at(-1),['問い０？','いいえ']);
  assert.equal(full[0][1],'はい');
  for(const text of ['','？？','a'.repeat(49)]) assert.throws(()=>question(text));
  for(const text of ['','¤','猫','あ'.repeat(25)]) assert.throws(()=>lessons([],'猫',text));
  await assert.rejects(voice([['同じ','はい'],['同じ','いいえ']]),/Conflicting/);
});

test('HP-12 advice is readable even if the excerpt or lesson count prevents teaching',()=>{
  const chats=['A','B','C'].map(id=>({id,status:'completed',messages:[]}));
  const book={id:'F',revision:1,stage:'infant',childId:'C',entries:[],parentIds:['A','B'],
    consultation:{id:'F/1',parentId:'A',prompt:'そら？',text:'question',checkpoint:0}};
  chats[0].family=book;
  chats[2].familyOriginId='F';
  const answer={role:'assistant',id:'a',replyTurnId:'turn',origin:'responses',provider:'openai',model:'gpt-test'};
  chats[0].messages=[{role:'user',id:'u',text:'question',parentConsultId:'F/1',
    parentConsultModel:'gpt-test',replyTurnId:'turn'},answer];
  for(const [text,count,status] of [['あ'.repeat(25),0,'unsupported'],['空。',0,'unsupported'],
    ['あお。',12,'full'],['あ'.repeat(24),11,'ready']]){
    answer.text=text;
    book.voiceLessons=Array.from({length:count},(_,i)=>['問い'+i,'はい']);
    const [{parentAdvice,parentLessonStatus}]=familyView(chats).families;
    assert.equal(parentAdvice.excerpt,text);
    assert.equal(parentLessonStatus,status);
    const learn=()=>transitionFamily(chats,{id:'F',revision:1,action:'learnParent',actorId:'C',...parentAdvice},{now:1});
    if(status==='ready'){
      assert.equal(learn().family.voiceLessons.length,12);
      answer.text='ちがう。';
    }
    assert.throws(learn);
    assert.equal(book.voiceLessons.length,count);
    assert.ok(book.consultation);
  }
});

test('HP-15 old lessons have no inferred parent, even after edits',()=>{
  const book={voiceLessons:[['呼び名？','ぴよ']]};
  assert.deepEqual(voicePlan(book,'呼び名'),{source:'legacy',prompt:'呼び名？'});
  assert.equal(voicePlan(book,'呼び方').source,'unknown');
  book.voiceSources=[{kind:'manual',prompt:'呼び名？'}];
  assert.equal(voicePlan(book,'呼び名').source,'manual');
});
test('HP-20 recent ties, negative scores and return to inherited priorities',()=>{
  const traits={interests:['海','山']}, experiences=[];
  const topics=()=>currentTopics({traits,experiences}).map(x=>x.topic);
  experiences.push({focus:'星',choice:'more'},{focus:'川',choice:'more'});
  assert.deepEqual(topics(),['川','星','海','山']);
  experiences.push({focus:'海',choice:'rest'},{focus:'星',choice:'more'});
  assert.deepEqual(topics(),['星','川','山']);
  experiences.push({focus:'海',choice:'more'},{focus:'川',choice:'rest'});
  assert.deepEqual(topics(),['星','海','山']);
  assert.deepEqual(traits.interests,['海','山']);
});

test('HP-18 cap links per lesson and invalidate pending checks on replacement or reset',()=>{
  const chats=['A','B','C'].map(id=>({id,status:'completed',messages:[]}));
  chats[2].familyOriginId='F';
  const parent=chats[0];
  parent.family={id:'F',revision:1,stage:'infant',childId:'C',entries:[],parentIds:['A','B'],
    voiceLessons:[['合言葉','つき']],
    voiceSources:[{kind:'parent',parentId:'A',prompt:'合言葉',digest:'d',aliases:[]}]};
  const apply=(action,extra)=>transitionFamily(chats,
    {id:'F',actorId:'C',revision:parent.family.revision,action,...extra},{now:10}).family;
  const check=prompt=>apply('askParent',{prompt,parentId:'A',compareDigest:'d'});
  for(const [i,alias] of ['あいことば','ひみつのことば','秘密の合言葉'].entries()){
    parent.family=check(alias);
    const q=parent.family.consultation, turn=String(i);
    parent.messages.push({id:'u'+i,role:'user',text:q.text,replyTurnId:turn,
      parentConsultId:q.id,parentConsultModel:'gpt-test'},
    {id:'a'+i,role:'assistant',replyTurnId:turn,text:'SAME',origin:'responses',model:'gpt-test',provider:'openai'});
    const advice=familyView(chats).families[0].parentAdvice;
    const waiting=parent.family;
    for(const action of ['resetVoice','teachVoice']){
      parent.family=apply(action,{prompt:'合言葉',answer:'ほし'});
      assert.throws(()=>apply('approveAlias',advice));
      assert.equal(voicePlan(parent.family,alias).source,'unknown');
      parent.family=waiting;
    }
    parent.family=apply('approveAlias',advice);
    assert.equal(voicePlan(parent.family,alias).source,'alias');
    assert.equal(parent.family.voiceLessons.length,1);
  }
  assert.throws(()=>check('もうひとつの聞き方'));
});

test('HP-19 only verified personal turns may fill the twelve experience slots',()=>{
  const chats=['A','B','C'].map(id=>({id,status:'completed',messages:[]}));
  const child=chats[2], parent=chats[0];
  child.familyOriginId='F';
  parent.family={id:'F',revision:1,stage:'independent',childId:'C',entries:[],parentIds:['A','B'],
    independentCheckpoint:1};
  child.messages=[{id:'start',role:'assistant',residentQuestion:true}];
  const view=()=>familyView(chats).families[0];
  function append(id,user={},answer={}){
    child.messages.push({id:'u'+id,role:'user',text:'何を見た？',replyTurnId:id,...user},
      {id:'a'+id,role:'assistant',text:'星を見た。',replyTurnId:id,...answer});
  }
  for(const key of ['parentConsultId','scheduleId','partyQuestId','sentAs','steer','teamsDraftId'])
    append(key,{[key]:'other'});
  append('failed',{}, {unconfirmedTurn:true});
  append('mismatched',{}, {replyTurnId:'foreign'});
  assert.deepEqual(view().experienceOptions,[]);
  for(let i=0;i<13;i++)append(String(i));
  const remember=option=>transitionFamily(chats,{action:'rememberExperience',id:'F',actorId:'C',
    revision:parent.family.revision,...option,focus:'星',choice:'more'},{now:10}).family;
  const stale=view().experienceOptions[0];
  child.messages.at(-1).text='星と月を見た。';
  assert.throws(()=>remember(stale));
  const choices=view().experienceOptions;
  for(const option of choices.slice(0,12))parent.family=remember(option);
  assert.equal(view().currentTopics[0].score,12);
  assert.deepEqual(view().experienceOptions,[]);
  assert.throws(()=>remember(choices[12]));
  assert.equal(view().voiceLessons,undefined);
});
