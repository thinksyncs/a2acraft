import assert from 'node:assert/strict';
import test from 'node:test';
import {bundledModelAvailable,completeBundledChat} from '../local-bundled.mjs';

test('bundled completion rejects malformed roles and cancellation before starting the model',async()=>{
 await assert.rejects(completeBundledChat({messages:[{role:'tool',content:'test'},{role:'user',content:'hello'}]}),/形式/);
 await assert.rejects(completeBundledChat({messages:[{role:'user',content:'x'.repeat(17000)}]}),/形式/);
 await assert.rejects(completeBundledChat({messages:[],signal:AbortSignal.abort()}),/停止/);
});

// Run in staging and distribution acceptance wherever the pinned artifacts
// have been prepared. Ordinary source checkouts need no model or download.
test('bundled engine recalls a synthetic turn and releases the process after cancellation',
 {skip:!await bundledModelAvailable(),timeout:120000},async()=>{
  const controller=new AbortController();
  const generating=completeBundledChat({messages:[{role:'user',content:'Write a long story.'}],signal:controller.signal});
  const timer=setTimeout(()=>controller.abort(),250);
  try{await assert.rejects(generating,/停止/);}finally{clearTimeout(timer);}
  const reply=await completeBundledChat({messages:[
   {role:'system',content:'Answer using the requested word only.'},
   {role:'user',content:'The codeword is ORCHID.'},
   {role:'assistant',content:'I will remember ORCHID.'},
   {role:'user',content:'What is the codeword? Reply with only the word.'}
  ]});
  assert.match(reply,/ORCHID/i);
  assert.doesNotMatch(reply,/<\|im_start\|>|\[end of text\]/);
 });
