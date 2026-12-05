import test from 'node:test';
import assert from 'node:assert/strict';
import {conversationRoadSigns,createVillageContext,drawConversationRoadSigns,villageConversationContext,nearbyVillageConversations} from '../public/village-context.js';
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

function contextPanel(t) {
  // Only the element operations used by the real context panel are needed here.
  class Element {
    constructor(tag) { this.tagName=tag; this.children=[]; this.dataset={}; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children=nodes; }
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
  const endpoints=()=>panel.withClass('village-context-road').map(button=>[button.dataset.origin,button.dataset.destination]);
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
