import test from 'node:test';
import assert from 'node:assert/strict';
import {createVillageDrafts, draftPreview} from '../public/village-drafts.js';
import {conversationCaptions} from '../public/conversation-resume.js';
import {recoverSendDrafts, requestForSend} from '../public/send-delivery.js';

test('the draft picker shows one line and truncates long text without splitting a Unicode code point',()=>{
  assert.equal(draftPreview('  First\n\tsecond  '),'First second');
  assert.equal(draftPreview('🌱'.repeat(80)),'🌱'.repeat(80));
  assert.equal(draftPreview('🌱'.repeat(81)),'🌱'.repeat(80)+'…');
});

test('two roles can write to the same recipient without disclosing another account’s draft',()=>{
  const shelf=createVillageDrafts();
  const first={owner:'local-profile',actorId:'a',squadId:'protagonist'};
  const second={...first,actorId:'b',squadId:'resident:b'};
  const other={...first,owner:'other@example.com'};
  shelf.forRole(first).friend='one';shelf.forRole(second).friend='two';shelf.forRole(other).friend='private';
  const restored=createVillageDrafts(JSON.parse(JSON.stringify(shelf.entries())));
  assert.deepEqual(restored.entries(first.owner).map(row=>row.text),['one','two']);
  restored.forRole(first).friend='';
  assert.equal(restored.forRole(second).friend,'two');
  assert.equal(restored.entries(other.owner)[0].text,'private');
});

test('delayed delivery and recovery for one author leave another author’s request identity intact',()=>{
  const shelf=createVillageDrafts(),first={owner:'same',actorId:'a',squadId:'protagonist'},second={...first,actorId:'b'};
  const firstRequests=shelf.requestsForRole(first),secondRequests=shelf.requestsForRole(second);
  requestForSend(firstRequests,'friend',{text:'first',draftRole:first},()=> 'request-a');
  requestForSend(secondRequests,'friend',{text:'second',draftRole:second},()=> 'request-b');
  const reloaded=createVillageDrafts();reloaded.mergeRequests(shelf.pendingEntries());
  const chats=[{id:'friend',messages:[{role:'user',delivery:{requestId:'request-b'}}]}];
  for(const role of [first,second])recoverSendDrafts(reloaded.requestsForRole(role),chats,reloaded.forRole(role));
  assert.equal(reloaded.forRole(first).friend,'first');
  assert.equal(reloaded.requestsForRole(first).friend.requestId,'request-a');
  assert.equal(reloaded.forRole(second).friend,undefined);
  assert.equal(reloaded.requestsForRole(second).friend,undefined);
});

test('the caption combines the person and topic and distinguishes identical histories and empty conversations',()=>{
  const chats=[
    {id:'a',title:'A trail',messages:[{text:'North'}]},
    {id:'b',title:'A trail',messages:[{text:'South'}]},
    {id:'c',title:'A trail',messages:[]},
    {id:'d',title:'A trail',messages:[]}
  ];
  const labels=conversationCaptions(chats,()=> 'Keith');
  assert.equal(labels.get('a'),'Keith · A trail · North');
  assert.equal(labels.get('b'),'Keith · A trail · South');
  assert.equal(new Set(labels.values()).size,4);
});

test('recovering a rejected turn retains the exact unsent whitespace',()=>{
  const records={friend:{requestId:'failed',fingerprint:JSON.stringify({text:'a note',draftWhitespace:['  ','\n']})}};
  const drafts={};recoverSendDrafts(records,[{id:'friend',messages:[]}],drafts);
  assert.equal(drafts.friend,'  a note\n');
});
