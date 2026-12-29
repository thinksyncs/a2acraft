import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {LocalStore} from './local-store.mjs';
import {observeVillage,newCouncil,councilView,intervene,issues} from './public/village-beliefs.js';

const fingerprint=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const shape=(v,keys)=>v&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
function validLast(last){
  if(!last||!issues.includes(last.topic))return false;
  if(['mediate','miracle'].includes(last.action))return shape(last,['topic','action']);
  if(last.action==='listen')return shape(last,['topic','action','actor'])&&typeof last.actor==='string'&&!!last.actor;
  if(![-1,0,1].includes(last.sign))return false;
  if(last.action==='oracle')return shape(last,['topic','action','sign']);
  return last.action==='reveal'&&shape(last,['topic','action','sign','actor'])&&typeof last.actor==='string';
}
function validate(v){
  const bad=()=>{throw Error('村の祈りを読み込めません。village-council.json を確認してください。');};
  if(!shape(v,['version','revision','spring','last','topics'])||v.version!==1||
    !Number.isSafeInteger(v.revision)||v.revision<0||typeof v.spring!=='boolean'||
    !(v.revision?validLast(v.last):v.last===null)||!Array.isArray(v.topics)||v.topics.length!==issues.length)bad();
  for(const [i,row] of v.topics.entries()){
    const keys=['id','influence','truce'];
    if(row&&Object.hasOwn(row,'answer')){
      keys.push('answer');
      const a=row.answer;
      if(!shape(a,['id','actor','waited','action'])||typeof a.id!=='string'||!/^[0-9a-f]{64}$/.test(a.id)||
        typeof a.actor!=='string'||!a.actor||!Number.isInteger(a.waited)||a.waited<0||a.waited>4||
        !['listen','reveal','oracle','mediate','miracle'].includes(a.action))bad();
    }
    if(!shape(row,keys)||row.id!==issues[i]||!Array.isArray(row.influence)||
       !(row.truce===null||typeof row.truce==='string'&&/^[0-9a-f]{64}$/.test(row.truce)))bad();
    const seen=new Set();
    for(const pair of row.influence){
      if(!Array.isArray(pair)||pair.length!==2||typeof pair[0]!=='string'||!pair[0]||
         seen.has(pair[0])||![-1,1].includes(pair[1]))bad();
      seen.add(pair[0]);
    }
  }
}

export class VillageCouncil extends LocalStore {
  constructor(directory,sources,onChange){
    super(join(directory,'village-council.json'),newCouncil(),onChange);
    this.sources=sources;
  }
  async load(){return super.load(validate);}
  view(){return councilView(observeVillage(this.sources()),this.value,fingerprint);}
  async submit(input){
    if(input?.action==='view')return this.view();
    await this.mutate(next=>{
      // Re-read inside the single writer, including changes since the panel opened.
      Object.assign(next,intervene(this.value,this.view(),input));
      validate(next);
      next.revision=this.value.revision; // LocalStore advances the revision on commit.
    });
    return this.view();
  }
}
