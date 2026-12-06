import test from 'node:test';
import assert from 'node:assert/strict';
import {historyEntries,parseConversationLink,matchesConversationLink,messageAnchor,quoteText,findAnchoredMessage,districtResidentChat} from '../public/conversation-history.js';

const source={id:'original/1',title:'Review',project:{id:'repo-a'},migration:{sourceThreadId:'source-1'},messages:[
  {id:'m:1',role:'user',text:'Private setup notes'},
  {id:'m/2(3)',role:'assistant',text:'Ready for review.\nOnly share the second line.',createdAt:12345}]};
const other={id:'other',title:'Review',projectContextId:'repo-b',createdAt:23456,messages:[]};
const projects=[{id:'repo-a',name:'Hiking'},{id:'repo-b',name:'Rail'}];

test('recent history retains empty chats, distinguishes same titles and filters by project and source thread',()=>{
  assert.deepEqual(historyEntries([source,other],{projects}).map(entry=>[entry.id,entry.projectName,entry.messageCount]),[['other','Rail',0],['original/1','Hiking',2]]);
  assert.deepEqual(historyEntries([source,other],{projects,projectId:'repo-a',query:'hiking review'}).map(entry=>entry.id),[source.id]);
  assert.equal(historyEntries([other],{projects,links:{other:'repo-a'}})[0].projectName,'Hiking');
  assert.equal(districtResidentChat(other,{other:'repo-a'}).project.id,'repo-a');
  assert.equal(districtResidentChat(source,{[source.id]:'repo-b'}),source);
  assert.deepEqual(historyEntries([source,other],{projects,query:'codex://threads/source-1'}).map(entry=>entry.id),[source.id]);
});

test('a citation contains only the selected passage and routes to its exact local message',()=>{
  const selected=source.messages[1],quoted=quoteText(source,selected,1,'Only share the second line.','Source · Review [A]');
  assert.ok(!quoted.includes('Private setup notes'));assert.ok(!quoted.includes('Ready for review.'));
  const [,url]=quoted.match(/\]\(([^)]+)\)\n>/);
  const reference=parseConversationLink(url);
  assert.deepEqual(reference,{kind:'local',id:source.id,message:selected.id});
  assert.ok(matchesConversationLink(source,reference));assert.ok(!matchesConversationLink(other,reference));
  assert.equal(findAnchoredMessage(source,reference.message).message,selected);
  assert.equal(quoteText(source,selected,1,'Other conversation text','Review'),'');
  assert.ok(quoteText(source,{...selected,text:'First\r\nSecond'},1,'First\nSecond','Review').endsWith('> First\n> Second'));
});

test('only local conversation links and supported Codex routes resolve; a changed legacy record has no matching anchor',()=>{
  for(const bad of ['codex://threads/user/extra','a2acraft://conversation/c?callback=http://example.org','codex://threads/1?message=a','codex://threads/%00','a2acraft://conversation/%zz','https://example.org/'])assert.equal(parseConversationLink(bad),null);
  const legacy={id:'old',messages:[{role:'user',text:'Before'}]};
  const anchor=messageAnchor(legacy.messages[0],0);
  assert.equal(findAnchoredMessage(legacy,anchor).domId,'old:0:user');
  legacy.messages[0].text='Replaced';
  assert.equal(findAnchoredMessage(legacy,anchor),null);
});
