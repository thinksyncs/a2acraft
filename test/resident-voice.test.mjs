import test from 'node:test';
import assert from 'node:assert/strict';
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
