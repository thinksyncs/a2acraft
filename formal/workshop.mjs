import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {isolated} from './check.mjs';
import {ConversationWorkspaces} from '../conversation-workspace.mjs';
import {delivery,workshopView,organizeNote,proposals,readingChoice} from '../public/village-workshop.js';

function sample(query) {
  return JSON.parse(execFileSync('quint',['repl','-q','--backend=typescript',
    '-r','workshop.qnt::workshop',query.replace(/\s+/g,' ')],{encoding:'utf8',timeout:30000}));
}
const inputs=['allow','opt','revoke','text','other','failed','repeat','stale','restart','read'];
const table=sample(`if(events==Set(${inputs.map(x=>JSON.stringify(x))})) states.fold([], (rows,s)=>
  rows.append([s.mode,s.n,if(s.report)1 else 0].concat(
    ${JSON.stringify(inputs)}.foldl([], (xs,e)=>{val t=step(s,e) xs.concat([t.mode,t.n,if(t.report)1 else 0])})))) else []`);
assert.equal(table.length,11);
const v='a'.repeat(64);
await isolated(async directory=>{
  const scope=new ConversationWorkspaces({directory,save:async()=>{},guard:()=>false,changed:()=>{}});
  for (const [mode,n,r,...targets] of table) {
    assert.equal(targets.length,inputs.length*3);
    for(const [i,event] of inputs.entries()) {
      let c={id:'w',workMode:mode?'work':'chat',workPermitFor:mode?'w':undefined,workReadersFor:mode===2?'w':undefined,
        workRevisions:[v],activity:{id:'turn'},status:'completed',
        workshop:n?{owner:'w',turn:'old',total:n,note:v,report:r?{}:undefined}:undefined};
      if ((!mode && ['allow','opt'].includes(event)) || event==='revoke')
        await scope.change(c,event==='revoke'?'chat':'work',event==='opt');
      if (event==='restart') c=JSON.parse(JSON.stringify(c));
      if (event==='failed') c.status='failed';
      if (event==='repeat' && n) c.activity.id='old';
      if (['text','other','failed','repeat','stale'].includes(event)) {
        const accepted=event==='stale'||(event==='repeat'&&!n)?[]:[v];
        c.workshop=delivery(c,accepted,event==='other'?null:v,{});
      }
      const seen=workshopView(c);
      assert.deepEqual([c.workMode==='work'?c.workReadersFor?2:1:0,Math.min(2,c.workshop?.total||0),+!!seen.report],
        targets.slice(i*3,i*3+3),[mode,n,r,event].join('/'));
    }
  }
});

const cases=sample(`docs.fold([], (rows,d)=>rows.append([if(d.long)1 else 0,d.heads,d.tasks,if(split(d))1 else 0].concat(
  [false,true].foldl([], (acc,b)=>acc.concat(["none","sections","pending"].foldl([], (xs,p)=>
  {val t=display(d,b,p) xs.append(if(t=="sections")1 else if(t=="pending")2 else 0)}))))))`);
assert.equal(cases.length,14);
const options=['none','sections','pending'];
for(const [long,heads,tasks,conflict,...target] of cases){
  const lines=[];
  for(let i=0;i<Math.max(1,heads);i++){
    if(heads)lines.push('# Chapter '+i);
    if(i<tasks)lines.push('- [ ] Check '+i);
  }
  if(long)lines.push(...Array(12).fill('a'));
  const {report}=organizeNote(lines.join('\n'));
  assert.equal(+proposals(report).conflict,conflict);
  const modes=['b'.repeat(64),v].flatMap(version=>options.map(mode=>
    options.indexOf(readingChoice(report,v,{version,mode}))));
  assert.deepEqual(modes,target);
}
console.log('workshop: 110 receipt transitions, 14 document outcomes and 84 reading choices agree');
