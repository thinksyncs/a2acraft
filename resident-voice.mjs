import {Worker} from 'node:worker_threads';
import {normalize} from './resident-himepiyo.mjs';
import {chars} from './resident-himepiyo-data.mjs';

export function question(text) {
  if(typeof text!=='string' || [...text].length>48 || !normalize(text) || /[\p{Cc}\p{Cf}]/u.test(text))
    throw Error('呼びかけは48文字以内です。 / Enter a prompt of up to 48 characters.');
  return text.trim();
}
export function lessons(previous, prompt, answer) {
  const q=question(prompt);
  if(!answer || [...answer].length>24 || [...answer].some(c=>!chars.slice(1).includes(c)))
    throw Error('返事はひらがな、姫ピヨ、対応する記号で24文字以内です。 / Use up to 24 supported Japanese characters.');
  const next=previous.filter(([old])=>normalize(old)!==normalize(q));
  if(next.length>=12)throw Error('教材は12組までです。 / Up to 12 lessons.');
  return [...next,[q,answer]];
}

// Bound CPU and keep neural training off the HTTP event loop.
let running=false;
export async function voice(pairs,prompt) {
  if(running) throw Error('姫ピヨは考え中です。 / HimePiyo is busy.');
  const worker=new Worker(new URL('./resident-himepiyo.mjs',import.meta.url),
    {workerData:{kind:'himepiyo',pairs,prompt}});
  running=true;
  let timer;
  try {
    return await new Promise((resolve,reject)=>{
      timer=setTimeout(()=>reject(Error('HimePiyo timeout')),15000);
      worker.once('message',resolve);
      worker.once('error',reject);
      worker.once('exit',()=>reject(Error('HimePiyo stopped')));
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
    running=false;
  }
}
