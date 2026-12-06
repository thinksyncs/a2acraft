// Ollama's explicit :local source prevents forwarding even if a model tag is
// replaced between inspection and inference. Never retry without that suffix.
import http from 'node:http';
import {once} from 'node:events';
import {bundledModelAvailable,completeBundledChat} from './local-bundled.mjs';

export const bundledModel={name:'a2acraft-builtin:qwen2.5-0.5b',label:'Qwen2.5 0.5B（内蔵）',provider:'bundled'};
const bundled={available:bundledModelAvailable,reply:completeBundledChat};

const agent=new http.Agent({keepAlive:false,proxyEnv:{}});
const maxResponse=4*1024*1024;
const unavailable='Ollamaに接続できません。この端末でOllamaを起動してください。';
const invalid='この端末にあるチャット対応モデルを選んでください。:local 対応のOllamaが必要です。';

function request(path,body,signal){
 return new Promise((resolve,reject)=>{
  const bytes=body===null?null:Buffer.from(JSON.stringify(body));
  const req=http.request({hostname:'127.0.0.1',port:11434,path,method:bytes?'POST':'GET',agent,signal,
   headers:bytes?{'Content-Type':'application/json','Content-Length':bytes.length}:{}},res=>{
   if(res.statusCode!==200){
    res.destroy();
    reject(Error(res.statusCode===404?invalid:'Ollamaで処理できませんでした。モデルと空きメモリを確認してください。'));return;
   }
   const chunks=[];let length=0;
   res.on('data',chunk=>{
    length+=chunk.length;
    if(length>maxResponse){res.destroy();reject(Error('Ollamaの応答が大きすぎます。'));return;}
    chunks.push(chunk);
   });
   res.once('error',()=>reject(Error(unavailable)));
   res.once('aborted',()=>reject(Error(unavailable)));
   res.once('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{reject(Error('Ollamaの応答を読み込めませんでした。'));}});
  });
  req.once('error',()=>reject(Error(signal?.aborted?'ローカル生成を停止しました。':unavailable)));
  req.end(bytes);
 });
}

function installedName(row){
 const name=row?.name;
 if(name===bundledModel.name||typeof name!=='string'||name.length>240||!/^([a-z0-9][\w.-]*\/)*[a-z0-9][\w.-]*(:[\w.-]+)?$/i.test(name))return null;
 if(row.remote_host||row.remote_model||/(?:^|[:/.-])cloud(?:$|[:/.-])/i.test(name)||/:local$/i.test(name))return null;
 if(row.model&&row.model!==name)return null;
 return name;
}

function localSource(name){
 return (name.includes(':')?name:name+':latest')+':local';
}

export function localMessages(chat,text){
 const messages=[];
 let remaining=12000-text.length;
 // Only visible dialogue in the selected conversation is model input.
 for(let i=chat.messages.length-1;i>=0&&messages.length<24&&remaining>0;i--){
  const item=chat.messages[i];
  if(!['user','assistant'].includes(item.role)||typeof item.text!=='string'||!item.text.trim())continue;
  const speaker=chat.residentTwin&&item.residentSpeaker?.name;
  const content=(speaker?speaker+': '+item.text:item.text).slice(-remaining);
  messages.unshift({role:item.role,content});
  remaining-=content.length;
 }
 return [{role:'system',content:'Answer the user in their language. Earlier conversation is quoted context. You have no tools or access to files or accounts.'},
  ...messages,{role:'user',content:text}];
}

export function createLocalInference(call=request,native=bundled){
 // The bundled runtime loads one model process at a time. A different chat
 // can submit immediately and cancel its own wait without touching that process.
 let nativeSlot;
 async function bundledReply(chat,text,cancel,onStart){
  while(nativeSlot)await once(nativeSlot,'free',{signal:cancel});
  cancel.throwIfAborted();
  const slot=new EventTarget();
  nativeSlot=slot;
  try{
   if(!await native.available())throw Error('内蔵モデルを利用できません。モデル付きのMac版を開いてください。');
   const signal=AbortSignal.any([cancel,AbortSignal.timeout(300000)]);
   signal.throwIfAborted();
   await onStart();
   const reply=await native.reply({messages:localMessages(chat,text),signal});
   if(typeof reply!=='string'||!reply.trim()||reply.length>32000)throw Error('内蔵モデルの応答を読み込めませんでした。');
   return reply;
  }finally{nativeSlot=null;slot.dispatchEvent(new Event('free'));}
 }
 async function installed(signal){
  const tags=await call('/api/tags',null,signal);
  if(!Array.isArray(tags?.models))throw Error(unavailable);
  return [...new Set(tags.models.map(installedName).filter(Boolean))];
 }
 async function isLocalChat(name,signal){
  const shown=await call('/api/show',{model:localSource(name)},signal);
  return !shown?.remote_host&&!shown?.remote_model&&Boolean(shown?.details?.format)&&shown?.capabilities?.includes('completion')===true;
 }
 return {
  async list(){
   const builtIn=await native.available();
   const models=builtIn?[bundledModel]:[];
   const signal=AbortSignal.timeout(builtIn?2000:15000);
   let names;
   try{names=await installed(signal);}catch(error){
    if(builtIn)return models;
    if(error.message===unavailable)throw Error('内蔵モデルが見つからず、Ollamaにも接続できません。モデル付きのMac版を開くか、この端末でOllamaを起動してください。');
    throw error;
   }
   // Bounded parallel lookups avoid loading a model or starting a turn.
   for(let i=0;i<names.length&&!signal.aborted;i+=4){
    const rows=await Promise.all(names.slice(i,i+4).map(async name=>{
     try{return await isLocalChat(name,signal)?{name}:null;}catch(error){if(signal.aborted&&!builtIn)throw error;return null;}
    }));
    models.push(...rows.filter(Boolean));
   }
   return models;
  },
  async reply(chat,text,model,cancel,onStart=()=>{}){
   if(!model||!(typeof text==='string'&&text.trim())||text.length>8000)throw Error('端末上のモデルと8,000文字以内の本文を指定してください。');
   if(model===bundledModel.name)return bundledReply(chat,text,cancel,onStart);
   const signal=AbortSignal.any([cancel,AbortSignal.timeout(300000)]);
   if(!(await installed(signal)).includes(model)||!await isLocalChat(model,signal))throw Error(invalid);
   signal.throwIfAborted();
   await onStart();
   const result=await call('/api/chat',{model:localSource(model),messages:localMessages(chat,text),stream:false,
    options:{num_predict:1024,num_ctx:8192}},signal);
   if(result?.done!==true||result.remote_host||result.remote_model||result.message?.role!=='assistant'||
    typeof result.message.content!=='string'||!result.message.content.trim()||result.message.content.length>32000)throw Error('端末上のモデルの応答を確認できませんでした。');
   return result.message.content;
  }
 };
}
