import path from 'node:path';
import {LocalStore} from './local-store.mjs';
import {findTwinPair,generateTwinDialogue} from './resident-twin.mjs';

const settling=new Set(['starting','running','stopping']);
const period=60000;

function validSettings(value){
 return value?.version===1&&typeof value.enabled==='boolean'&&Array.isArray(value.sourceIds)&&
  value.sourceIds.every(id=>typeof id==='string'&&id.length>0&&id.length<=200)&&
  new Set(value.sourceIds).size===value.sourceIds.length&&(!value.enabled||value.sourceIds.length>=2)&&
  ['ja','en'].includes(value.locale)&&Number.isSafeInteger(value.revision)&&value.revision>=0;
}

export class ResidentTwinService{
 constructor({directory,getChats,persist,canRun,onChange,findPair=findTwinPair,generate=generateTwinDialogue}){
  Object.assign(this,{getChats,persist,canRun,onChange,findPair,generate});
  this.settings=new LocalStore(path.join(directory,'resident-twin.json'),{version:1,revision:0,enabled:false,sourceIds:[],locale:'ja'});
  this.operation=Promise.resolve();this.pendingChanges=0;this.active=null;this.closed=false;this.suspended=false;
  this.lastChatId=null;this.lastError=null;this.nextAt=Date.now()+1500;
 }
 async load(){
  try{await this.settings.load(value=>{if(!validSettings(value))throw Error('Invalid resident-twin configuration');});}
  catch{this.lastError='住民の参加設定を読み込めません。設定を確認して保存してください。';}
  this.lastChatId=this.getChats().findLast(chat=>chat.residentTwin)?.id||null;
  return this;
 }
 public(){
  const {enabled,sourceIds,revision,locale}=this.settings.value;
  return {enabled:enabled&&!this.suspended,sourceIds:[...sourceIds],revision,locale,lastChatId:this.lastChatId,lastError:this.lastError,running:Boolean(this.active)};
 }
 // Serialize consent writes with the final commit. Generation itself is
 // interruptible; disabling the feature never waits for a model to finish.
 serialize(operation){
  const pending=this.operation.then(operation);this.operation=pending.catch(()=>{});return pending;
 }
 async configure(input){
  const {enabled,sourceIds,locale=this.settings.value.locale}=input;
  if(!Array.isArray(sourceIds)||!validSettings({enabled,sourceIds,locale,version:1,revision:0}))
   throw Error('住民の参加設定を確認してください。有効にするには異なる会話を二件以上選びます。');
  if(input.revision!==undefined&&(!Number.isSafeInteger(input.revision)||input.revision!==this.settings.value.revision))
   throw Error('住民の参加設定が変わりました。最新の設定を確認してください。');
  const available=new Set(this.getChats().filter(chat=>!chat.residentTwin).map(chat=>chat.id));
  if(sourceIds.some(id=>!available.has(id)))throw Error('元の会話に参加する住民を選んでください。');
  this.pendingChanges++;this.active?.controller.abort();
  try{
   await this.serialize(async()=>{
    if(input.revision!==undefined&&input.revision!==this.settings.value.revision)throw Error('住民の参加設定が変わりました。最新の設定を確認してください。');
    try{await this.settings.mutate(next=>{Object.assign(next,{enabled,sourceIds:[...sourceIds],locale});});}
    catch{
     // The previous consent may be broader. Stop all processing in this
     // session until the user has successfully saved a fresh selection.
     this.suspended=true;this.lastError='設定の保存に失敗しました。住民の対話を停止しました。アプリを閉じる前に保存し直してください。';
     throw Error(this.lastError);
    }
    this.suspended=false;this.lastError=null;this.nextAt=Date.now()+1500;
   });
  }finally{this.pendingChanges--;this.onChange();}
  return this.public();
 }
 pair(){
  const chats=this.getChats(),ids=new Set(this.settings.value.sourceIds);
  const sources=chats.filter(chat=>ids.has(chat.id)&&!chat.residentTwin&&!settling.has(chat.status));
  const excludedKeys=chats.filter(chat=>chat.residentTwin).map(chat=>chat.residentTwin.key);
  return this.findPair(sources,{excludedKeys});
 }
 ready(){return !this.closed&&!this.suspended&&!this.pendingChanges&&this.settings.value.enabled&&this.canRun();}
 tick(){
  if(this.active||Date.now()<this.nextAt||!this.ready())return;
  void this.run();
 }
 run(){
  if(this.active)return this.active.task;
  if(!this.ready())return Promise.resolve({chatId:null,state:this.public()});
  this.nextAt=Date.now()+period;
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
    const result=await this.generate(pair,{signal:controller.signal,locale:this.settings.value.locale});
    if(!current())return;
    chatId=await this.serialize(()=>this.persist(pair,result,()=>{
     if(!current())return false;
     const candidate=this.pair();
     return candidate?.key===pair.key&&candidate.signature===pair.signature;
    }));
    if(chatId)this.lastChatId=chatId;
    if(current())this.lastError=null;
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
