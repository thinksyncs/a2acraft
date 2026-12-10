import path from 'node:path';
import {villagePopulation} from './public/village-model.js';
import {LocalStore} from './local-store.mjs';
import {findTwinPair,generateTwinDialogue} from './resident-twin.mjs';
import {availableGrowthTitle,findGrowthPair,growthDialogue} from './resident-growth.mjs';

const settling=new Set(['starting','running','stopping']);
const growthLimit=100;
const growthInterval=5000;
const standardInterval=60000;
const autoSource=chat=>!chat.residentTwin&&!chat.migration&&!chat.project;

function validSettings(value){
 const validTarget=value?.growthTarget===undefined||value.growthTarget===0||value.growthTarget===growthLimit;
 const mode=value?.sourceMode??'selected';
 return validTarget&&value?.version===1&&typeof value.enabled==='boolean'&&Array.isArray(value.sourceIds)&&
  value.sourceIds.every(id=>typeof id==='string'&&id.length>0&&id.length<=200)&&
  new Set(value.sourceIds).size===value.sourceIds.length&&
  (mode==='automatic'?value.sourceIds.length===0:mode==='selected'&&(!value.enabled||value.sourceIds.length>=2))&&
  ['ja','en'].includes(value.locale)&&Number.isSafeInteger(value.revision)&&value.revision>=0;
}

export class ResidentTwinService{
 constructor({directory,getChats,getVillageOverrides=()=>[],persist,canRun,onChange,findPair=findTwinPair,generate=generateTwinDialogue}){
  Object.assign(this,{getChats,getVillageOverrides,persist,canRun,onChange,findPair,generate});
  this.settings=new LocalStore(path.join(directory,'resident-twin.json'),{version:1,revision:0,enabled:true,sourceMode:'automatic',sourceIds:[],locale:'ja'});
  this.operation=Promise.resolve();this.pendingChanges=0;this.active=null;this.closed=false;this.suspended=false;
  this.lastChatId=null;this.lastCreatedAt=0;this.lastError=null;this.nextAt=Date.now()+1500;
 }
 async load(){
  try{await this.settings.load(value=>{if(!validSettings(value))throw Error('Invalid resident-twin configuration');});}
  catch{this.suspended=true;this.lastError='住民の参加設定を読み込めません。設定を確認して保存してください。';}
  const last=this.getChats().findLast(chat=>chat.residentTwin);
  this.lastChatId=last?.id||null;
  if(Number.isFinite(last?.residentTwin.createdAt)){
   this.lastCreatedAt=Math.min(Date.now(),last.residentTwin.createdAt);
   if(this.settings.value.growthTarget)this.nextAt=Math.max(this.nextAt,this.lastCreatedAt+this.interval());
  }
  return this;
 }
 automaticSourceIds(){
  return this.getChats().filter(chat=>autoSource(chat)&&(!this.settings.value.growthTarget||!chat.projectContextId)).map(chat=>chat.id);
 }
 population(){return villagePopulation(this.getChats(),this.getVillageOverrides());}
 public(){
  const {enabled,sourceMode='selected',sourceIds,revision,locale,growthTarget=0}=this.settings.value;
  const automaticSourceIds=this.automaticSourceIds();
  return {enabled:enabled&&!this.suspended,sourceMode,automaticSourceIds,sourceIds:sourceMode==='automatic'?automaticSourceIds:[...sourceIds],
   revision,locale,growthTarget,population:this.population(),lastChatId:this.lastChatId,lastError:this.lastError,running:Boolean(this.active)};
 }
 // Serialize consent writes with the final commit. Generation itself is
 // interruptible; disabling the feature never waits for a model to finish.
 serialize(operation){
  const pending=this.operation.then(operation);this.operation=pending.catch(()=>{});return pending;
 }
 async configure(input){
  const {enabled,sourceMode='selected',sourceIds,locale=this.settings.value.locale,growthTarget}=input;
  if(!Array.isArray(sourceIds)||!validSettings({enabled,sourceMode,sourceIds,locale,growthTarget,version:1,revision:0}))
   throw Error('住民の参加設定を確認してください。有効にするには異なる会話を二件以上選びます。');
  if(input.revision!==undefined&&(!Number.isSafeInteger(input.revision)||input.revision!==this.settings.value.revision))
   throw Error('住民の参加設定が変わりました。最新の設定を確認してください。');
  const available=new Set(this.getChats().filter(chat=>!chat.residentTwin).map(chat=>chat.id));
  if(sourceIds.some(id=>!available.has(id)))throw Error('元の会話に参加する住民を選んでください。');
  this.pendingChanges++;this.active?.controller.abort();
  try{
   await this.serialize(async()=>{
    if(input.revision!==undefined&&input.revision!==this.settings.value.revision)throw Error('住民の参加設定が変わりました。最新の設定を確認してください。');
    try{await this.settings.mutate(next=>{Object.assign(next,{enabled,sourceMode,sourceIds:[...sourceIds],locale,growthTarget:growthTarget??next.growthTarget??0});});}
    catch{
     // The previous consent may be broader. Stop all processing in this
     // session until the user has successfully saved a fresh selection.
     this.suspended=true;this.lastError='設定の保存に失敗しました。住民の対話を停止しました。アプリを閉じる前に保存し直してください。';
     throw Error(this.lastError);
    }
    this.suspended=false;this.lastError=null;this.nextAt=Date.now()+1500;
    if(this.settings.value.growthTarget)this.nextAt=Math.max(this.nextAt,this.lastCreatedAt+this.interval());
   });
  }finally{this.pendingChanges--;this.onChange();}
  return this.public();
 }
 pair(){
  const chats=this.getChats(),settings=this.settings.value;
  const ids=new Set(settings.sourceMode==='automatic'?this.automaticSourceIds():settings.sourceIds);
  const sources=chats.filter(chat=>ids.has(chat.id)&&!chat.residentTwin&&!settling.has(chat.status));
  const twins=chats.filter(chat=>chat.residentTwin).map(chat=>chat.residentTwin);
  const excludedKeys=twins.map(twin=>twin.key);
  if(settings.growthTarget!==growthLimit)return this.findPair(sources,{excludedKeys});
  // Give previously unrepresented residents first access to the remaining
  // places. A large cluster of near-identical notes cannot crowd out a small
  // second topic. After that, alternate new encounters and their follow-ups.
  const represented=new Set(twins.filter(twin=>!twin.growth&&twin.sourceIds?.every(id=>ids.has(id))).flatMap(twin=>twin.sourceIds));
  const original=this.findPair(sources,{excludedKeys,requireMessageIds:true,represented});
  if(original && (original.sourceIds.some(id=>!represented.has(id)) || twins.at(-1)?.growth))return original;
  return findGrowthPair(chats,sources)||original;
 }
 dialogueLocale(pair){
  const settings=this.settings.value;
  if(settings.revision>0||settings.sourceMode!=='automatic')return settings.locale;
  const newest=this.getChats().findLast(chat=>pair.sourceIds.includes(chat.id)&&['en','ja'].includes(chat.locale));
  if(newest)return newest.locale;
  // Older chats did not store the interface language used to create them.
  const excerpts=(pair.sources||[]).map(source=>source.excerpt).join(' ');
  return /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(excerpts)?'ja':/[a-z]/i.test(excerpts)?'en':settings.locale;
 }
 interval(){return this.settings.value.growthTarget===growthLimit ? growthInterval : standardInterval;}
 ready(){
  if(this.closed||this.suspended||this.pendingChanges||!this.settings.value.enabled||!this.canRun())return false;
  return this.settings.value.growthTarget!==growthLimit||this.population()<growthLimit;
 }
 conversationSettled(chat){
  const config=this.settings.value;
  if(!config.enabled||!(config.sourceMode==='automatic'?autoSource(chat):config.sourceIds.includes(chat.id)))return;
  this.nextAt=Math.min(this.nextAt,Math.max(Date.now()+1500,this.lastCreatedAt+this.interval()));
 }
 tick(){
  if(this.active||Date.now()<this.nextAt||!this.ready())return;
  void this.run();
 }
 run(){
  if(this.active)return this.active.task;
  if(!this.ready())return Promise.resolve({chatId:null,state:this.public()});
  this.nextAt=Date.now()+this.interval();
  const controller=new AbortController(),revision=this.settings.value.revision;
  const current=()=>this.ready()&&!controller.signal.aborted&&revision===this.settings.value.revision;
  const run={controller};
  const work=async()=>{
   let chatId=null;
   try{
    if(!current())return;
    const pair=this.pair();
    if(!pair)return;
    run.announced=true;this.onChange();
    const locale=this.dialogueLocale(pair);
    const result=pair.growth ? growthDialogue(pair,locale) : await this.generate(pair,{signal:controller.signal,locale});
    if(!current())return;
    const dialogue=this.settings.value.growthTarget===growthLimit ?
     {...result,title:availableGrowthTitle(result.title,pair.sources,this.getChats())} : result;
    chatId=await this.serialize(()=>this.persist(pair,dialogue,()=>{
     if(!current())return false;
     const candidate=this.pair();
     return candidate?.key===pair.key&&candidate.signature===pair.signature;
    },locale));
    if(chatId){this.lastChatId=chatId;this.lastCreatedAt=Date.now();this.nextAt=this.lastCreatedAt+this.interval();}
    if(chatId||current())this.lastError=null;
   }catch{
    if(!controller.signal.aborted)this.lastError='住民の対話を生成・保存できませんでした。もう一度試してください。';
   }finally{
    this.active=null;
    if(chatId||run.announced||this.lastError)this.onChange();
   }
   return chatId;
  };
  this.active=run;
  run.task=Promise.resolve().then(work).then(chatId=>({chatId:chatId||null,state:this.public()}));
  return run.task;
 }
 async interrupt(){
  const run=this.active;if(!run)return;
  run.controller.abort();await run.task;
 }
 async close(){this.closed=true;await this.interrupt();await this.operation;}
}
