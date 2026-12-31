import {spawn} from 'node:child_process';
import {constants} from 'node:fs';
import {access,lstat,open} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const runtime=fileURLToPath(new URL('./runtime/',import.meta.url));
const directory=path.join(runtime,'local-ai');
const executable=path.join(directory,'llama-completion'), model=path.join(directory,'model.gguf');
const missing='同梱のローカルAIを利用できません。内蔵モデル付きのMac版を確認してください。';
const stopped='端末上の生成を停止しました。';
const maxPromptBytes=30*1024, outputLimit=128*1024, maxTokens=512;
// Keep these in sync with scripts/prepare-local-model.py. No runtime override.
const modelSHA256='c5396e06af294bd101b30dce59131a76d2b773e76950acc870eda801d3ab0515';
const maxModelBytes=398_000_000;
const invalidModel='内蔵モデルを確認できません。公式のMac版を再インストールしてください。';
let active=false;

export async function bundledModelAvailable(){
 if(process.platform!=='darwin'||process.arch!=='arm64')return false;
 try{
  // Check parents before inspecting children. Never resolve a model symlink.
  if(!(await lstat(runtime)).isDirectory()||!(await lstat(directory)).isDirectory())return false;
  for(const file of [executable,model]){
   const info=await lstat(file);
   if(!info.isFile()||!info.size)return false;
   await access(file,file===model?constants.R_OK:constants.X_OK);
  }
  return true;
 }catch{return false;}
}

// Discovery only checks the layout. Verify the bytes for every generation.
// Positional reads leave the inherited file offset at zero on macOS.
async function openVerifiedModel(signal){
 let file;
 try{
  file=await open(model,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const before=await file.stat({bigint:true});
  if(!before.isFile()||before.size<1n||before.size>maxModelBytes)throw Error(invalidModel);
  const size=Number(before.size), hash=createHash('sha256');
  const buffer=Buffer.allocUnsafe(Math.min(size,1024*1024));
  for(let offset=0;offset<size;){
   if(signal?.aborted)throw Error(stopped);
   const {bytesRead}=await file.read(buffer,0,Math.min(buffer.length,size-offset),offset);
   if(!bytesRead)throw Error(invalidModel);
   hash.update(buffer.subarray(0,bytesRead));
   offset+=bytesRead;
  }
  const after=await file.stat({bigint:true});
  if(after.size!==before.size||after.mtimeNs!==before.mtimeNs||after.ctimeNs!==before.ctimeNs||
     hash.digest('hex')!==modelSHA256)throw Error(invalidModel);
  return file;
 }catch{
  await file?.close();
  throw Error(signal?.aborted?stopped:invalidModel);
 }
}

function chatPrompt(messages){
 if(!Array.isArray(messages)||messages.length<1||messages.length>26||messages.at(-1)?.role!=='user')throw Error('ローカルAIに渡す会話の形式が不正です。');
 const rows=messages.map((item,i)=>{
  const validRole=item?.role==='user'||item?.role==='assistant'||(i===0&&item?.role==='system');
  if(!validRole||typeof item.content!=='string'||item.content.length>16000)throw Error('ローカルAIに渡す本文の形式が不正です。');
  // Qwen's ChatML role boundaries belong to the template. Imported text
  // containing a literal special token stays in its original message.
  return '<|im_start|>'+item.role+'\n'+item.content.replaceAll('<|','＜|').replaceAll('\0','�')+'<|im_end|>\n';
 });
 const head=messages[0].role==='system'?rows.shift():'';
 const tail=rows.pop()+'<|im_start|>assistant\n';
 let bytes=Buffer.byteLength(head+tail);
 if(bytes>maxPromptBytes)throw Error('入力が大きすぎます。本文を短くしてください。');
 let i=rows.length;
 while(i>0){
  const extra=Buffer.byteLength(rows[i-1]);
  if(bytes+extra>maxPromptBytes)break;
  bytes+=extra;i--;
 }
 return head+rows.slice(i).join('')+tail;
}

export async function completeBundledChat({messages,signal}){
 if(signal?.aborted)throw Error(stopped);
 const prompt=chatPrompt(messages);
 if(!await bundledModelAvailable())throw Error(missing);
 if(signal?.aborted)throw Error(stopped);
 if(active)throw Error('内蔵モデルが生成中です。');
 active=true;
 let verified;
 try{
  verified=await openVerifiedModel(signal);
  if(signal?.aborted)throw Error(stopped);
  // Byte count upper-bounds BPE tokens. Keep small prompts inexpensive and
  // leave room for the answer without relying on an implicit context shift.
  const context=Math.max(2048,Math.ceil((Buffer.byteLength(prompt)+maxTokens+64)/1024)*1024);
  const args=['--offline','--device','none','-ngl','0','--no-conversation','--no-display-prompt',
   '--no-escape','--color','off','--no-warmup','--no-perf','-t','4','-c',String(context),
   '-n',String(maxTokens),'--temp','0','-m','/dev/fd/3','-f','/dev/stdin'];
  return await new Promise((resolve,reject)=>{
   // Pass the verified file itself, never a second lookup of the bundle path.
   const child=spawn(executable,args,{cwd:directory,env:{LANG:'C',LC_ALL:'C'},stdio:['pipe','pipe','ignore',verified.fd]});
   let failure='',size=0,killTimer;
   const parts=[];
   const force=()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');};
   function stop(reason){
    if(failure)return;
    failure=reason;child.kill('SIGTERM');killTimer=setTimeout(force,1200);killTimer.unref();
   }
   const abort=()=>stop(stopped);
   const timeout=setTimeout(()=>stop('内蔵モデルの応答がタイムアウトしました。'),180000);
   process.once('exit',force);signal?.addEventListener('abort',abort,{once:true});
   child.once('error',()=>stop(missing));
   child.stdin.on('error',()=>stop('内蔵モデルへの入力を完了できませんでした。'));
   child.stdout.on('data',chunk=>{
    size+=chunk.length;
    if(size>outputLimit)stop('内蔵モデルの応答が上限を超えています。');
    else parts.push(chunk);
   });
   child.once('close',code=>{
    clearTimeout(timeout);clearTimeout(killTimer);
    process.off('exit',force);signal?.removeEventListener('abort',abort);
    if(failure||code!==0)return reject(Error(failure||'内蔵モデルで生成できませんでした。'));
    const text=Buffer.concat(parts).toString('utf8').replace(/\s*\[end of text\]\s*$/u,'').trim();
    if(!text||text.length>32000)return reject(Error('内蔵モデルの応答を読み込めませんでした。'));
    resolve(text);
   });
   // --file removes one trailing newline. Preserve ChatML's final role newline.
   child.stdin.end(prompt+'\n');
  });
 }finally{
  active=false;
  await verified?.close();
 }
}
