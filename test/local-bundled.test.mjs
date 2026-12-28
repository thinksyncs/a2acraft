import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {ChildProcess} from 'node:child_process';
import {mkdtemp,mkdir,open,readFile,rm,symlink,truncate,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';

// macOS CI builds the app before running npm test. Exercise that actual runtime
// when present, including cancellation and recall, rather than skipping in source.
const packaged = new URL('../src-tauri/target/release/bundle/macos/A2ACraft.app/Contents/Resources/backend/',import.meta.url);
const built = process.platform==='darwin' && process.arch==='arm64' && existsSync(packaged);
const {bundledModelAvailable,completeBundledChat}=await import(
 built ? new URL('local-bundled.mjs',packaged) : new URL('../local-bundled.mjs',import.meta.url)
);

test('bundled completion rejects malformed roles and cancellation before starting the model',async()=>{
 await assert.rejects(completeBundledChat({messages:[{role:'tool',content:'test'},{role:'user',content:'hello'}]}),/形式/);
 await assert.rejects(completeBundledChat({messages:[{role:'user',content:'x'.repeat(17000)}]}),/形式/);
 await assert.rejects(completeBundledChat({messages:[],signal:AbortSignal.abort()}),/停止/);
});

// Run in staging and distribution acceptance wherever the pinned artifacts
// have been prepared. Ordinary source checkouts need no model or download.
test('bundled engine recalls a synthetic turn and releases the process after cancellation',
 {skip:!built&&!await bundledModelAvailable(),timeout:120000},async t=>{
  assert.ok(await bundledModelAvailable(),'the built application must include a usable model runtime');
  const controller=new AbortController();
  // Start the cancellation timer only once the real process has spawned.
  // Hashing the model can itself take longer than the old 250 ms delay.
  let timer;
  const spawn=ChildProcess.prototype.spawn;
  const hook=t.mock.method(ChildProcess.prototype,'spawn',function(...args){
   this.once('spawn',()=>{timer=setTimeout(()=>controller.abort(),250);});
   return spawn.apply(this,args);
  });
  try{
   const generating=completeBundledChat({messages:[{role:'user',content:'Write a long story.'}],signal:controller.signal});
   await assert.rejects(generating,/停止/);
   assert.ok(timer);
  }finally{clearTimeout(timer);hook.mock.restore();}
  const reply=await completeBundledChat({messages:[
   {role:'system',content:'Answer using the requested word only.'},
   {role:'user',content:'The codeword is ORCHID.'},
   {role:'assistant',content:'I will remember ORCHID.'},
   {role:'user',content:'What is the codeword? Reply with only the word.'}
  ]});
  assert.match(reply,/ORCHID/i);
  assert.doesNotMatch(reply,/<\|im_start\|>|\[end of text\]/);
 });

const source=await readFile(new URL('../local-bundled.mjs',import.meta.url),'utf8');
const build=await readFile(new URL('../scripts/prepare-local-model.py',import.meta.url),'utf8');
const modelPin=build.match(/^MODEL = "([0-9a-f]{64})"$/m)?.[1];

test('BM-01 build and runtime agree on the model digest and size ceiling',()=>{
 assert.ok(modelPin);
 assert.equal(source.match(/const modelSHA256='([0-9a-f]{64})'/)?.[1],modelPin);
 const limit=build.match(/download\(REGISTRY \+ MODEL, MODEL, ([0-9_]+)\)/)?.[1];
 assert.ok(limit);
 assert.equal(source.match(/const maxModelBytes=([0-9_]+);/)?.[1],limit);
});

// In an isolated module copy only, substitute a small synthetic pin and make
// the macOS-only code reachable on Unix CI. No configuration hook in the app.
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'model-check-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const dir=join(root,'runtime','local-ai'),file=join(dir,'model.gguf'),entry=join(root,'local-bundled.mjs');
 const good=Buffer.alloc(1024*1024+17,65),bad=Buffer.from(good);
 bad[bad.length-1]=66;
 const pin=createHash('sha256').update(good).digest('hex');
 await mkdir(dir,{recursive:true});
 await writeFile(entry,source.replace(modelPin,pin)
   .replace("if(process.platform!=='darwin'||process.arch!=='arm64')return false;",''));
 await writeFile(file,good);
 await writeFile(join(dir,'expected'),good);
 await writeFile(join(dir,'replacement'),bad);
 // Swap the directory entry after spawn, before consuming the -m argument.
 // The model's bytes must still come from the verified open file.
 await writeFile(join(dir,'llama-completion'),`#!/bin/sh
set -eu
printf x >> starts
/bin/cat > /dev/null
while [ "$1" != "-m" ]; do shift; done
/bin/mv -f replacement model.gguf
/usr/bin/cmp -s "$2" expected
printf 'verified'
`,{mode:0o755});
 const {completeBundledChat:run}=await import(pathToFileURL(entry).href);
 const generate=signal=>run({messages:[{role:'user',content:'hello'}],signal});
 return {dir,file,generate,good,bad,starts:join(dir,'starts')};
}

test('BM-01/03 reject any other bytes before starting the child and never reopen the model path',
 {skip:process.platform==='win32'},async t=>{
 const {dir,file,generate,good,bad,starts}=await fixture(t);
 await writeFile(file,bad);
 await assert.rejects(generate(),/内蔵モデルを確認/);
 await truncate(file,398_000_001);
 await assert.rejects(generate(),/内蔵モデルを確認/);
 await truncate(file,0);
 await assert.rejects(generate(),/同梱/);
 await rm(file);
 await symlink(join(dir,'expected'),file);
 await assert.rejects(generate(),/同梱/);
 assert.equal(existsSync(starts),false);
 await rm(file);
 await writeFile(file,good);
 assert.equal(await generate(),'verified');
 // Same path and size, different last byte. A previous success cannot authorize it.
 await assert.rejects(generate(),/内蔵モデルを確認/);
 assert.equal(await readFile(starts,'utf8'),'x');
});

test('BM-02 cancellation during hashing closes the file and releases the generation slot',
 {skip:process.platform==='win32'},async t=>{
 const {file,generate,starts}=await fixture(t);
 const control=new AbortController();
 const sample=await open(file,'r'),proto=Object.getPrototypeOf(sample),read=proto.read;
 await sample.close();
 let checking;
 const hook=t.mock.method(proto,'read',async function(...args){
  const result=await read.apply(this,args);
  checking=this;
  control.abort();
  return result;
 });
 try{await assert.rejects(generate(control.signal),/停止/);}finally{hook.mock.restore();}
 assert.equal(checking.fd,-1);
 assert.equal(existsSync(starts),false);
 assert.equal(await generate(),'verified');
});
