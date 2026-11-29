import test from 'node:test';
import assert from 'node:assert/strict';
import {createUiStateWriter} from '../desktop/ui-state-writer.mjs';
import {validateUiState} from '../desktop/ui-state-schema.mjs';

const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('desktop writer retries a rejected snapshot without losing later state',async()=>{
  let state='latest',count=0;const writes=[];
  const writer=createUiStateWriter(async snapshot=>{writes.push(snapshot);if(++count===1)throw Error('Disk full');});
  await assert.rejects(writer.save('earlier'),/Disk full/);
  await writer.flush(()=>state);
  assert.deepEqual(writes,['earlier','latest']);
  await writer.flush(()=>state);assert.equal(writes.length,2);
});

test('desktop close flush drains edits received during an atomic write in order',async()=>{
  const first=deferred(),writes=[];let state='first';
  const writer=createUiStateWriter(async snapshot=>{writes.push(snapshot);if(writes.length===1)await first.promise;});
  const pending=writer.flush(()=>state);await tick();
  state='latest';first.resolve();await pending;
  assert.deepEqual(writes,['first','latest']);
});

test('Persistent UI state accepts only bounded drafts and known preferences', () => {
  assert.deepEqual(validateUiState({ drafts: { 'conversation-1': '下書き' }, selected: 'conversation-1', layout: 2, motion: 'reduced', unexpected: '/private/file' }), { drafts: { 'conversation-1': '下書き' }, sendRequests: {}, selected: 'conversation-1', layout: 2, motion: 'reduced' });
  for (const value of [
    { drafts: {}, selected: null, layout: 3 },
    { drafts: { test: 'x'.repeat(65537) }, selected: 'test', layout: 4 },
    { drafts: {}, selected: '../../file', layout: 1 },
    { drafts: {}, selected: null, layout: 1, motion: 'unsafe' },
    { drafts: JSON.parse('{"__proto__":"x"}'), selected: null, layout: 4 }
  ]) assert.throws(() => validateUiState(value));
});

const validState=()=>({drafts:{chat:'draft'},sendRequests:{chat:{requestId:'123-request',fingerprint:'{"text":"draft"}'}},selected:'chat',layout:1,motion:'system'});

test('desktop state retains pending send identity across serialization and accepts older saved drafts',()=>{
  const value=validState();value.sendRequests.chat.restoredDraft='draft';assert.deepEqual(validateUiState(JSON.parse(JSON.stringify(value))),value);
  delete value.sendRequests;assert.deepEqual(validateUiState(value).sendRequests,{});
});

test('pending send state rejects oversized or malformed entries and shares the aggregate storage bound',()=>{
  for(const request of [null,[],{requestId:'bad request',fingerprint:'ok'},{requestId:'ok',fingerprint:'x'.repeat(70001)},{requestId:'ok',fingerprint:'ok',restoredDraft:'x'.repeat(65537)}]){
    const state=validState();state.sendRequests.chat=request;assert.throws(()=>validateUiState(state),/Invalid (pending send|recovered draft)/);
  }
  const state=validState();state.sendRequests=Object.fromEntries(Array.from({length:129},(_,i)=>['chat'+i,{requestId:'ok',fingerprint:'ok'}]));
  assert.throws(()=>validateUiState(state),/Too many/);
  state.sendRequests=Object.fromEntries(Array.from({length:16},(_,i)=>['chat'+i,{requestId:'ok',fingerprint:'x'.repeat(70000)}]));
  assert.throws(()=>validateUiState(state),/1 MB/);
  state.sendRequests=JSON.parse('{"__proto__":{"requestId":"ok","fingerprint":"ok"}}');
  assert.throws(()=>validateUiState(state),/Invalid pending send/);
});
