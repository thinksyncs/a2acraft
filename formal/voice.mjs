import assert from 'node:assert/strict';
import {compare} from './check.mjs';
import {transitionFamily} from '../resident-family.mjs';
import {restore} from '../resident-himepiyo.mjs';

const cases={
  separate:['teachA','teachB','leave','restart','stale','resetB'],
  overwrite:['teachA','replaceA','teachB','invalid','ask'],
  rollback:['teachB','failure','restart','leave','teachA','resetA'],
  independent:['leave','teachA','ask','restart','teachB','stale'],
};
function observe(name,trace) {
  let chats=['A','B'].flatMap(id=>[
    {id:id+'1',family:{id,stage:'adult',childId:id,parentIds:[id+'1',id+'2'],revision:7,entries:[]}},
    {id:id+'2'}, {id,familyOriginId:id,status:'completed',messages:[]},
  ]);
  const book=id=>chats.find(c=>c.id===id+'1').family;
  const value=id=>{
    const pairs=book(id).voiceLessons??[];
    assert.ok(pairs.length<=1);
    const reply=restore(pairs).reply('合言葉');
    if(!pairs.length){assert.equal(reply,restore([]).reply('合言葉'));return 0;}
    return ['','つき','ほし'].indexOf(reply);
  };
  for(const e of trace){
    if(e==='restart'){chats=JSON.parse(JSON.stringify(chats));continue;}
    if(e==='ask'){value('A');continue;}
    const id=e.endsWith('B')?'B':'A';
    const input={id,revision:book(id).revision-(e==='stale'?1:0),
      action:e==='leave'?'leave':e.startsWith('reset')?'resetVoice':'teachVoice',
      prompt:'合言葉',answer:e==='invalid'?'X':e==='teachA'?'つき':'ほし'};
    const apply=()=>transitionFamily(chats,input,{now:10});
    if(['stale','invalid'].includes(e)){assert.throws(apply,Error);continue;}
    const {family}=apply();
    if(e!=='failure')chats.find(c=>c.id===id+'1').family=family;
  }
  return [value('A'),value('B'),book('A').stage==='independent'];
}
await compare('voice',['a','b','home'],cases,observe);
