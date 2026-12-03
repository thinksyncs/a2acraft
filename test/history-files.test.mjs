import test from 'node:test';
import assert from 'node:assert/strict';
import {rolloutSessions} from '../public/history-files.js';
import {parseCodexRollout} from '../codex-history.mjs';

const meta=id=>JSON.stringify({type:'session_meta',payload:{id,base_instructions:'private scaffold',cwd:'/fixture/old'}});
const turn=text=>JSON.stringify({type:'event_msg',payload:{type:'user_message',message:text}});
const blob=rows=>new Blob([rows.join('\r\n')]);

test('imports arbitrarily many bounded sessions and keeps original order across byte chunks',async()=>{
 const rows=Array.from({length:61},(_,i)=>[meta('id-'+i),turn('会話'+i+('地'.repeat(1500)))]).flat();
 const ids=[];
 for await(const {text,error} of rolloutSessions(blob(rows))){
  assert.ifError(error);assert.doesNotMatch(text,/private scaffold|fixture\/old/);
  const chat=parseCodexRollout(text);assert.equal(chat.messages[0].text,'会話'+ids.length+('地'.repeat(1500)));
  ids.push(chat.sourceThreadId);
 }
 assert.equal(ids.length,61);
});

test('skips an entire malformed or excessive session and resumes at the next session',async()=>{
 const input=blob([meta('bad'),turn('partial'), 'malformed', meta('huge'), 'x'.repeat(16*1024*1024+1),
  meta('good'),turn('ordinary text'),JSON.stringify({type:'response_item',payload:{type:'function_call_output',output:'PRIVATE TOOL DATA'}})]);
 const result=[];for await(const item of rolloutSessions(input))result.push(item);
 assert.equal(result.length,3);assert.ok(result[0].error);assert.ok(result[1].error);
 assert.doesNotMatch(result[2].text,/PRIVATE TOOL DATA/);assert.equal(parseCodexRollout(result[2].text).messages[0].text,'ordinary text');
});
