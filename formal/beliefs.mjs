import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {newCouncil,councilView,intervene} from '../public/village-beliefs.js';

// Export the full transition table as numeric tuples; include observable
// conflict and faith so a broken rendering predicate also fails conformance.
const events=['oracle','withdraw','revealB','mediate','miracle','support','dissent',
  'rethink','fresh','watch','restart','failure','stale','duplicate'];
const query=`
  pure def encode(s:State):List[int] = [s.b,s.x,s.y,if(s.peace)1 else 0,if(s.spring)1 else 0,
    if(active(s))1 else 0,if(faith(s))1 else 0]
`;
const result=execFileSync('quint',['repl','-q','--backend=typescript','-r','beliefs.qnt::beliefs',query.replace(/\s+/g," ").trim(),
  `if(events==Set(${events.map(e=>JSON.stringify(e)).join(',')}))
   reachable.fold([], (rows,s)=>rows.append([encode(s)].concat(${JSON.stringify(events)}.foldl([], (xs,e)=>xs.append(encode(advance(s,e)))))))
   else []`.replace(/\s+/g," ")],{encoding:'utf8',timeout:30000});
if(!result.trimStart().startsWith("["))throw Error(result.slice(0,1300));
const table=JSON.parse(result);
assert.equal(table.length,38);

function project([b,x,y,peace,spring],event){
  let state=newCouncil(),sequence=0;
  state.spring=Boolean(spring);
  state.topics[0].influence=[['A',x],['B',y]].filter(([,n])=>n);
  const view=()=>councilView([{id:'guidance',members:[
    {id:'A',own:2,evidence:[]},{id:'B',own:b,evidence:[{key:sequence}]}
  ]}],state,JSON.stringify);
  if(peace)state.topics[0].truce=view().topics[0].stamp;
  const before=view(),topic=before.topics[0];
  const input={revision:before.revision,topic:'guidance',stamp:topic.stamp,action:event};
  if(event==='restart')state=JSON.parse(JSON.stringify(state));
  else if(['support','rethink','dissent','fresh'].includes(event)){
    b=({support:2,rethink:-1,dissent:-2})[event]??b;
    sequence++;
  }else if(event!=='watch'){
    let reject=false;
    if(['oracle','withdraw','failure','stale','duplicate'].includes(event)){
      input.action='oracle';
      input.sign=event==='withdraw'?0:1;
      if(event==='failure')input.sign=x===1&&y===1?-1:1;
      if(event==='stale')input.stamp='gone';
      if(event==='duplicate')input.revision--;
      reject=['stale','duplicate'].includes(event)||x===input.sign&&y===input.sign;
    }else if(event==='revealB'){
      Object.assign(input,{action:'reveal',sign:-1,actor:'B'});
      reject=y===-1;
    }else reject=topic.status!=='conflict'||event==='miracle'&&spring===1;
    if(reject)assert.throws(()=>intervene(state,before,input),/Refresh/);
    else {
      const candidate=intervene(state,before,input);
      if(event!=='failure')state=candidate; // failing store never publishes the copy
    }
  }
  const v=view(),t=v.topics[0],[a,z]=t.people;
  return [z.own,a.nudge,z.nudge,Number(t.status==='truce'),Number(v.spring),
    Number(t.status==='conflict'),Number(t.positive>=2)];
}
for(const [start,...outcomes] of table){
  assert.equal(outcomes.length,events.length);
  events.forEach((e,i)=>assert.deepEqual(project(start,e),outcomes[i],start+' → '+e));
}
console.log('beliefs:',table.length,'states ×',events.length,'events =',table.length*events.length,'matches');
