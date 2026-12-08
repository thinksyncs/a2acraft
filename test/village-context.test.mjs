import test from 'node:test';
import assert from 'node:assert/strict';
import {conversationRoadSigns,createVillageContext,drawConversationRoadSigns,villageConversationContext,nearbyVillageConversations,villagePeopleAtPoint} from '../public/village-context.js';
import {villageDemoActivityState,villageDemoChats} from '../public/village-demo.js';
import {latestConversationExchange} from '../public/conversation-details.js';
import {getLocale,setLocale} from '../public/i18n.js';

test('Map context uses the latest actual user request, not tool/system or an older response',()=>{
  const result=villageConversationContext({messages:[
    {role:'user',text:'古い依頼'}, {role:'assistant',text:'古い結果'},
    {role:'user',text:'道路を\n曲げてください'}, {role:'tool',text:'private tool output'},
    {role:'system',text:'hidden instruction'}]});
  assert.deepEqual(result,{label:'直近の依頼',text:'道路を 曲げてください'});
  assert.deepEqual(villageConversationContext({messages:[{role:'tool',text:'not a chat'}]}),
    {label:'会話',text:'履歴を開いて内容を確認できます。'});
});

test('Map context changes with camera location and omits unplaced residents',()=>{
  const residents=['near','far','missing'].map(conversationId=>({conversationId}));
  const homes=new Map([['near',{x:10,y:20}],['far',{x:4000,y:3000}]]);
  assert.deepEqual(nearbyVillageConversations({residents,homes,point:{x:0,y:0}}).map(p=>p.conversationId),['near','far']);
  assert.equal(nearbyVillageConversations({residents,homes,point:{x:3900,y:3000},limit:1})[0].conversationId,'far');
  const crowd=['a','b','c','d'].map(conversationId=>({conversationId}));
  const positions=new Map(crowd.map(({conversationId},index)=>[conversationId,{x:[0,15,20,280][index],y:0}]));
  assert.deepEqual(nearbyVillageConversations({residents:crowd,homes:positions,point:{x:0,y:0},overlap:6})
    .map(person=>person.conversationId),['a','b','c']);
  assert.deepEqual(nearbyVillageConversations({residents,homes,point:{x:NaN,y:0}}),[]);
});

test('a map sign names a shared route on its actual road and remains legible at village zoom',()=>{
  const transit = {
    a:{kind:'rail',name:'山手線'}, b:{kind:'rail',name:'山手線'}, c:{kind:'rail',name:'銀座線'}
  };
  const points = [{x:0,y:0},{x:90,y:80},{x:150,y:40}];
  const signs = conversationRoadSigns([{from:'a',to:'b',points},{from:'a',to:'c',points},{from:'b',to:'unknown',points}],id=>transit[id]);
  assert.deepEqual(signs,[{label:'山手線',x:90,y:80}]);
  const displayed = [];
  const canvas = {save(){},restore(){},scale(){},measureText:()=>({width:40}),fillRect(){},fillText:text=>displayed.push(text)};
  const viewport = {left:0,right:200,top:0,bottom:100};
  drawConversationRoadSigns(canvas,signs,.1,viewport);
  assert.deepEqual(displayed,[]);
  drawConversationRoadSigns(canvas,[...signs,{label:'Nearby',x:93,y:80},{label:'Off map',x:220,y:80}],.8,viewport);
  assert.deepEqual(displayed,['山手線']);
});

function contextPanel(t, bounds = () => ({top:0,bottom:0})) {
  // Only the element operations used by the real context panel are needed here.
  class Element {
    constructor(tag) { this.tagName=tag; this.children=[]; this.dataset={}; }
    append(...nodes) { for(const node of nodes) if(typeof node==='object') node.parentElement=this; this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children=[]; this.append(...nodes); }
    get firstElementChild() { return this.children.find(node=>typeof node==='object'); }
    closest(selector) { return selector==='.'+this.className ? this : this.parentElement?.closest(selector); }
    contains(node) { return Boolean(node && (node===this || this.contains(node.parentElement))); }
    querySelectorAll(tag) {
      return this.children.filter(node=>typeof node==='object').flatMap(node=>[...(node.tagName===tag?[node]:[]),...node.querySelectorAll(tag)]);
    }
    focus() { document.activeElement=this; }
    getBoundingClientRect() { return bounds(this); }
    setAttribute(name,value) { this[name]=String(value); }
    get textContent() { return this.children.map(node=>typeof node==='string' ? node : node.textContent).join(''); }
    set textContent(text) { this.replaceChildren(String(text)); }
    click() { this.onclick(); }
  }
  const oldDocument=Object.getOwnPropertyDescriptor(globalThis,'document'), oldLocale=getLocale();
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:tag=>new Element(tag)}});
  t.after(async()=>{
    if(oldDocument) Object.defineProperty(globalThis,'document',oldDocument); else delete globalThis.document;
    await setLocale(oldLocale);
  });
  const visits=[];
  const panel=createVillageContext({onTalk:id=>visits.push(id)});
  function withClass(className,root=panel.element) {
    return root.children.filter(node=>typeof node!=='string').flatMap(node=>[
      ...((node.className||'').split(' ').includes(className) ? [node] : []), ...withClass(className,node)
    ]);
  }
  return {...panel,visits,withClass};
}

const resident = id => ({conversationId:id,name:'住民 '+id,title:'記録 '+id});
const chat = (id,...requests) => ({id,title:'記録 '+id,messages:requests.map(text=>({role:'user',text}))});

test('nearby residents use their own transport evidence and refresh edited hints and language',async t=>{
  const panel=contextPanel(t);
  await setLocale('ja');
  const input={
    residents:['a','b','c'].map(resident),homes:new Map([['a',{x:0,y:0}],['b',{x:10,y:0}],['c',{x:90,y:0}]]),
    point:{x:0,y:0},roads:[],revision:'same',
    chats:[chat('a','山手線の運行を確認する','続けて'),chat('b','佐渡汽船の船で島へ渡る'),chat('c','年表の表題を決める')]
  };
  const hints=()=>panel.withClass('village-context-transit').map(node=>node.textContent);
  panel.update(input);
  assert.deepEqual(hints(),['鉄道 · 山手線','航路 · 佐渡汽船']);
  for(const row of panel.withClass('village-context-row')) row.click();
  assert.deepEqual(panel.visits,[]);
  for(const talk of panel.withClass('village-context-talk')) talk.click();
  assert.deepEqual(panel.visits,['a','b']);
  assert.deepEqual(panel.withClass('village-context-road'),[]);

  // Same excerpt, revision and residents; only the message behind the mode hint changes.
  input.chats[0]=chat('a','登山道を歩く','続けて');
  panel.update(input);
  assert.deepEqual(hints(),['登山道','航路 · 佐渡汽船']);
  await setLocale('en');
  panel.update(input);
  assert.deepEqual(hints(),['Trail','Ferry route · 佐渡汽船']);
  input.chats[1]=chat('b','港からフェリーに乗る');
  input.chats[2]=chat('c','路線バスの乗り場を調べる');
  panel.update({...input,point:{x:90,y:0}});
  assert.deepEqual(hints(),['Bus route','Ferry route']);
  input.chats[2]=chat('c','年表の表題を決める');
  panel.update({...input,point:{x:90,y:0}});
  assert.deepEqual(hints(),['Ferry route']);
  assert.doesNotMatch(panel.element.textContent,/富山|Toyama/iu);
});

test('displayed roads choose actual strongest edges of nearby homes and visit their opposite endpoints',async t=>{
  const panel=contextPanel(t);
  await setLocale('ja');
  const ids=['a','b','c','d','e','unplaced'];
  const input={residents:ids.map(resident),chats:ids.map(id=>chat(id,'年表を作る')),revision:'same',
    homes:new Map(ids.slice(0,5).map((id,i)=>[id,{x:i*80,y:0}])),point:{x:0,y:0}};
  input.chats[0]=chat('a','山手線に乗る'); input.chats[1]=chat('b','山手線の時刻を調べる');
  const edge=(from,to,similarity)=>({from,to,similarity});
  const endpoints=()=>{
    for(const row of panel.withClass('village-context-row')) if(row['aria-expanded']==='false') row.click();
    return panel.withClass('village-context-road').map(button=>[button.dataset.origin,button.dataset.destination]);
  };
  panel.update({...input,roads:[edge('c','e',1)]});
  assert.deepEqual(endpoints(),[]);
  const roads=[edge('unplaced','a',1),edge('c','a',0.3),edge('b','a',0.9),edge('a','b',0.9),
    edge('b','d',0.8),edge('b','e',0.8),edge('e','c',1)];
  panel.update({...input,roads});
  assert.deepEqual(endpoints(),[['a','b'],['b','d']]);
  const buttons=panel.withClass('village-context-road');
  assert.match(buttons[0].textContent,/山手線.*記録 b/u);
  assert.match(buttons[1].textContent,/話題でつながる道.*記録 d/u);
  buttons.forEach(button=>button.click());
  assert.deepEqual(panel.visits,['b','d']);
  panel.update({...input,roads,point:{x:320,y:0}});
  assert.deepEqual(endpoints(),[['e','c'],['d','b']]);
  panel.update({...input,roads:[],hidden:true});
  assert.ok(panel.element.hidden);
  panel.update({...input,roads:[]});
  assert.equal(panel.element.hidden,false);
  assert.deepEqual(endpoints(),[]);
});

test('a shared map point exposes distinct conversation IDs, full turns and independent expanded state',async t=>{
  await setLocale('ja');
  const panel=contextPanel(t);
  const ids=['a','b','c'];
  const long='一緒に観察した範囲を整理する。'.repeat(12);
  const input={residents:ids.map(id=>({...resident(id),title:'観察',name:'観察'})),
    homes:new Map(ids.map(id=>[id,{x:20,y:20}])),point:{x:20,y:20}, roads:[],
    chats:ids.map(id=>({...chat(id,long+id),messages:[{role:'user',text:long+id},{role:'assistant',text:'answer '+id}]}))};
  panel.update(input);
  assert.equal(panel.select(['a','a','unknown']),false);
  assert.equal(panel.select(['b','a','b','c','unknown']),true);
  assert.ok(panel.element.open);
  assert.deepEqual(panel.withClass('village-context-stop').map(card=>card.dataset.conversationId),['b','a','c']);
  assert.equal(panel.withClass('village-context-title').length,1);
  assert.equal(panel.withClass('village-context-name').length,0);
  const rows=panel.withClass('village-context-row');
  rows[0].click(); rows[2].click();
  assert.deepEqual(panel.withClass('village-context-message').map(node=>node.textContent),[long+'b','answer b',long+'c','answer c']);
  assert.equal(rows[1]['aria-expanded'],'false');
  input.chats[2].messages[1].text='edited answer';
  panel.update(input);
  assert.deepEqual(panel.withClass('village-context-row').map(row=>row['aria-expanded']),['true','false','true']);
  assert.equal(panel.withClass('village-context-message').at(-1).textContent,'edited answer');
  panel.reset();
  assert.deepEqual(panel.withClass('village-context-stop').map(card=>card.dataset.conversationId),['a','b']);
});

test('new upstream replies preserve the reading offset of the visible chat, independently of focus',t=>{
  const viewport={top:100,bottom:300};
  const cards=()=>panel.withClass('village-context-stop');
  function height(card) {
    return card.dataset.expanded==='true' ? 100+card.children[1].textContent.length : 60;
  }
  function bounds(node) {
    if(node===panel.element)return viewport;
    const card=node.closest('.village-context-stop'), rows=cards();
    const top=viewport.top+44+rows.slice(0,rows.indexOf(card)).reduce((total,row)=>total+height(row),0)-panel.element.scrollTop;
    const bottom=top+height(card);
    if(node===card)return {top,bottom};
    const buttonTop=node===card.firstElementChild ? Math.max(top,Math.min(bottom-44,viewport.top)) : bottom-44;
    return {top:buttonTop,bottom:buttonTop+44};
  }
  const panel=contextPanel(t,bounds);
  const ids=Array.from({length:24},(_,i)=>'chat-'+String(i).padStart(2,'0'));
  const input={residents:ids.map(resident),homes:new Map(ids.map(id=>[id,{x:0,y:0}])),point:{x:0,y:0},
    overlap:20,chats:ids.map(id=>chat(id,'Request for '+id))};
  panel.element.scrollTop=0;
  panel.update(input);
  cards()[0].setExpanded(true);
  cards().at(-1).setExpanded(true);
  const external=document.createElement('button');
  function moveTo(index,offset) { panel.element.scrollTop+=bounds(cards()[index]).top-viewport.top-offset; }
  function reply() {
    input.chats[0].messages[0].text+='A new block of upstream content. '.repeat(10);
    panel.update(input);
  }
  // A sticky header can remain pinned even as the actual text is displaced.
  moveTo(23,-18);
  cards()[23].firstElementChild.focus();
  reply();
  assert.equal(bounds(cards()[23]).top,viewport.top-18);
  assert.equal(document.activeElement,cards()[23].firstElementChild);

  // The user then scrolls away from the still-focused control, and later focuses another surface.
  moveTo(7,-12);
  reply();
  assert.equal(bounds(cards()[7]).top,viewport.top-12);
  assert.equal(document.activeElement,cards()[23].firstElementChild);
  external.focus();
  reply();
  assert.equal(bounds(cards()[7]).top,viewport.top-12);
  assert.equal(document.activeElement,external);
});

test('top-down hit areas include overlapping residents and party members at the actual zoom',()=>{
  const residents=[{conversationId:'far',x:0,y:0},{conversationId:'a',x:114,y:107}];
  const group={id:'squad',members:[{conversationId:'b',x:110,y:110}]};
  const hits=villagePeopleAtPoint({residents,groups:[group],x:110,y:100,scale:1});
  assert.deepEqual(hits.map(hit=>hit.person.conversationId),['b','a']);
  assert.equal(hits[0].group,group);
  assert.deepEqual(villagePeopleAtPoint({residents,groups:[group],x:300,y:320,scale:2}),[]);
});

test('every assigned sample resident answers a request about their actual quest and role',()=>{
  const chats=villageDemoChats();
  const assigned=chats.filter(chat=>chat.messages.at(-1).id===chat.id+'-assignment');
  const quests=villageDemoActivityState({}).todos.items;
  assert.equal(assigned.length,9);
  for(const resident of assigned){
    const quest=quests.find(quest=>quest.runs.some(run=>run.steps.some(step=>step.conversationId===resident.id)));
    const step=quest.runs.flatMap(run=>run.steps).find(step=>step.conversationId===resident.id);
    const [request,answer]=latestConversationExchange(resident);
    assert.ok(request.text.includes(quest.title)&&request.text.includes(step.role),resident.title);
    assert.equal(villageConversationContext(resident).text,request.text);
    assert.ok(answer.text.includes(quest.title)&&answer.text.includes(step.role),resident.title);
    if(step.output)assert.ok(answer.text.startsWith(step.output.replace(/^【サンプル成果】/u,'')));
  }
});
