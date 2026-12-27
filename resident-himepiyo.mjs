// Conditional neural character model. All dimensions follow himepiyo.py.
const Input = 1026, Dim = 128, History = 7, Emb = 96, Hidden = 512, Vocab = 96
const arr = n => new Float32Array(n)
const points = s => [...s]
export const normalize = s => points(s.normalize('NFKC').toLowerCase().replace(/[\s、。!?,.]/gu,''))
  .slice(0,64).map(ch=>ch>='ァ' && ch<='ヶ' ? String.fromCodePoint(ch.codePointAt(0)-96):ch).join('')

function unpack(binary) {
  if (binary.length !== 1200000) throw new Error('重みを読み込めません。')
  const table = arr(65536)
  for(let b=0;b<65536;b++) {
    const exp = (b>>>10)&31, sig = b&1023
    table[b] = (b<32768 ? 1 : -1)*(exp ? 1+sig/1024 : sig/1024)*2**(Math.max(exp,1)-15)
  }
  const w=arr(600000)
  for(let i=0;i<w.length;i++) w[i] = table[binary.readUInt16LE(2*i)]
  return w
}

class HimePiyo {
  constructor(weights,lex,chars) {
    this.lex = new Map(Object.entries(lex))
    this.chars = points(chars)
    let o=0
    const part = size => weights.subarray(o,o+=size)
    this.Q=part(Input*Dim)
    this.C=part((Vocab+1)*Emb)
    this.W=part((Dim+History*Emb)*Hidden)
    this.b=part(Hidden)
    this.baseA=part(Hidden*Vocab)
    this.baseC=part(Vocab)
    if(o!==weights.length || this.chars.length!==Vocab) throw Error('モデルの大きさが合いません。')
    this.reset()
  }
  reset() {
    this.A=this.baseA.slice()
    this.c=this.baseC.slice()
  }
  encode(s) {
    const cs=points(normalize(s))
    if(!cs.length) throw Error('ことばを入れてください。')
    const x=arr(Input), q=arr(Dim)
    for(let n=1;n<=3;n++) for(let i=0;i+n<=cs.length;i++) {
      const item=this.lex.get(cs.slice(i,i+n).join(''))
      if(item) x[item[0]]+=item[1]
      else if(n===1) x[(cs[i].codePointAt(0)*131+17)%Input]+=1.5
    }
    let sq=0
    for(const a of x) sq+=a*a
    const scale=Math.sqrt(sq)
    for(let i=0;i<Input;i++) if(x[i]) {
      const v=x[i]/scale
      for(let j=0;j<Dim;j++) q[j]+=v*this.Q[i*Dim+j]
    }
    return q
  }
  history() { return Array(History-1).fill(0).concat(Vocab) }
  hidden(q,ctx) {
    const x=arr(Dim+History*Emb), h=this.b.slice()
    x.set(q)
    for(let i=0;i<History;i++){
      const o=ctx[i]*Emb
      x.set(this.C.subarray(o,o+Emb),Dim+Emb*i)
    }
    const w=this.W
    for(let i=0;i<x.length;i++){
      const k=i*Hidden, a=x[i]
      for(let j=0;j<Hidden;j++) h[j]+=a*w[k+j]
    }
    for(let j=0;j<Hidden;j++) h[j]=Math.tanh(h[j])
    return h
  }
  scores(h) {
    const a=this.A, z=this.c.slice()
    for(let i=0;i<Hidden;i++){
      const k=i*Vocab, value=h[i]
      for(let j=0;j<Vocab;j++) z[j]+=value*a[k+j]
    }
    return z
  }
  best(z,skip=-1) {
    let j=skip===0 ? 1:0
    for(let k=0;k<Vocab;k++) if(k!==skip && z[k]>z[j]) j=k
    return j
  }
  reply(s) {
    const q=this.encode(s), ctx=this.history()
    let out=''
    for(let i=0;i<32;i++){
      const token=this.best(this.scores(this.hidden(q,ctx)))
      if(!token) break
      out+=this.chars[token]
      ctx.shift(); ctx.push(token)
    }
    return out
  }
  // Multiclass passive-aggressive updates to A and c, including the EOS target.
  fit(pairs) {
    this.reset()
    if(!pairs.length) return
    const tokens=[]
    for(const [s,text] of pairs){
      const q=this.encode(s), ctx=this.history()
      for(const ch of points(text).concat(this.chars[0])){
        const y=this.chars.indexOf(ch), h=this.hidden(q,ctx)
        let sq=1
        for(const v of h) sq+=v*v
        tokens.push({h,y,sq})
        ctx.shift();ctx.push(y)
      }
    }
    for(let t=0;t<32;t++){
      let changes=0
      for(const {h,y,sq} of tokens){
        const z=this.scores(h), j=this.best(z,y)
        const loss=3-z[y]+z[j]
        if(loss<=0.02) continue
        const step=loss/(2*sq)
        for(let i=0;i<Hidden;i++){
          const delta=step*h[i]
          this.A[i*Vocab+y]+=delta
          this.A[i*Vocab+j]-=delta
        }
        this.c[y]+=step;this.c[j]-=step
        changes++
      }
      if(!changes) break
    }
  }
}

import {readFileSync} from 'node:fs';
import {parentPort, workerData} from 'node:worker_threads';
import {chars,lex} from './resident-himepiyo-data.mjs';

// Replay a small, ordered lesson set instead of trusting serialized user weights.
export function restore(pairs) {
  const model = new HimePiyo(unpack(readFileSync(new URL('./himepiyo.bin', import.meta.url))),lex,chars);
  model.fit(pairs);
  if (pairs.some(([q,a])=>model.reply(q)!==a))
    throw Error('教えたことばを両立できません。 / Conflicting lessons.');
  return model;
}

if (workerData?.kind === 'himepiyo') {
  const model=restore(workerData.pairs);
  parentPort.postMessage(workerData.prompt ? model.reply(workerData.prompt) : true);
}
