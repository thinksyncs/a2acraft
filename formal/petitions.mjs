import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {observeVillage,councilView,newCouncil,intervene} from '../public/village-beliefs.js';

// Compare actual observations and decisions with every abstract state/input.
const events=['ask','next','listen','mediate','other','read','replyElsewhere',
  'restart','stale','duplicate','fail','settle','withdraw'];
const encode='pure def encode(s:State):List[int] = [s.waitCount,if(s.live)1 else 0,if(s.heard)1 else 0,if(s.truce)1 else 0,if(doubt(s))1 else 0,if(sure(s,2))1 else 0]';
const query=`if(events==Set(${events.map(e=>JSON.stringify(e)).join(',')}))
  reachable.fold([], (rows,s)=>rows.append([encode(s)].concat(${JSON.stringify(events)}.foldl([], (xs,e)=>xs.append(encode(advance(s,e)))))))
  else []`.replace(/\s+/g,' ');
const table=JSON.parse(execFileSync('quint',['repl','-q','--backend=typescript',
  '-r','petitions.qnt::petitions',encode,query],{encoding:'utf8',timeout:30000}));
assert.equal(table.length,16);
function project([waited,live,heard,truce],event){
  const a={id:'a',messages:[]},b={id:'b',messages:[]};
  let state=newCouncil();
  const add=(c,n,text)=>c.messages.push({role:'user',id:'u'+n,villageTurnId:String(n)},
    {role:'assistant',id:'r'+n,text,createdAt:n,villageTurnId:String(n)});
  const read=()=>councilView(observeVillage({chats:[a,b]}),state,JSON.stringify);
  const decide=(action,args={})=>{
    const v=read(),t=v.topics[0];
    return intervene(state,v,{action,topic:t.id,revision:v.revision,stamp:t.stamp,...args});
  };
  const listen=()=>({actor:'a',petitionId:read().topics[0].petition?.id});
  const oppose=n=>add(b,n,'自分で決める。');
  const start=()=>{oppose(1);oppose(2);};
  add(a,3,'神託を信じる。');add(a,4,'神託を信じる。');
  if(live){
    start();
    for(let i=0;i<waited;i++)oppose(i+5);
    if(event==='withdraw')state=decide('reveal',{actor:'b',sign:-1});
    if(heard)state=decide('listen',listen());
    if(truce)state=decide('mediate');
  }
  const reject=fn=>assert.throws(fn,/Refresh/);
  if(event==='ask'&&!live)start();
  if(event==='next'&&live)oppose(10);
  if(event==='other')add(a,20,'一人で働く。');
  if(event==='restart')state=JSON.parse(JSON.stringify(state));
  if(event==='settle')b.messages=[];
  if(event==='listen'){
    if(live&&!heard)state=decide('listen',listen());
    else reject(()=>decide('listen',listen()));
  }
  if(event==='mediate'){
    if(live&&!truce)state=decide('mediate');
    else reject(()=>decide('mediate'));
  }
  if(event==='stale')reject(()=>decide('listen',{...listen(),stamp:'old'}));
  if(event==='duplicate')reject(()=>decide('listen',{...listen(),revision:state.revision-1}));
  if(event==='fail'&&live&&!heard)decide('listen',listen()); // never publish the candidate
  if(event==='replyElsewhere'||event==='withdraw'){
    const f=()=>decide('reveal',{actor:'b',sign:event==='withdraw'?0:-1});
    if(live)state=f();else reject(f);
  }
  const t=read().topics[0],p=t.people.find(x=>x.id==='a');
  const active=t.status!=='calm';
  const answered=active&&!t.petition&&!!t.answer;
  return [t.petition?.waited??(answered?t.answer.waited:0),Number(active),Number(answered),
    Number(t.status==='truce'),Number(p.doubt),Number(p.convinced)];
}
for(const [start,...outcomes] of table){
  assert.equal(outcomes.length,events.length);
  events.forEach((event,i)=>assert.deepEqual(project(start,event),outcomes[i],start+' → '+event));
}
console.log('petitions:',table.length,'states ×',events.length,'events =',table.length*events.length,'matches');
