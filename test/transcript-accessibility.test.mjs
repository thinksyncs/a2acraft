import {chatText, chatError, messageAuthorLabel, messageCount} from '../public/i18n-chat.js';
import {getLocale, setLocale} from '../public/i18n.js';
import {setWorldLabel} from '../public/i18n-world.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {mapTranscriptText} from '../public/world-dialogue.js';

const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
const start=source.indexOf('function streamingMessage(chat) {');
const end=source.indexOf('\nfunction queueConversationRender()',start);
assert.ok(start>=0&&end>start);

function fixture(){
  const document={activeElement:null};
  class Element {
    constructor(){
      this.attributes=new Map();this.fields=new Map();this.children=[];this.dataset={};
      this.classList={toggle(){},remove(){}};this.textContent='';
      this.scrollTop=1200;this.scrollHeight=20000;this.clientHeight=400;
    }
    setAttribute(name,value){this.attributes.set(name,String(value));}
    querySelector(selector){
      if(selector==='.empty')return this.children.find(child=>child.className==='empty')||null;
      if(selector==='#chat-try-sample')return this.children.find(child=>child.id==='chat-try-sample')||null;
      if(['.run-progress','.party-message-label'].includes(selector))return null;
      if(!this.fields.has(selector))this.fields.set(selector,new Element());
      return this.fields.get(selector);
    }
    append(node){this.insertBefore(node,null);}
    prepend(node){this.insertBefore(node,this.children[0]);}
    insertBefore(node,next){
      node.remove();node.parent=this;
      const index=this.children.indexOf(next);
      this.children.splice(index<0?this.children.length:index,0,node);
    }
    remove(){
      if(this.parent){const list=this.parent.children,index=list.indexOf(this);if(index>=0)list.splice(index,1);}
      this.parent=null;
    }
    addEventListener(){}
    focus(){document.activeElement=this;}
  }
  document.createElement=()=>new Element();
  const element=new Element(),list=element.querySelector('.messages');
  const panel={element,messages:new Map()};
  const context=vm.createContext({chatText, getLocale, chatError, messageAuthorLabel, messageCount, document,state:{executionMode:'online'},panels:new Map([['imported',panel]]),
    selected:'imported',demo:false,subagentSample:false,activeEncounter:null,chats:[],setWorldLabel,
    active:chat=>['starting','running','stopping'].includes(chat.status),
    statusLabels:{failed:'エラー',completed:'完了'},
    mapTranscriptText, attachments:{renderMessage(el,files){el.files=files;}},equipment:{renderMessage(){},renderPane(){}},party:{renderPane(){}},renderAgentDelegation(){},
    renderMessageMarkdown(element,source){element.textContent=source;},
    desktop:null,toast(){},
    createPanel(){throw Error('The existing transcript must be retained');}});
  const providerStart=source.indexOf('function replyMode(');
  const providerEnd=source.indexOf('const localChat=',providerStart);
  assert.ok(providerStart>=0&&providerEnd>providerStart);
  vm.runInContext(source.slice(providerStart,providerEnd)+source.slice(start,end),context);
  return {context,document,element,list,panel};
}

test('the first empty local chat offers the sample without taking focus or adding it to populated chats',()=>{
  const f=fixture(),chat={id:'imported',title:'Starter',status:'idle',messages:[]},visits=[];
  f.context.state.executionMode='local';f.context.chats=[chat];f.context.openVillageSample=from=>visits.push(from);
  const composer=f.document.createElement();composer.focus();
  const sample=()=>f.list.querySelector('.empty')?.querySelector('#chat-try-sample');
  f.context.updatePanel(chat,0);
  const first=sample();assert.ok(first);first.onclick();assert.deepEqual(visits,['chat']);
  assert.equal(f.document.activeElement,composer);
  f.context.updatePanel(chat,0);assert.equal(sample(),first);
  f.context.chats.push({id:'second'});f.context.updatePanel(chat,0);assert.equal(sample(),null);
  f.context.chats.pop();f.context.demo=true;f.context.updatePanel(chat,0);assert.equal(sample(),null);
  f.context.demo=false;chat.messages.push({id:'own',role:'user',text:'Personal project'});
  f.context.updatePanel(chat,0);assert.equal(f.list.querySelector('.empty'),null);
});

test('a long imported transcript stays keyboard-addressable through an error and a later response',()=>{
  const f=fixture(),chat={id:'imported',title:'Imported development',status:'failed',error:'Quota stopped',
    migration:{method:'rollout'},messages:Array.from({length:523},(_,index)=>({
      id:'message-'+index,role:index%2?'assistant':'user',text:'Saved message '+index}))};
  f.context.updatePanel(chat,0);
  assert.equal(f.list.tabIndex,0);
  assert.equal(f.list.attributes.get('role'),'region');
  assert.equal(f.list.attributes.get('aria-label'),'Imported developmentの会話履歴');
  assert.equal(f.list.attributes.has('aria-live'),false,'Importing a long history must not announce every message');
  assert.equal(f.list.children.length,523);
  assert.equal(f.list.children[522].querySelector('.msg-text').textContent,'Saved message 522');
  assert.equal(f.element.querySelector('.panel-error').hidden,false);

  f.list.focus();
  chat.title='Continued development';chat.status='completed';chat.error=null;
  chat.messages.push({id:'live-response',role:'assistant',text:'The new response'});
  f.context.updatePanel(chat,0);
  assert.equal(f.document.activeElement,f.list,'Rendering must preserve focus in the history region');
  assert.equal(f.element.querySelector('.messages'),f.list);
  assert.equal(f.list.scrollTop,1200,'Reading older messages must not jump to the latest response');
  assert.equal(f.list.attributes.get('aria-label'),'Continued developmentの会話履歴');
  assert.equal(f.list.attributes.has('aria-live'),false);
  assert.equal(f.list.children.length,524);
  assert.equal(f.list.children[523].querySelector('.msg-text').textContent,'The new response');
  assert.equal(f.element.querySelector('.panel-error').hidden,true);
});

test('resident chat shows visible text in order and restores the original transcript outside the encounter',()=>{
  const f=fixture(), wrapper='<external_codex_apps_selected_page_part_1_of_1>Companion Page snapshot\n{"page_id":null}\n</external_codex_apps_selected_page_part_1_of_1>';
  const example='\x60\x60\x60xml\n'+wrapper+'\n\x60\x60\x60';
  const chat={id:'imported',title:'橋の修復',status:'running',messages:[
    {id:'mixed',role:'user',text:wrapper+'\n橋を直したい。'},
    {id:'internal',role:'user',text:wrapper},
    {id:'example',role:'assistant',text:example},
    {id:'file',role:'user',text:wrapper,attachments:[{name:'bridge.png'}]},
    {id:'stream',role:'assistant',text:''},
  ]};
  const original=structuredClone(chat.messages);
  const order=()=>f.list.children.map(el=>el.dataset.message).filter(Boolean);
  const body=id=>f.panel.messages.get(id).querySelector('.msg-text').textContent;
  f.context.updatePanel(chat,0);
  f.context.activeEncounter={conversationId:chat.id,name:'リナ'};
  f.context.updatePanel(chat,0);
  assert.deepEqual(order(),['mixed','example','file','stream']);
  assert.equal(body('mixed'),'橋を直したい。');
  assert.equal(body('example'),example);
  assert.equal(body('file'),'');
  assert.deepEqual(f.panel.messages.get('file').querySelector('.message-attachments').files,[{name:'bridge.png'}]);
  assert.equal(f.panel.messages.get('stream').querySelector('.streaming-caret').hidden,false);
  assert.match(f.element.querySelector('.panel-count').textContent,/4件/);
  f.context.activeEncounter=null;
  f.context.updatePanel(chat,0);
  assert.deepEqual(order(),['mixed','internal','example','file','stream']);
  assert.equal(body('mixed'),original[0].text);
  assert.equal(body('internal'),wrapper);
  assert.deepEqual(chat.messages,original);
});

test('switching language updates the existing pane and preserves the title, chat text and reading position', async t => {
  const saved=getLocale();t.after(()=>setLocale(saved));
  const f=fixture();
  const chat={id:'imported',title:'会話',status:'completed',messages:[
    {id:'user',role:'user',text:'会話'},
    {id:'reply',role:'assistant',text:'ファイル作業'}
  ]};
  const original=structuredClone(chat);
  await setLocale('en');
  f.context.updatePanel(chat,0);
  assert.equal(f.element.querySelector('.panel-index').textContent,'Chat 1');
  assert.equal(f.list.attributes.get('aria-label'),'Conversation history for 会話');
  assert.equal(f.element.querySelector('.panel-title').textContent,'会話');
  assert.equal(f.panel.messages.get('reply').querySelector('.msg-text').textContent,'ファイル作業');
  assert.equal(f.panel.messages.get('user').querySelector('.msg-text').textContent,'会話');
  await setLocale('ja');
  f.context.updatePanel(chat,0);
  assert.equal(f.list.attributes.get('aria-label'),'会話の会話履歴');
  assert.deepEqual(chat,original);
  assert.equal(f.list.scrollTop,1200);
});

test('mixed imported, cloud and on-device replies retain individual author labels when switching mode or language', async t => {
  const saved=getLocale();t.after(()=>setLocale(saved));
  const f=fixture(),chat={id:'imported',title:'Mixed chat',status:'completed',migration:{method:'rollout'},
    model:'cloud-model',localModel:'device-model',messages:[
      {id:'user',role:'user',text:'fixture'},
      {id:'import',role:'assistant',text:'previous Codex reply'},
      {id:'new',role:'assistant',text:'orchid',origin:'local-ai',provider:'bundled'},
      {id:'legacy',role:'assistant',text:'old local reply',provider:'ollama'},
      {id:'cloud',role:'assistant',text:'later Codex reply'}
    ]};
  const labels=()=>chat.messages.map(({id})=>f.panel.messages.get(id).querySelector('.msg-label b').textContent);
  await setLocale('ja');f.context.state.executionMode='local';f.context.updatePanel(chat,0);
  assert.deepEqual(labels(),['YOU','CODEX','端末内AI','端末内AI','CODEX']);
  assert.equal(f.element.querySelector('.panel-model').textContent,'device-model');
  assert.match(f.element.querySelector('.panel-count').textContent,/端末内AI/);
  await setLocale('en');f.context.state.executionMode='online';f.context.activeEncounter={conversationId:chat.id,name:'Lina'};
  f.context.updatePanel(chat,0);
  assert.deepEqual(labels(),['YOU','Lina · Codex','On-device AI','On-device AI','Lina · Codex']);
  assert.equal(f.panel.messages.get('new').querySelector('.msg-text').textContent,'orchid');
  assert.equal(f.element.querySelector('.panel-model').textContent,'cloud-model');
});
