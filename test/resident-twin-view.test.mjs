import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {messageAuthorLabel} from '../public/i18n-chat.js';
import {getLocale,setLocale} from '../public/i18n.js';
import {initResidentTwin,renderTwinOrigin,twinWorkStatus} from '../public/resident-twin.js';
import {initBirthNotice} from '../public/birth-notice.js';

const shell = await readFile(new URL('../public/index.html',import.meta.url),'utf8');
const ids = [...shell.matchAll(/id="(resident-twin-[\w-]+)"/g)].map(match => match[1]);

class Control extends EventTarget {
  constructor(tag) {
    super(); this.tagName=tag.toUpperCase(); this.children=[]; this.attributes={};
    this.dataset={}; this.value=''; this.textContent=''; this.open=false;
  }
  set innerHTML(_) { throw new Error('User-controlled data must stay text'); }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children=items; }
  focus() { document.activeElement=this; }
  showModal() {this.open=true;}
  close() {this.open=false;}
  setAttribute(key,value) {this.attributes[key]=value;}
  querySelector(tag) {
    for(const child of this.children) {
      if (child.tagName === tag.toUpperCase()) return child;
      const nested = child.querySelector(tag);
      if (nested) return nested;
    }
  }
}

const child={
  id:'child',title:'Rounding review',
  residentTwin:{key:'key',createdAt:1,topic:'rounding',method:'local-excerpts',sources:[
    {id:'a',name:'<Nova>',messageId:'first'}, {id:'b',name:'Rio',messageId:'second'},
  ],question:'Which examples should we test?'},
  messages:[{role:'assistant',origin:'resident-twin',residentSpeaker:{id:'a',name:'<Nova>'},text:'Round each line.'},
    {role:'assistant',origin:'resident-twin',residentSpeaker:{id:'b',name:'Rio'},text:'Check refunds.'}],
};

async function fixture(t,initial={},options={}) {
  const previous = globalThis.document, controls = new Map(ids.map(id => [id,new Control('div')]));
  globalThis.document={createElement:tag=>new Control(tag),getElementById:id=>controls.get(id)};
  const language=getLocale(); await setLocale('en');
  const input=id=>controls.get('resident-twin-'+id), calls=[], opened=[];
  let config={enabled:false,sourceIds:[],revision:0,running:false,...initial};
  const chats=[{id:'a',characterName:'<Nova>',title:'Ledger',status:'completed'},
    {id:'b',characterName:'Rio',title:'Refunds',status:'running'},
    {id:'private',characterName:'Private',title:'Private',status:'idle'}];
  let completeRun;
  const ui=initResidentTwin({
    getChats:()=>chats,getState:()=>({residentTwin:config}),onOpenChat:id=>opened.push(id),onOpenHistory:()=>opened.push('history'),
    onState:s=>{config=s;}, ...options,
    api:async (route,body)=>{
      calls.push([route,body]);
      if(route==='resident-twin/run')return new Promise(resolve=>{completeRun=()=>resolve({state:config,chatId:'child'});});
      return {...config,...body,sourceMode:body.sourceMode||'selected',sourceIds:body.sourceMode==='automatic'?config.automaticSourceIds:body.sourceIds,running:false,revision:config.revision+1};
    },
  });
  t.after(async()=>{input('dialog').close();await setLocale(language);globalThis.document=previous;});
  return {ui,input,chats,calls,opened,config:()=>config,completeRun:()=>completeRun()};
}

function select(f,index,checked=true) {
  const box=f.input('sources').children[index].querySelector('input');
  box.checked=checked; box.dispatchEvent(new Event('change'));
}
function click(el) { assert.equal(Boolean(el.disabled||el.hidden),false);el.dispatchEvent(new Event('click')); }
const asText=el=>[el.textContent,...el.children.map(asText)].join(' ');

test('automatic participation reflects new regular chats until a user saves a different selection',async t=>{
  const f=await fixture(t,{enabled:true,sourceMode:'automatic',sourceIds:['a'],automaticSourceIds:['a']});
  f.ui.open();
  assert.equal(f.input('automatic').checked,true);
  assert.equal(f.input('save').hidden,true);
  assert.equal(f.input('run').hidden,true);
  assert.match(f.input('status').textContent,/Waiting/);
  f.config().sourceIds=['a','b'];f.config().automaticSourceIds=['a','b'];f.ui.render();
  assert.equal(f.input('run').hidden,false);
  assert.equal(f.input('sources').children[1].querySelector('input').checked,true);
  select(f,2);
  assert.equal(f.input('automatic').checked,false);click(f.input('save'));await setImmediate();
  assert.equal(f.config().sourceMode,'selected');assert.deepEqual(f.config().sourceIds,['a','b','private']);
  f.input('automatic').checked=true;f.input('automatic').dispatchEvent(new Event('change'));
  click(f.input('save'));await setImmediate();
  assert.equal(f.config().sourceMode,'automatic');assert.deepEqual(f.config().sourceIds,['a','b']);
  f.input('pause').focus();click(f.input('pause'));await setImmediate();assert.equal(f.config().enabled,false);
  assert.equal(document.activeElement,f.input('resume'));
  click(f.input('resume'));await setImmediate();assert.equal(document.activeElement,f.input('pause'));
  assert.equal(f.config().enabled,true);assert.equal(f.config().sourceMode,'automatic');
});

test('the map panel only saves explicitly chosen source chats and supports pausing during generation',async t=>{
  const f=await fixture(t); f.ui.open();
  f.chats[1].migration = {provider:'chatgpt'};
  f.ui.render();
  assert.match(asText(f.input('sources').children[1]), /Imported chat.*Running/);
  assert.equal(f.input('save').disabled,true);assert.equal(f.input('sources').children.length,3);
  assert.match(asText(f.input('sources')),/<Nova>/);
  select(f,0); assert.equal(f.input('save').disabled,true);
  f.input('query').value='ref';f.input('query').dispatchEvent(new Event('input'));
  select(f,0);assert.equal(f.input('save').disabled,false);
  click(f.input('save'));await setImmediate();
  assert.match(f.input('status').textContent,/Participants updated/);
  assert.deepEqual(f.calls[0],['resident-twin/configure',{enabled:true,sourceIds:['a','b'],locale:'en',revision:0}]);
  click(f.input('run')); assert.match(f.input('status').textContent,/Looking/);
  click(f.input('pause'));await setImmediate();f.completeRun();await setImmediate();
  assert.equal(f.config().enabled,false);assert.equal(f.input('run').hidden,true);
  assert.match(f.input('status').textContent,/paused/i);assert.deepEqual(f.opened,[]);
  click(f.input('resume'));await setImmediate();
  assert.equal(f.config().enabled,true);
  select(f,0,false);click(f.input('save'));await setImmediate();
  assert.deepEqual(f.config().sourceIds,['a']);assert.equal(f.config().enabled,false);
});

test('the growth goal is explicit and keeps its population and participation when paused or resumed', async t => {
  const auto = {enabled:true, sourceMode:'automatic', sourceIds:['a','b'], automaticSourceIds:['a','b']};
  const f = await fixture(t, {...auto, population:4, growthTarget:0});
  f.ui.open();
  assert.equal(f.calls.length, 0);
  assert.equal(f.input('grow').textContent, 'Grow to 100 residents');
  assert.equal(f.input('growth-progress').hidden, true);
  f.input('grow').focus(); click(f.input('grow')); await setImmediate();
  assert.deepEqual(f.calls[0], ['resident-twin/configure', {
    enabled:true, sourceMode:'automatic', sourceIds:[], growthTarget:100, locale:'en', revision:0,
  }]);
  assert.equal(document.activeElement, f.input('pause'));
  assert.equal(f.input('growth-progress').hidden, false);
  assert.equal(f.input('growth-progress').value, 4);
  f.config().population = 5; f.ui.render();
  assert.match(f.input('growth-count').textContent, /5 of 100/);
  click(f.input('pause')); await setImmediate();
  assert.equal(f.config().growthTarget, 100);
  assert.match(f.input('status').textContent, /growth is paused/i);
  click(f.input('resume')); await setImmediate();
  assert.equal(f.config().growthTarget, 100);
  f.config().population = 101; f.ui.render();
  assert.equal(f.input('growth-progress').value, 100);
  assert.match(f.input('growth-count').textContent, /101/);
  assert.match(f.input('status').textContent, /reached/);
  assert.equal(f.input('run').hidden, true);
  f.input('standard').focus(); click(f.input('standard')); await setImmediate();
  assert.equal(document.activeElement, f.input('grow'));
  assert.equal(f.config().growthTarget, 0);
  assert.equal(f.config().population, 101);
});

test('starting growth with a manual selection uses only the two chosen source chats', async t => {
  const f = await fixture(t, {growthTarget:0,population:3});
  f.ui.open();
  assert.equal(f.input('grow').disabled, true);
  select(f, 0); select(f, 1);
  assert.equal(f.input('grow').textContent, 'Grow to 100 with these chats');
  click(f.input('grow')); await setImmediate();
  assert.deepEqual(f.calls, [['resident-twin/configure', {
    enabled:true, sourceIds:['a','b'], growthTarget:100, locale:'en', revision:0,
  }]]);
});

test('sample dialogs offer an example and saved results while keeping setup out of the flow',async t=>{
  let exampleOpens=0;
  const visits=[];
  const f=await fixture(t,{growthTarget:100,population:30}, {demo:true,onOpenExample:()=>exampleOpens++,onVisitBirth:id=>visits.push(id)});
  f.ui.open();
  assert.equal(f.input('sample-note').hidden,false);
  assert.equal(f.input('settings').hidden,true);
  assert.equal(f.input('controls').hidden,true);
  assert.equal(f.input('growth').hidden,true);
  assert.equal(f.input('grow').disabled,true);
  assert.equal(f.input('sources').children.length,0);
  click(f.input('example'));assert.equal(exampleOpens,1);
  f.chats.push(child);f.ui.render();assert.equal(f.input('example').hidden,true);
  const links=f.input('results').children[0].querySelector('div').children;
  click(links[0]);assert.deepEqual(visits,['child']);
  f.ui.open();click(links[1]);assert.deepEqual(f.opened,['child']);
  assert.deepEqual(f.calls,[]);
});

test('saved discussions show the two participants, supporting topic and follow-up, linked to normal chat navigation',async t=>{
  const f=await fixture(t); f.chats.push(child);f.ui.open();
  const output=asText(f.input('results'));
  for(const part of ['Shared topic · rounding','<Nova>','Round each line.','Rio','Check refunds.','Which examples should we test?'])assert.ok(output.includes(part));
  assert.equal(f.input('sources').children.length,3);
  click(f.input('results').querySelector('button'));assert.deepEqual(f.opened,['child']);assert.equal(f.input('dialog').open,false);
  f.ui.open();click(f.input('sources').children[0].querySelector('button'));assert.deepEqual(f.opened,['child','a']);
  f.ui.open();click(f.input('import'));assert.deepEqual(f.opened,['child','a','history']);
  const notice=new Control('details');notice.append(new Control('summary'),new Control('p'));
  renderTwinOrigin(notice,child,id=>f.opened.push(id));
  const button=notice.querySelector('button');
  assert.match(button.textContent,/<Nova>/);click(button);
  assert.deepEqual(f.opened,['child','a','history','a']);
  assert.deepEqual(f.calls,[]);
});

test('labels distinguish source speakers, new replies and verified work states',async t=>{
  const language=getLocale();await setLocale('en');t.after(()=>setLocale(language));
  assert.equal(messageAuthorLabel(child.messages[0],null,false),'<Nova>');
  assert.equal(messageAuthorLabel({...child.messages[0],origin:'local-ai'},null,false),'On-device AI');
  assert.equal(messageAuthorLabel({...child.messages[0],role:'user'},null,false),'YOU');
  assert.equal(twinWorkStatus({id:'a',status:'completed'},{}),'Last run completed');
  assert.equal(twinWorkStatus({id:'b',status:'cancelled'},{}),'Stopped');
  assert.equal(twinWorkStatus({id:'a',status:'completed',migration:{}},{}),'Saved history');
  assert.equal(twinWorkStatus({id:'b',status:'running'},{projects:{items:[{events:[{conversationId:'b',kind:'question',status:'open'}]}]}}),'Reply needed');
});

test('a replayed birth has one stable button and only moves to the recorded resident on activation',async t=>{
  const f=await fixture(t),button=new Control('button'),visits=[];
  const report={id:'birth',type:'chat.born',title:child.title,source:{conversationId:child.id},readAt:null};
  const earlier={...report,id:'older',source:{conversationId:'prior'}};
  const source={...report,id:'irrelevant',type:'chat.completed'};
  const inbox={items:[source,report,earlier]};
  const notice=initBirthNotice(button,{getInbox:()=>inbox,getChats:()=>f.chats,onVisit:item=>visits.push(item.source.conversationId)});
  notice.render();assert.equal(button.hidden,true);
  f.chats.push(child,{...child,id:'prior',characterName:'<Rin>'});
  notice.render();const labels=[...button.children];notice.render();
  assert.deepEqual(button.children,labels);assert.deepEqual(visits,[]);
  assert.match(asText(button),/New conversation.*Rounding review.*View on map/);
  click(button);assert.deepEqual(visits,['child']);
  report.readAt=100;notice.render();assert.equal(button.dataset.conversationId,'prior');
  click(button);assert.deepEqual(visits,['child','prior']);assert.match(asText(button),/<Rin>/);
  earlier.readAt=110;notice.render();assert.equal(button.hidden,true);
});

test('the birth notice isolates both text directions and navigates same-name residents by ID', async t => {
  const f = await fixture(t), button = new Control('button'), visits = [];
  const name = 'ليلى 12', newer = {...child, id:'newer', characterName:name, title:'رحلة 34'};
  const older = {...child, id:'older', characterName:name, title:'Été 京都 56'};
  f.chats.push(newer, older);
  const items = [newer, older].map(chat => ({
    type:'chat.born', title:chat.title, source:{conversationId:chat.id}, readAt:null
  }));
  const notice = initBirthNotice(button, {
    getInbox:() => ({items}), getChats:() => f.chats, onVisit:item => visits.push(item.source.conversationId)
  });
  notice.render();
  const [resident, separator, topic] = button.children[1].children;
  assert.deepEqual([resident.tagName, resident.dir, topic.tagName, topic.dir], ['BDI','auto','BDI','auto']);
  assert.deepEqual([resident.textContent, separator.textContent, topic.textContent], [name,' · ',newer.title]);
  click(button);
  items[0].readAt = 100;
  notice.render();
  assert.equal(topic.textContent, older.title);
  click(button);
  assert.deepEqual(visits, ['newer','older']);
});
