import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileProgress,harvest} from '../public/village-harvest.js';

const actions = ['grant','cancel','reject','revoke','begin','stop','deliver',
  'noChange','read','restart','duplicate','remove'];
const events = ['field','bridge','light','failed','stale','manual','retry','read','clear'];
function table(domain, inputs, events, next, encode) {
  const query = `if (${inputs} == Set(${events.map(x=>JSON.stringify(x))}))
    ${domain}.fold([], (rows,s)=>rows.append([encode(s)].concat(
      ${JSON.stringify(events)}.foldl([], (xs,e)=>xs.append(encode(${next}(s,e)))))))
    else []`.replace(/\s+/g,' ');
  return JSON.parse(execFileSync('quint',['repl','-q','--backend=typescript',
    '-r','workVillage.qnt::workVillage',encode,query],{encoding:'utf8', timeout:30000}));
}
const cases = table('states','actions',actions,'advance',
  'pure def encode(s:Work):List[int] = [if(s.permit)1 else 0,if(s.saved)1 else 0,if(s.phase=="busy")1 else if(s.phase=="stopped")2 else if(s.phase=="done")3 else 0, if(workshop(s))1 else 0,if(fresh(s))1 else 0, if(s.phase=="busy")1 else if(s.phase=="stopped")2 else if(fresh(s))3 else 0]');
assert.equal(cases.length,14);
const v = 'a'.repeat(64);
for (const [s,...out] of cases) {
  assert.equal(out.length,actions.length);
  actions.forEach((e,i)=>{
    const c={id:'a',workMode:s[0]?'work':'chat',workPermitFor:s[0]?'a':null,
      workRevisions:s[1]?[v]:[],status:['idle','running','failed','completed'][s[2]],
      activity:{id:'new',workRevisions:s[2]===3?[v]:[]}};
    if(e==='grant') Object.assign(c,{workMode:'work',workPermitFor:'a'});
    if(e==='revoke') c.workMode='chat';
    if(e==='begin' && s[0]) c.status='running';
    if(e==='stop' && s[2]===1) c.status='failed';
    if(e==='deliver' && s[2]===1 && s[0]){
      c.status='completed'; c.workRevisions=[v]; c.activity.workRevisions=[v];
    }
    if(e==='noChange' && s[2]===1) c.status='idle';
    if(e==='remove') {c.workRevisions=[];c.status='idle';}
    const p=fileProgress(e==='restart'?JSON.parse(JSON.stringify(c)):c);
    const phase=['idle','busy','stopped','done'].indexOf(p.phase);
    const [permit,saved,,workshop,fresh,visiblePhase]=out[i];
    assert.deepEqual([+p.permit,+p.saved,phase,+p.workshop,+p.fresh],
      [permit,saved,visiblePhase,workshop,fresh],s+' '+e);
  });
}

const villages=table('villages','events',events,'step',
  'pure def encode(s:Set[str]):List[int] = [if(s.contains("field"))1 else 0,if(s.contains("bridge"))1 else 0,if(s.contains("light"))1 else 0]');
assert.equal(villages.length,8);
function observe(receipts) {
  const jobs=[], pullRequests=[], runs=[];
  for(const r of receipts){
    if(['light','stale'].includes(r)){
      const url='https://github.com/owner/repo/pull/'+(r==='light'?1:2);
      jobs.push({id:r,kind:'publish',repoId:'repo',url});
      pullRequests.push({repoId:'repo',url,github:{headSha:'b'.repeat(40),state:'merged',
        mergeSha:'a'.repeat(40),stale:r==='stale'}});
    }else if(r!=='read'){
      runs.push({id:r,completedAt:1,status:r==='failed'?'failed':'completed',
        steps:(r==='manual'?[]:r==='bridge'?['a','b']:['a']).map(conversationId=>({conversationId,status:'completed'}))});
    }
  }
  const {counts}=harvest([],{todos:{items:[{id:'t',runs}]},projects:{items:[{id:'p',jobs,pullRequests}]}});
  return [counts.field,counts.bridge,counts.light];
}
for(const [s,...out] of villages){
  assert.equal(out.length,events.length);
  events.forEach((e,i)=>{
    const existing=events.slice(0,3).filter((_,k)=>s[k]);
    const rows=e==='clear'?[]:existing.concat(e==='retry'?existing:[e]);
    assert.deepEqual(observe(rows),out[i],s+' '+e);
  });
}
console.log('workVillage:',cases.length*actions.length,'file and',villages.length*events.length,'landmark observations match');
