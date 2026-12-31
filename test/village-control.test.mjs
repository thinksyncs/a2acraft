import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as flushViewer } from "node:timers/promises";
import { closestRoadPoint } from "../public/world-road-walk.js";
import { highStreet } from "../public/village-lanes.js";
import { initVillage } from "../public/village.js";
import { createResidentWork } from "../public/resident-work.js";
import { villageIsland, village3DScene } from "../public/village-3d-scene.js";
import { villageRiverWater, villageBridge } from "../public/world-terrain.js";
import { VILLAGE_WORLD } from "../public/village-world.js";
import { islandRouteWalkable } from "../public/world-island-travel.js";
import { buildConversationAffinity } from "../public/conversation-affinity.js";
import { buildVillageSemanticLayout } from "../public/village-semantic-layout.js";
import { createVillageConstruction } from "../public/village-construction.js";
import { projectVillage } from "../public/village-model.js";
import { villageBiomes } from "../public/village-3d-scene.js";
import { sceneBuildingObstacles } from "../public/project-buildings.js";
import { villageDemoActivityState, villageDemoChats } from "../public/village-demo.js";

// Run the actual controller, animation and canvas drawing, without a browser,
// external services or WebGL. Character ground shadows locate the rendered
// party; real canvas transforms keep viewport culling meaningful in the fixture.
function fixture(t, { saved, api, demo = false, sampleWalk = false, search, building = false, visible = true, extraChats = [], withTeams = false, withSquare = false, withCouncil = false, teamMessaging, initiative, meetingOptions } = {}) {
  const frames = new Map(), storage = new Map(), navigations = [], openedChats = [];
  const documentListeners = new Map();
  let nextFrame = 0, now = 0, view, root;
  class Element {
    constructor(tag = "div") {
      this.tagName = tag; this.dataset = {}; this.style = { setProperty() {} };
      this.children = []; this.listeners = new Map(); this.attributes = new Map();
      this.classList = { add() {}, toggle() {} }; this.value = ""; this.open = false;
      this.clientWidth = 1000; this.clientHeight = 640; this.shadows = []; this.railMarkers=[];
      let matrix={a:1,b:0,c:0,d:1,e:0,f:0};const states=[];
      this.context = new Proxy({canvas:this,
        measureText:text=>({width:String(text).length*6}),
        getTransform:()=>({...matrix}),
        setTransform:(a,b,c,d,e,f)=>{matrix=typeof a==='object'?{...a}:{a,b,c,d,e,f};},
        save:()=>states.push({matrix:{...matrix},fillStyle:this.context.fillStyle}),
        restore:()=>{const state=states.pop();if(state){matrix=state.matrix;this.context.fillStyle=state.fillStyle;}},
        translate:(x,y)=>{matrix.e+=matrix.a*x+matrix.c*y;matrix.f+=matrix.b*x+matrix.d*y;},
        scale:(x,y)=>{matrix.a*=x;matrix.b*=x;matrix.c*=y;matrix.d*=y;},
        ellipse:(x,y)=>{if(this.context.fillStyle==="#17382e60")this.shadows.push({x:x-1,y:y-1});},
        fillRect:(x,y,w,h)=>{if(x===0&&y===0&&w===1000&&h===640){this.shadows=[];this.railMarkers=[];}if(x===-5&&y===-6&&w===10&&h===10)this.railMarkers.push(this.context.fillStyle);},
      }, {get:(target,key)=>key in target ? target[key] : ()=>{}});
    }
    getContext() { return this.context; }
    hasPointerCapture() { return false; }
    get ownerDocument() { return document; }
    getClientRects() { return [this.getBoundingClientRect()]; }
    getBoundingClientRect() { return {width:1000,height:640,left:0,top:0,right:1000,bottom:640}; }
    append(...items) { for (const item of items) { item.parentElement=this; this.children.push(item); } }
    get childElementCount() { return this.children.length; }
    add(item) { this.append(item); }
    replaceChildren(...items) { this.children=[]; this.append(...items); }
    setAttribute(key,value) { this.attributes.set(key,value); }
    getAttribute(key) { return this.attributes.get(key)??null; }
    addEventListener(type,listener) { const rows=this.listeners.get(type)||[];rows.push(listener);this.listeners.set(type,rows); }
    dispatch(type,properties={}) {
      const event={target:this,preventDefault(){},stopImmediatePropagation(){},...properties};
      this["on"+type]?.(event);for(const listener of this.listeners.get(type)||[])listener(event);
    }
    click() { this.dispatch("click"); }
    showModal() { this.open=true; }
    close() { this.open=false;this.dispatch("close"); }
    focus() { document.activeElement=this; }
    contains(node) { return node===this||this.children.some(child=>child.contains?.(node)); }
    matches(selector) {
      if(selector.endsWith('[open]'))return this.open&&this.matches(selector.slice(0,-6));
      return selector[0]==="#" ? this.id===selector.slice(1) : selector===this.tagName;
    }
    querySelectorAll(selector) { return this.children.flatMap(child=>[...(child.matches?.(selector)?[child]:[]),...(child.querySelectorAll?.(selector)||[])]); }
    querySelector(selector) { return this.querySelectorAll(selector)[0]||null; }
    remove() { if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(node=>node!==this); }
    scrollIntoView() {}
  }
  const body = new Element("body");
  const globals = {
    location:{search:search??(sampleWalk?'?demo=1&village=sample&walk=resident':'')}, devicePixelRatio:1,
    document:{body,hidden:false,activeElement:null,createElement:tag=>new Element(tag),
      createDocumentFragment:()=>new Element('fragment'),createTextNode:text=>Object.assign(new Element('text'),{textContent:text}),
      createElementNS:(_,tag)=>new Element(tag),querySelector:selector=>body.querySelector(selector),
      addEventListener:(type,handler)=>documentListeners.set(type,handler),removeEventListener:type=>documentListeners.delete(type)},
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    matchMedia:()=>({matches:false,addEventListener(){},removeEventListener(){}}),
    Option:class extends Element { constructor(label,value){super("option");this.textContent=label;this.value=value;} },
    ResizeObserver:class {observe(){}disconnect(){}}, MutationObserver:class {observe(){}disconnect(){}},
    addEventListener(){}, removeEventListener(){},
    requestAnimationFrame:callback=>{frames.set(++nextFrame,callback);return nextFrame;},
    cancelAnimationFrame:id=>frames.delete(id),performance:{now:()=>now},
  };
  const originals = new Map(Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  t.after(()=>{try{view?.dispose();}finally{for(const [key,descriptor] of originals){
    if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];
  }}});
  const key=demo?"chat-ui-demo-village-view":"chat-ui-village-view";
  storage.set(key,JSON.stringify({camera:{x:500,y:320,zoom:1},insetVisible:false,...saved}));
  const members=["a","b","c"].map(id=>({id,title:id,characterName:id,messages:[]})),chats=[...members,...extraChats];
  const baseState={party:{party:{leaderId:"a",members:members.map(chat=>({conversationId:chat.id,role:"担当"}))}},
    village:{overrides:building?[{conversationId:"a",kind:"software",stage:"building"}]:[]}};
  const state=withTeams||sampleWalk?structuredClone(villageDemoActivityState(baseState)):baseState;
  const start=()=>{
    root=new Element();root.id="history-village";body.replaceChildren(root);
    if(withSquare){const life=new Element('aside');life.id='village-life';life.hidden=true;body.append(life);}
    if(withCouncil){const host=new Element("section");host.id="village-council";host.hidden=true;body.append(host);}
    view=initVillage({...meetingOptions,...(api?{api}:{}),getChats:()=>chats,getState:()=>state,demo,teamMessaging,initiative,onNavigate:id=>navigations.push(id),
      onOpenChat:(id,encounter)=>openedChats.push({id,encounter})});
    if(visible)view.setVisible(true);return view;
  };
  start();
  return {storage,key,navigations,openedChats,state,chats,get view(){return view;},get root(){return root;},
    element:id=>body.querySelector("#"+id),
    hero:()=>({x:Number(root.dataset.heroX),y:Number(root.dataset.heroY)}),
    camera:()=>({x:root.dataset.cameraX,y:root.dataset.cameraY,zoom:root.dataset.zoom}),
    party:()=>body.querySelector("#village-canvas").shadows.slice(-3),
    advance(count=1, milliseconds=80) {for(let i=0;i<count;i++){now+=milliseconds;const callbacks=[...frames.values()];frames.clear();for(const callback of callbacks)callback(now);}},
    hide(value) { document.hidden=value;documentListeners.get('visibilitychange')?.(); },
    talk(id) { const find=node=>node.dataset?.villageTalk===id?node:node.children?.map(find).find(Boolean);const control=find(root);assert.ok(control);control.click(); },
    reload(record) {view.dispose();if(record)storage.set(key,JSON.stringify(record));return start();},
  };
}

test('a building opens its own work without switching chats and rechecks permission while open', t => {
  const visits=[];
  const f=fixture(t,{building:true,meetingOptions:{onOpenArtifacts:id=>visits.push(id)}});
  const owner=f.chats.find(chat=>chat.id==='a');
  Object.assign(owner,{workMode:'work',workPermitFor:'a'});
  const site=f.root.querySelectorAll('button').find(button=>button.dataset.villageProject==='a');
  site.click();
  const action=f.element('village-open-artifacts');
  assert.equal(action.hidden,false);
  assert.equal(action.getAttribute('aria-haspopup'),'dialog');
  assert.equal(action.getAttribute('data-i18n'),'world.成果物を開く');
  assert.deepEqual(visits,[], 'visiting a building does not open files');
  action.click();
  assert.deepEqual(visits,['a']);
  assert.equal(f.element('village-detail').open,true,'keep the source building available on return');
  assert.deepEqual(f.openedChats,[]);

  owner.workPermitFor='b';
  action.click();
  assert.equal(action.hidden,true,'a stale action cannot use another conversation’s permission');
  assert.deepEqual(visits,['a']);
  owner.workPermitFor='a';
  f.view.render();
  assert.equal(action.hidden,false);
  owner.workMode='chat';
  f.view.render();
  assert.equal(action.hidden,true);
  owner.workMode='work';owner.project={id:'elsewhere'};
  f.view.render();
  assert.equal(action.hidden,true,'the separate project workspace is not a conversation folder');
  f.element('village-detail-close').click();
  action.click();
  assert.deepEqual(visits,['a']);
});

function workBuilding(t,desktop={isTauri:true}) {
  const version='a'.repeat(64), preview='/api/resident-work/view/12345678-abcd-1234-1234-abcdef012345';
  const chat={id:'library',characterName:'Aria',title:'Library',status:'completed',workMode:'work',workPermitFor:'library',
    workRevisions:[version],activity:{id:'latest',workRevisions:[version]},messages:[{role:'user',text:'Books'}]};
  const file={name:'index.html',kind:'app',version,fromWork:true,size:720,modified:100};
  const calls=[], replies={
    'resident-work/list':()=>({files:[file]}),
    'resident-work/open':()=>({preview}),
  };
  let viewer;
  const f=fixture(t,{extraChats:[chat],meetingOptions:{onOpenArtifacts:(...args)=>viewer.open(...args)}});
  const previous=Object.getOwnPropertyDescriptor(globalThis,'window');
  Object.defineProperty(globalThis,'window',{configurable:true,value:{desktop}});
  t.after(()=>{if(previous)Object.defineProperty(globalThis,'window',previous);else delete globalThis.window;});
  viewer=createResidentWork({getChat:id=>f.chats.find(c=>c.id===id),api:async (route,data)=>{
    calls.push([route,data]);return replies[route]();
  }});
  const site=f.root.querySelectorAll('button').find(button=>button.dataset.villageProject===chat.id);
  return {...f,chat,file,calls,replies,preview,site,viewer,dialog:f.element('resident-work')};
}

test('one click on the marked building opens the current app, with files and the original record one step away',async t=>{
  const f=workBuilding(t);
  assert.equal(f.site.dataset.hasWork,'true');
  assert.match(f.site.getAttribute('aria-label'),/Aria · 完成 · 成果物を開く/);
  f.site.click();
  await flushViewer();
  assert.deepEqual(f.calls,[
    ['resident-work/list',{id:f.chat.id}],
    ['resident-work/open',{id:f.chat.id,version:f.file.version,source:false}],
  ]);
  const frame=f.dialog.querySelector('iframe');
  assert.equal(frame.src,f.preview);
  assert.equal(frame.getAttribute('sandbox'),'allow-scripts');
  assert.equal(frame.referrerPolicy,'no-referrer');
  assert.equal(f.element('village-detail-stage').textContent,'今回の作業で更新 · 完成');
  f.element('resident-work-back').click();
  await flushViewer();
  assert.equal(f.dialog.querySelector('iframe'),null);
  assert.equal(f.dialog.querySelectorAll('li').length,1);
  assert.equal(f.calls.length,3,'back never opens the app a second time');
  f.element('resident-work-close').click();
  assert.equal(f.dialog.open,false);
  assert.equal(f.element('village-detail').open,true);
  f.element('village-open-artifacts').click();
  await flushViewer();
  assert.equal(f.dialog.querySelectorAll('li').length,1,'manual browsing still offers the source and file list');
  assert.deepEqual(f.openedChats,[]);
});

test('a changed, ambiguous or older file requires explicit selection',async t=>{
  const f=workBuilding(t);
  for(const files of [[f.file,{...f.file,name:'copy.html'}],[{...f.file,fromWork:false}],
                      [{...f.file,version:'b'.repeat(64)}],[{...f.file,name:'notes.md',kind:'text'}]]){
    f.replies['resident-work/list']=()=>({files});
    f.site.click();
    await flushViewer();
    assert.equal(f.dialog.querySelectorAll('li').length,files.length);
    f.element('resident-work-close').click();
    f.element('village-detail-close').click();
  }
  f.replies['resident-work/list']=()=>({files:[f.file]});
  for(const patch of [{status:'failed'}, {status:'completed',activity:{id:'latest',workRevisions:[]}},
                      {activity:{id:'new-task',workRevisions:[f.file.version]}}]){
    Object.assign(f.chat,patch);
    f.site.click();
    await flushViewer();
    assert.equal(f.dialog.querySelectorAll('li').length,1);
    f.element('resident-work-close').click();
    f.element('village-detail-close').click();
  }
  assert.ok(f.calls.every(([route])=>route==='resident-work/list'));
});

test('a browser never runs an app just by visiting a building',async t=>{
  const f=workBuilding(t,null);
  f.site.click();
  await flushViewer();
  assert.equal(f.dialog.querySelectorAll('li').length,1);
  assert.deepEqual(f.calls,[['resident-work/list',{id:f.chat.id}]]);
});

test('revocation during direct open discards the pending document',async t=>{
  const f=workBuilding(t,{isElectron:true});
  let finish;
  f.replies['resident-work/open']=()=>new Promise(resolve=>{finish=resolve;});
  f.site.click();
  await flushViewer();
  f.chat.workMode='chat';
  finish({preview:f.preview});
  await flushViewer();
  assert.equal(f.dialog.open,false);
  assert.equal(f.dialog.querySelector('iframe'),null);
});

test('a resident record opens the correct work even without an estimated software building', t => {
  const visits=[];
  const resident={id:'artist',characterName:'Art',title:'Letters',workMode:'work',workPermitFor:'artist',
    messages:[{role:'user',text:'Write a letter'}]};
  const f=fixture(t,{extraChats:[resident],meetingOptions:{onOpenArtifacts:id=>visits.push(id)}});
  f.element('village-find').click();
  f.root.querySelectorAll('button').find(button=>button.dataset.villageRecord==='artist').click();
  assert.equal(f.element('village-detail-stage').dataset.stage,'resident');
  const action=f.element('village-open-artifacts');
  assert.equal(action.hidden,false);
  action.click();
  assert.deepEqual(visits,['artist']);
});

test('demo buildings do not open any work folders, even for a permitted-looking sample chat', t => {
  const resident={id:'sample',characterName:'Luna',title:'Build a web app',workMode:'work',workPermitFor:'sample',
    messages:[{role:'user',text:'Build a web app.'}]};
  const f=fixture(t,{demo:true,extraChats:[resident],meetingOptions:{onOpenArtifacts:()=>assert.fail('demo work')}});
  f.root.querySelectorAll('button').find(button=>button.dataset.villageProject==='sample').click();
  const action=f.element('village-open-artifacts');
  assert.equal(action.hidden,true);
  action.click();
});

test("the village opens without the inset even when older automatic view state was stored",t=>{
  const f=fixture(t,{saved:{insetVisible:true}});
  assert.equal(f.element("village-leader-window").hidden,true);
  assert.equal(f.element("village-leader-toggle").getAttribute("aria-expanded"),"false");
  f.view.saveView();
  assert.equal(JSON.parse(f.storage.get(f.key)).showLeaderView,false);
});

test("an assigned waiting team can be inspected before anyone has chat history", t => {
  const f = fixture(t, {visible:false});
  const recipient = "b";
  const task = {id:"first-task", title:"合言葉を決める", status:"todo", assignee:{type:"chat", conversationId:recipient}, runs:[]};
  f.state.todos = {items:[task]};
  f.view.setVisible(true);
  assert.equal(f.root.dataset.population, "0");
  const flag = f.root.querySelectorAll("button").find(button => button.dataset.villageQuest === "todo:first-task");
  assert.ok(flag);
  assert.equal(f.element("village-empty").hidden, true);
  flag.click();
  assert.equal(f.element("village-quest-control").disabled, false);
  f.element("village-quest-peek-close").click();
  f.advance(2);
  assert.equal(f.element("village-empty").hidden, true);

  f.view.setVisible(false);
  f.state.todos = {items:[{...task, assignee:{type:"chat", conversationId:"missing"}}]};
  f.view.setVisible(true);
  assert.equal(f.element("village-empty").hidden, false, "an empty roster and decorative home party do not hide onboarding");
});

test("a castle map report opens the matching squad card without taking control, or the roster if the record expired", t => {
  const f = fixture(t, {visible:false});
  f.state.todos = {items:[{id:"castle-trail",title:"道を調べる",status:"todo",assignee:{type:"chat",conversationId:"b"},runs:[]}]};
  f.view.setVisible(true);
  const control = f.view.getControlledSquadId();
  f.view.openSquadRecord("todo:castle-trail");
  assert.equal(f.root.dataset.selectedSquad, "todo:castle-trail");
  assert.equal(f.element("village-quest-peek").hidden, false);
  assert.equal(f.view.getControlledSquadId(), control);
  f.state.todos = {items:[]};
  f.view.openSquadRecord("todo:castle-trail");
  assert.equal(f.element("village-quest-drawer").hidden, false);
  assert.equal(f.element("village-quest-peek").hidden, true);
});

test("a fresh village opens close to the square and still offers the entire island", t => {
  const f=fixture(t,{saved:{camera:null}});
  const initial=f.camera();
  assert.ok(Number(initial.zoom)>1 && Math.abs(Number(initial.x)-490)<50);
  f.element("village-fit").click();
  assert.ok(Number(f.camera().zoom)<1);
  f.reload({camera:{x:620,y:410,zoom:.75}});
  assert.deepEqual(f.camera(),{x:"620.0",y:"410.0",zoom:"0.75"});
});

test("the castle guide follows the market bends, crosses the deck and navigates only on arrival",async t=>{
  const f=fixture(t);
  f.element("village-castle").click();
  assert.deepEqual(f.navigations,[]);
  const market=[],deck=[];
  for(let i=0;i<135&&!f.navigations.length;i++){
    f.advance(1,300);await Promise.resolve();
    const p=f.hero();
    if(p.x>540&&p.x<800&&closestRoadPoint(p,[highStreet]).distance<2)market.push(p.y);
    if(p.x>villageBridge.x+20&&p.x<villageBridge.x+villageBridge.w-20)deck.push(p.y);
  }
  assert.ok(market.length>=3 && Math.max(...market)-Math.min(...market)>6);
  assert.ok(deck.length>0 && deck.every(y=>y>=villageBridge.y&&y<=villageBridge.y+villageBridge.h));
  assert.equal(f.root.dataset.arrivedPlace,"castle");
  assert.deepEqual(f.navigations,["castle"]);
});

test("Island overview changes the camera without cancelling the party walk",t=>{
  const f=fixture(t);f.element("village-canvas").dispatch("keydown",{key:"d"});f.advance(6);
  const before=f.party(),leader=f.hero();assert.equal(before.length,3);assert.ok(leader.x>510&&leader.x<550);
  f.element("village-fit").click();
  assert.deepEqual(f.party(),before,"overview must not redraw the party on its old trail");
  assert.deepEqual(f.hero(),leader);f.advance(8);assert.ok(f.hero().x>leader.x);
  assert.equal(f.root.dataset.cameraFollowing,'false');
});

const distantChat={id:'distant',title:'北の天文台の観測記録',characterName:'天文台の人',messages:[{id:'u1',role:'user',text:'星空の観測日時と望遠鏡の記録をまとめたい。'}]};

function teamFixture(t, teamMessaging) {
  const ids = new Set([2, 18, 30, 42, 54, 66, 78, 6].map(n => 'village-demo-' + n));
  const f = fixture(t, { withTeams: true, teamMessaging, extraChats: [...villageDemoChats().filter(chat => ids.has(chat.id)), distantChat] });
  function inspect(id) {
    const flag = f.root.querySelectorAll('button').find(button => button.dataset.villageQuest === id);
    assert.ok(flag, 'map flag for ' + id);
    flag.click();
    assert.equal(f.root.dataset.selectedSquad, id);
    return f.element('village-quest-control');
  }
  function clickGround(x, y) {
    const canvas = f.element('village-canvas');
    const camera = f.camera();
    const event = { target: canvas, button: 0, pointerId: 1,
      clientX: 500 + (x - Number(camera.x)) * Number(camera.zoom),
      clientY: 320 + (y - Number(camera.y)) * Number(camera.zoom) };
    canvas.parentElement.dispatch('pointerdown', event);
    canvas.parentElement.dispatch('pointerup', event);
  }
  return { f, inspect, clickGround };
}

test('switching at a map flag gives the selected leader the walk and encounter and parks the original party', t => {
  const { f, inspect, clickGround } = teamFixture(t);
  const workBefore = structuredClone(f.state);
  const home = f.hero(), id = 'todo:village-sample-pause';
  const control = inspect(id);
  assert.equal(f.view.getControlledSquadId(), 'protagonist', 'opening the card is inspection only');
  assert.ok(control && !control.disabled && !control.hidden);
  control.click();
  assert.equal(f.root.dataset.controlledSquad, id);
  assert.equal(f.view.getControlledParty().leaderId, 'village-demo-6');

  const camp = f.hero();
  assert.notDeepEqual(camp, home);
  clickGround(500, 400);
  assert.ok(Math.abs(Number(f.root.dataset.heroGoalX) - 500) < 2, 'ground click sets the selected team’s goal');
  f.advance(8);
  assert.notDeepEqual(f.hero(), camp, 'the selected party leaves its camp');

  const onRoad = f.hero();
  f.element('village-canvas').dispatch('keydown', { key: 'd' });
  f.advance(6);
  assert.ok(f.hero().x > onRoad.x, 'keyboard moves the same party');

  f.talk(distantChat.id);
  for (let i = 0; i < 240 && f.root.dataset.encounterStatus === 'approaching'; i++) f.advance(1, 300);
  const meeting = f.view.getEncounter();
  assert.equal(meeting?.status, 'talking');
  assert.equal(meeting.conversationId, distantChat.id);
  assert.equal(meeting.leader.conversationId, 'village-demo-6', 'the borrowed leader faces the resident');
  f.element('village-speech-chat').click();
  assert.equal(f.openedChats.at(-1).id, distantChat.id);
  assert.equal(f.openedChats.at(-1).encounter.leader.conversationId, 'village-demo-6');
  const parked = f.hero();

  inspect('protagonist').click();
  assert.equal(f.view.getControlledSquadId(), 'protagonist');
  assert.equal(f.view.getControlledParty().leaderId, 'a');
  assert.deepEqual(f.hero(), home, 'the original party stayed where the player left it');
  assert.equal(f.view.getEncounter(), null, 'the old meeting does not move with control');
  inspect(id).click();
  assert.deepEqual(f.hero(), parked, 'taking control again resumes at the team’s last position');
  assert.deepEqual(f.state, workBefore, 'map control leaves the saved roster, task and run unchanged');
});

test('chat identity follows the current formation even before the village opens', t => {
  const f = fixture(t, {visible:false});
  assert.equal(f.view.getControlledResident().name, 'a');
  assert.equal(f.view.getResidentIdentity('a'), null, 'an empty party chat is not a settled resident yet');
  f.chats[0] = {...f.chats[0], characterName:'Mira'};
  assert.equal(f.view.getControlledResident().name, 'Mira', 'renaming keeps the same portrait and updates the visible name');
  f.state.party = {party:{leaderId:'b', members:[{conversationId:'b'}]}};
  assert.equal(f.view.getControlledResident().conversationId, 'b');
  f.chats.splice(1,1);
  assert.equal(f.view.getControlledResident(), null, 'a missing leader cannot be identified as a different party member');
  f.state.party = {};
  assert.equal(f.view.getControlledResident(), null);
  f.state.village.overrides = [{conversationId:'a',kind:'software',stage:'planned'}];
  assert.equal(f.view.getResidentIdentity('a').name, 'Mira', 'a manual building matches the map roster');
});

test('switching directly to a resident parks the leader, opens the matching chat and keeps control when the map reopens', t => {
  const {f,inspect}=teamFixture(t);
  const paused='todo:village-sample-pause', originalState=structuredClone(f.state);
  const residentButton=id=>f.root.querySelectorAll('button').find(item=>item.dataset.villageSwitch===id);
  inspect(paused).click();
  const previousPosition=f.hero();
  f.element('village-find').click();
  const switchButton=residentButton(distantChat.id);
  assert.equal(switchButton.disabled,false);
  assert.match(switchButton.getAttribute('aria-label'),new RegExp(distantChat.characterName));
  switchButton.click();
  assert.equal(f.root.dataset.controlledLeader,distantChat.id);
  assert.equal(f.view.getControlledParty().members.length,1);
  assert.equal(f.view.getEncounter(),null);
  assert.deepEqual(f.openedChats,[{id:distantChat.id,encounter:undefined}]);
  f.view.setVisible(false);
  const index=f.chats.findIndex(chat=>chat.id===distantChat.id);
  f.chats[index]={...f.chats[index],status:'running'};
  f.view.setVisible(true);
  assert.equal(f.view.getControlledSquadId(),'resident:'+distantChat.id,'an ordinary reply in the new chat keeps the chosen resident');
  f.chats[index].status='idle';
  assert.equal(residentButton(distantChat.id).disabled,true);
  f.element('village-find').click();residentButton('village-demo-6').click();
  assert.equal(f.view.getControlledSquadId(),paused);
  assert.equal(f.openedChats.at(-1).id,'village-demo-6');
  assert.deepEqual(f.hero(),previousPosition);
  assert.deepEqual(f.state,originalState);
});

test('switch from an encounter releases the old visit and rechecks the selected resident on click', t => {
  const {f,inspect}=teamFixture(t);
  inspect('todo:village-sample-pause').click();
  f.talk(distantChat.id);
  for(let i=0;i<240&&f.root.dataset.encounterStatus==='approaching';i++)f.advance(1,300);
  assert.equal(f.view.getEncounter()?.status,'talking');
  const swap=f.element('village-speech-switch');
  assert.equal(swap.disabled,false);
  const index=f.chats.findIndex(chat=>chat.id===distantChat.id),person={...f.chats[index],status:'running'};
  f.chats[index]=person;swap.click();
  assert.equal(f.openedChats.length,0);
  assert.equal(f.view.getControlledSquadId(),'todo:village-sample-pause');
  assert.equal(swap.disabled,true);
  person.status='idle';f.advance(1,300);f.view.render();
  assert.equal(swap.disabled,false);
  swap.click();
  assert.deepEqual(f.openedChats,[{id:distantChat.id,encounter:undefined}]);
  assert.equal(f.root.dataset.controlledLeader,distantChat.id);
  assert.equal(f.view.getEncounter(),null);
  f.chats.splice(f.chats.indexOf(person),1);f.advance(1,300);f.view.render();
  assert.equal(f.view.getControlledSquadId(),'protagonist');
});

test('the map rejects a working team and rechecks changed permissions on use and refresh', t => {
  const { f, inspect } = teamFixture(t);
  const work = 'todo:village-sample-work', paused = 'todo:village-sample-pause';
  const home = f.hero();
  const denied = inspect(work);
  assert.ok(denied && (denied.hidden || denied.disabled));
  assert.equal(f.view.setControlledSquad(work), false, 'direct selection enforces the same permission');
  assert.equal(f.view.setControlledSquad('todo:not-in-this-profile'), false);
  assert.equal(f.root.dataset.controlledSquad, 'protagonist');
  assert.deepEqual(f.hero(), home);

  const oldControl = inspect(paused);
  assert.ok(!oldControl.hidden && !oldControl.disabled);
  const originalTodos = f.state.todos;
  f.state.todos = { ...originalTodos, items: originalTodos.items.filter(todo => 'todo:' + todo.id !== paused) };
  oldControl.click();
  assert.equal(f.view.getControlledSquadId(), 'protagonist', 'a stale card cannot claim a removed team');
  f.state.todos = originalTodos;
  f.view.render();
  assert.equal(f.view.setControlledSquad(paused), true);
  const leaderIndex = f.chats.findIndex(chat => chat.id === 'village-demo-6');
  assert.ok(leaderIndex >= 0);
  f.chats.splice(leaderIndex, 1);
  f.advance(1, 300);
  f.view.render();
  assert.equal(f.root.dataset.controlledSquad, 'protagonist', 'a removed leader revokes control');
  assert.deepEqual(f.hero(), home);
});

test('team card chat stays on the map, preserves drafts by recipient, and revalidates before sending', async t => {
  const drafts = new Map(), sent = [];
  let reason = '';
  const { f, inspect } = teamFixture(t, {
    read: id => ({draft: drafts.get(id) || '', reason}),
    write: (id, text) => drafts.set(id, text),
    send: (id,squadId) => { sent.push({id,squadId,text:drafts.get(id)}); drafts.delete(id); },
  });
  const paused = 'todo:village-sample-pause', leader = 'village-demo-6';
  const chat = f.chats.find(item => item.id === leader);
  chat.messages.push({role:'assistant', text:'次は小さい画面で確認します。'});
  inspect(paused);
  const form = f.element('village-team-chat'), input = f.element('village-team-message');
  const submit = () => form.onsubmit({preventDefault() {}});
  assert.equal(form.hidden, false);
  assert.match(form.querySelector('label').textContent, new RegExp(chat.characterName));
  assert.ok(form.querySelectorAll('span').some(span => span.textContent === '次は小さい画面で確認します。'));
  input.value = '画面の幅は？'; input.dispatch('input');
  f.element('village-quest-control').click();
  assert.equal(f.root.dataset.controlledSquad, paused);
  assert.equal(f.root.dataset.selectedSquad, paused);
  assert.equal(f.element('village-quest-peek').hidden, false);
  assert.equal(input.value, '画面の幅は？');
  assert.equal(sent.length, 0);
  inspect('protagonist');
  assert.equal(input.value, '');
  input.value = 'こちらは別の下書き'; input.dispatch('input');
  inspect(paused);
  assert.equal(input.value, '画面の幅は？');
  reason = 'Codex 未接続';
  await submit();
  assert.equal(sent.length, 0);
  assert.equal(input.value, '画面の幅は？');
  reason = '';
  f.view.render();
  await submit();
  assert.deepEqual(sent, [{id:leader, squadId:paused, text:'画面の幅は？'}]);
  assert.equal(drafts.get('a'), 'こちらは別の下書き');
  assert.equal(f.root.dataset.selectedSquad, paused);
  assert.equal(f.openedChats.length, 0, 'sending leaves the team card on screen');

  input.value = 'まだ送らない'; input.dispatch('input');
  const items = f.state.todos.items.filter(todo => 'todo:' + todo.id !== paused);
  f.state.todos = {...f.state.todos, items};
  await submit();
  assert.equal(sent.length, 1, 'a removed team cannot be addressed through a stale card');
  assert.equal(drafts.get(leader), 'まだ送らない');
});

test('refreshing a quota block keeps the team and its draft until a separate explicit send', async t=>{
  const drafts=new Map(),sent=[];
  let blocked=true, refreshCount=0, resume;
  const refreshing=new Promise(resolve=>{resume=resolve;});
  const {f,inspect}=teamFixture(t,{
    read:id=>({draft:drafts.get(id)||'',reason:blocked?'残量を取得できません。':'',refreshQuota:blocked}),
    write:(id,text)=>drafts.set(id,text),
    send:(id,squadId)=>sent.push({id,squadId,text:drafts.get(id)}),
    refreshQuota:async()=>{refreshCount++;await refreshing;blocked=false;},
  });
  const paused='todo:village-sample-pause';
  inspect(paused);
  const form=f.element('village-team-chat'),input=f.element('village-team-message'),refresh=f.element('village-team-quota-refresh');
  input.value='枠が回復したら聞く';input.dispatch('input');
  assert.equal(refresh.hidden,false);
  assert.equal(refresh.type,'button');
  await form.onsubmit({preventDefault(){}});
  assert.deepEqual(sent,[]);
  const update=refresh.onclick();
  assert.equal(refresh.disabled,true);
  await refresh.onclick();
  assert.equal(refreshCount,1);
  resume();await update;
  assert.equal(refresh.hidden,true);
  assert.equal(f.root.dataset.selectedSquad,paused);
  assert.equal(input.value,'枠が回復したら聞く');
  assert.deepEqual(sent,[]);
  await form.onsubmit({preventDefault(){}});
  assert.deepEqual(sent,[{id:'village-demo-6',squadId:paused,text:'枠が回復したら聞く'}]);
});

test('sample outing follows the main footpath and reaches a resident through the normal encounter',async t=>{
  const f=fixture(t,{demo:true,sampleWalk:true,extraChats:villageDemoChats()});
  f.element('village-walk-sample').click();
  const lanePositions=[];
  for(let i=0;i<100&&f.root.dataset.encounterStatus!=='talking';i++){
    f.advance(1,300);await Promise.resolve();
    const hero=f.hero();
    if(closestRoadPoint(hero,[highStreet]).distance<2)lanePositions.push(hero.x);
  }
  assert.ok(Math.max(...lanePositions)-Math.min(...lanePositions)>80,'a continuous part of the trip traverses the visible lane');
  assert.equal(f.root.dataset.encounterStatus,'talking');
  assert.match(f.root.dataset.speechResident,/^village-demo-\d+$/);
});

test('an empty personal village offers the sample first and keeps import and solo exploration available',t=>{
  const visits=[];
  const f=fixture(t,{meetingOptions:{onOpenSample:()=>visits.push('sample')}});
  f.chats.splice(0);f.state.party=null;f.advance(1,300);f.view.render();
  const empty=f.element('village-empty'),sample=f.element('village-try-sample');
  assert.equal(empty.hidden,false);
  assert.deepEqual(sample.parentElement.children.map(item=>item.id),['village-try-sample','village-import','village-explore']);
  assert.equal(sample.className,'primary');
  sample.click();assert.deepEqual(visits,['sample']);
  f.chats.push(...villageDemoChats());f.advance(1,300);f.view.render();
  assert.equal(empty.hidden,true);
});

for(const [source,destination] of [['chat','chat'],['village','village'],['https://example.org/','village']]){
  test('the sample returns to a fixed personal view for origin '+source,t=>{
    const f=fixture(t,{demo:true,search:'?demo=1&village=sample&returnTo='+encodeURIComponent(source),extraChats:villageDemoChats()});
    assert.equal(f.element('village-preview-return').href,'/?view='+destination);
    assert.equal(f.element('village-preview-return').onclick,undefined);
    assert.equal(f.element('village-try-sample'),null);
    assert.ok(Number(f.root.dataset.population)>0);
  });
}

test('the desktop sample return replaces its entry on ordinary activation',t=>{
  const f=fixture(t,{demo:true,search:'?demo=1&village=sample&returnTo=chat',meetingOptions:{replaceSampleHistory:true}});
  const back=f.element('village-preview-return'),events=[];
  location.replace=url=>events.push(url);
  back.dispatch('click',{button:0,metaKey:true,preventDefault:assert.fail});
  assert.deepEqual(events,[]);
  back.dispatch('click',{button:0,preventDefault:()=>events.push('prevented')});
  assert.deepEqual(events,['prevented','/?view=chat']);
});
test("A distant resident walk follows the party, survives overview, resumes following and arrives",t=>{
  const f=fixture(t,{extraChats:[distantChat],saved:{hero:{point:{x:-2635,y:2224}}}});const start=f.hero();f.talk(distantChat.id);
  assert.equal(f.root.dataset.encounterStatus,'approaching');assert.equal(f.root.dataset.cameraFollowing,'true');
  const goal={x:Number(f.root.dataset.heroGoalX),y:Number(f.root.dataset.heroGoalY)};
  assert.ok(Math.hypot(goal.x-start.x,goal.y-start.y)>1500,'fixture must exercise a long walk');
  assert.ok(Math.abs(Number(f.camera().x)-start.x)<1,'selection focuses the party rather than the distant resident');
  f.advance(10);assert.ok(Math.abs(Number(f.camera().x)-f.hero().x)<1);
  const before=f.hero(),eta=Number(f.root.dataset.travelRemainingSeconds);f.element('village-fit').click();const overview=f.camera();f.advance(10);
  assert.notDeepEqual(f.hero(),before);assert.deepEqual(f.camera(),overview);assert.equal(f.root.dataset.encounterStatus,'approaching');
  assert.ok(Number(f.root.dataset.travelRemainingSeconds)<eta);assert.equal(f.element('village-follow').hidden,false);
  f.element('village-follow').click();f.advance(2);assert.equal(f.root.dataset.cameraFollowing,'true');assert.ok(Math.abs(Number(f.camera().x)-f.hero().x)<1);
  for(let i=0;i<180&&f.root.dataset.encounterStatus==='approaching';i++)f.advance(1,1000);
  assert.equal(f.root.dataset.encounterStatus,'talking');assert.ok(Math.hypot(f.hero().x-goal.x,f.hero().y-goal.y)<.2);
  assert.equal(f.element('village-speech').hidden,false);assert.equal(f.element('village-journey').hidden,true);
});

test("Visible slow frames keep walking speed while hidden and paused time never jumps forward",t=>{
  const f=fixture(t,{extraChats:[distantChat]});f.talk(distantChat.id);f.advance(2);
  const before=f.hero();f.advance(1,1000);const moved=f.hero();
  assert.ok(Math.hypot(moved.x-before.x,moved.y-before.y)>80,'a one-second visible frame must not be truncated to 80 milliseconds');
  f.hide(true);f.advance(30,1000);assert.deepEqual(f.hero(),moved);f.hide(false);f.advance();assert.deepEqual(f.hero(),moved,'first visible frame resets the clock');f.advance();
  const paused=f.hero();f.element('village-motion').click();assert.deepEqual(f.hero(),paused,'pause must not instantly complete the route');
  f.advance(30,1000);assert.deepEqual(f.hero(),paused);assert.equal(f.root.dataset.encounterStatus,'approaching');
  f.element('village-motion').click();f.advance();assert.deepEqual(f.hero(),paused);f.advance();assert.notDeepEqual(f.hero(),paused);
});

test("Leaving a village mid-journey keeps the party on return and cancels stale arrivals",async t=>{
  const f=fixture(t);f.element("village-tavern").click();f.advance(6);
  const before=f.party(),leader=f.hero();assert.equal(f.root.dataset.travelling,"tavern");
  f.view.setVisible(false);f.advance(100);f.view.setVisible(true);f.advance(2);
  assert.deepEqual(f.party(),before);assert.deepEqual(f.hero(),leader);
  assert.equal(f.root.dataset.travelling,"");await Promise.resolve();assert.deepEqual(f.navigations,[]);
});

test('equipment resolves an empty party-member chat by id and leaves an unnamed legacy owner unresolved',t=>{
  const f=fixture(t,{extraChats:[{id:'old',title:'Main',messages:[{role:'user',text:'A saved entry'}]},distantChat]});
  const owners=f.view.getEquipmentOwners();
  assert.equal(owners.get('a').conversationId,'a');
  assert.equal(owners.get(distantChat.id).name,distantChat.characterName);
  assert.equal(owners.has('old'),false);
});

test('direct chat validates its saved resident after startup without consuming the map pose',t=>{
  let ready=false;
  const id='resident:'+distantChat.id;
  const pose={point:{x:580,y:430},members:[{x:580,y:430}],camera:{x:595,y:430,zoom:1},heading:.5};
  const f=fixture(t,{visible:false,extraChats:[distantChat],
    saved:{controls:{personal:{id,pose}}},meetingOptions:{isVillageReady:()=>ready}});
  assert.equal(f.view.getControlledResident({forChat:true}),null);
  ready=true;
  assert.equal(f.view.getControlledSquadId(),id);
  assert.equal(f.view.getControlledParty().leaderId,distantChat.id);
  assert.equal(f.view.getControlledResident({forChat:true}).conversationId,distantChat.id);
  f.reload();
  assert.deepEqual(JSON.parse(f.storage.get(f.key)).controls.personal,{id,pose});
  assert.equal(f.view.getControlledSquadId(),id);
  f.view.setVisible(true);
  assert.deepEqual(f.hero(),pose.point);

  f.view.setVisible(false);
  f.chats.splice(f.chats.findIndex(chat=>chat.id===distantChat.id),1);
  f.reload();
  assert.equal(f.view.getControlledSquadId(),'protagonist');
  assert.equal(f.view.getControlledResident({forChat:true}).conversationId,'a');
  f.view.setVisible(true);
  assert.equal(f.element('village-control-notice').hidden,false);
});

test('reload retains the controlled squad, or reports that its record has gone',t=>{
  const {f}=teamFixture(t),id='todo:village-sample-pause';
  assert.equal(f.view.setControlledSquad(id),true);
  const leader=f.view.getControlledResident().conversationId,place=f.hero(),camera=f.camera();
  f.reload();
  assert.equal(f.view.getControlledSquadId(),id);
  assert.equal(f.view.getControlledResident().conversationId,leader);
  assert.deepEqual(f.hero(),place);
  assert.deepEqual(f.camera(),camera);
  f.state.todos.items=f.state.todos.items.filter(todo=>'todo:'+todo.id!==id);
  f.reload();
  assert.equal(f.view.getControlledSquadId(),'protagonist');
  assert.equal(f.element('village-control-notice').hidden,false);
  f.reload();
  assert.equal(f.element('village-control-notice').hidden,true);
});

test("Reload restores the party and camera together, including a journey stopped by closing",t=>{
  const f=fixture(t);f.element("village-tavern").click();f.advance(6);
  const party=f.party(),hero=f.hero(),camera=f.camera();f.reload();
  assert.deepEqual(f.hero(),hero);assert.deepEqual(f.party(),party);assert.deepEqual(f.camera(),camera);
  f.advance(6);assert.deepEqual(f.party(),party,"restoring does not resume an obsolete route or ambient patrol");
  assert.equal(f.root.dataset.travelling,undefined);
});

test("Old camera-only village records remain usable and demo progress stays separate",t=>{
  const f=fixture(t,{demo:true,saved:{camera:{x:620,y:510,zoom:1.25}}});
  assert.deepEqual(f.hero(),{x:490,y:430});assert.deepEqual(f.camera(),{x:"620.0",y:"510.0",zoom:"1.25"});
  f.element("village-canvas").dispatch("keydown",{key:"d"});f.advance(6);f.view.setVisible(false);
  assert.ok(JSON.parse(f.storage.get(f.key)).hero.point.x>510);
  assert.equal(f.storage.has("chat-ui-village-view"),false);
});

test("Closing another screen before first visiting the village preserves its saved party",t=>{
  const point={x:580,y:430};
  const f=fixture(t,{visible:false,saved:{hero:{point,heading:1}}});
  f.reload();f.view.setVisible(true);
  assert.deepEqual(f.hero(),point);assert.deepEqual(f.party(),Array(3).fill(point));
});

const island=villageIsland(),terrain={water:[
  ...villageRiverWater(island.bounds.top,VILLAGE_WORLD.top,{x:0,y:0},20),
  ...villageRiverWater(VILLAGE_WORLD.top,VILLAGE_WORLD.bottom),
  ...villageRiverWater(VILLAGE_WORLD.bottom,island.bounds.bottom,{x:0,y:0},20)],bridges:[villageBridge]};

test("Reload can restore a dry position on the distant continent",t=>{
  const point=island.landPatches.map(r=>({x:(r.left+r.right)/2,y:(r.top+r.bottom)/2})).find(point=>
    Math.hypot(point.x,point.y)>3000&&islandRouteWalkable([point,point],island,terrain));
  // A restored party is only painted when its saved camera covers that part of
  // the continent; the renderer now correctly culls offscreen character models.
  assert.ok(point);const f=fixture(t,{saved:{camera:{...point,zoom:1},hero:{point,heading:1.2}}});
  assert.deepEqual(f.hero(),{x:Number(point.x.toFixed(1)),y:Number(point.y.toFixed(1))});
  f.advance(4);assert.deepEqual(f.party(),Array(3).fill({x:Math.round(point.x),y:Math.round(point.y)}));
});

const water=terrain.water.find(r=>r.top>100&&r.top<250);
const cottage=village3DScene({population:3}).scenery.find(item=>item.kind==='cottage');
const buildingChats=["a","b","c"].map(id=>({id,title:id,characterName:id,messages:[]}));
const buildingProjection=projectVillage(buildingChats,[{conversationId:"a",kind:"software",stage:"building"}]);
const buildingBase=village3DScene({population:3});
const actualBuilding=buildVillageSemanticLayout({...buildingProjection,affinity:buildConversationAffinity(buildingChats),island:villageIsland(),terrain:buildingBase,obstacles:sceneBuildingObstacles(buildingBase),biomes:villageBiomes()}).projects[0];
for(const [label,point] of [["sea",{x:1e6,y:1e6}],["river",{x:(water.left+water.right)/2,y:(water.top+water.bottom)/2}],
  ["building",{x:actualBuilding.x,y:actualBuilding.y-24}],["cottage",{x:cottage.x,y:cottage.y-10}],["malformed",{x:"490",y:430}],["missing",null]])
  test(`Reload rejects a saved party position in ${label}`,t=>{
    const f=fixture(t,{building:true,saved:{hero:{point}}});assert.deepEqual(f.hero(),{x:490,y:430});
    assert.deepEqual(f.party(),Array(3).fill({x:490,y:430}));
  });

test('a companion speaks to a nearby villager after the encounter closes and the player can silence it', t => {
  const f = fixture(t, {extraChats:[distantChat]});
  f.talk(distantChat.id);
  for (let i = 0; i < 180 && f.root.dataset.encounterStatus === 'approaching'; i++) f.advance(1, 1000);
  assert.equal(f.root.dataset.encounterStatus, 'talking');
  const notice = f.element('village-ambient');
  assert.equal(notice.hidden, true);
  f.element('village-speech-close').click();
  for (let i = 0; i < 12 && notice.hidden; i++) f.advance(1, 1000);
  assert.equal(notice.hidden, false);
  assert.match(notice.children[0].textContent, /^[bc]　.*北の天文台/);
  assert.match(notice.children[1].textContent, /天文台の人.*星空の観測日時/);
  f.element('village-ambient-toggle').click();
  assert.equal(notice.hidden, true);
  assert.equal(f.storage.get('chat-ui-village-ambient'), 'off');
  assert.equal(f.root.dataset.encounterStatus, undefined);
});

test('a restored party on a completed deck returns to the bank when its road is retired',t=>{
  const extraChats=villageDemoChats();
  const chats=[...['a','b','c'].map(id=>({id,title:id,characterName:id,messages:[]})),...extraChats];
  const projection=projectVillage(chats),terrain=village3DScene({population:projection.residents.length}),island=villageIsland();
  const layout=buildVillageSemanticLayout({...projection,terrain,island,obstacles:sceneBuildingObstacles(terrain),
    biomes:villageBiomes(),affinity:buildConversationAffinity(chats)});
  const deck=layout.roads.flatMap(road=>road.bridges||[]).find(deck=>!deck.existing);
  assert.ok(deck);
  const works=createVillageConstruction();
  works.reconcile(layout.roads);works.advance(3_600_000);
  const center={x:deck.x+deck.w/2,y:deck.y+deck.h/2};
  const f=fixture(t,{extraChats,saved:{camera:{...center,zoom:1},construction:{personal:works.snapshot()},
    hero:{point:center,members:[center,center,center]}}});
  assert.ok(Number(f.root.dataset.openBridges)>0);
  assert.ok(Math.hypot(f.hero().x-center.x,f.hero().y-center.y)<.2);
  f.chats.splice(3);
  f.advance(1,300);f.view.render();f.advance(1,100);
  assert.equal(f.root.dataset.openBridges,'0');
  const bank=f.hero();
  assert.ok(Math.hypot(center.x-bank.x,center.y-bank.y)<150,'party stays by the old bridge');
  assert.ok(islandRouteWalkable([bank,bank],island,terrain));
  f.view.saveView();
  const saved=JSON.parse(f.storage.get(f.key)).hero;
  assert.ok(saved.members.every(member=>islandRouteWalkable([member,member],island,terrain)));
});


test('a resident offers a saved assignment in the world and waits for one explicit start',async t=>{
 const calls=[];let finish;
 const f=fixture(t,{visible:false,initiative:{blocked:()=>'',start:invite=>{calls.push(invite);return new Promise(resolve=>{finish=resolve;});}}});
 const task={id:'bridge',title:'古い橋を調べる',updatedAt:1,status:'todo',assignee:{type:'chat',conversationId:'b'},runs:[]};
 f.state.todos={items:[task]};document.body.dataset.motion='reduced';f.view.setVisible(true);
 const marker=()=>f.root.querySelectorAll('button').find(node=>node.dataset.villageIdea==='todo:bridge');
 assert.equal(marker().dataset.speaker,'b');assert.ok(marker().style.left.endsWith('px'));
 assert.match(marker().getAttribute('aria-label'),/古い橋を調べる/);
 assert.equal(f.element('village-idea-offer').hidden,true);marker().click();
 assert.equal(f.element('village-idea-offer').hidden,false);assert.equal(calls.length,0);
 assert.equal(f.element('village-quest-peek-title').textContent,task.title);
 assert.match(f.element('village-idea-offer').children[0].textContent,/^b「/);
 const accept=f.element('village-idea-start');accept.click();accept.click();
 assert.equal(calls.length,1);assert.equal(calls[0].id,'bridge');assert.equal(calls[0].leaderId,'b');
 finish();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(accept.hidden,true);assert.equal(f.element('village-idea-dismiss').hidden,true);
 f.element('village-quest-peek-close').click();
 assert.equal(marker(),undefined);f.reload();f.view.setVisible(true);assert.equal(marker(),undefined);
});

test('a stale proposal, dependency or unavailable model cannot start work',t=>{
 const calls=[];let block='利用枠を確認してください。';
 const f=fixture(t,{visible:false,initiative:{blocked:()=>block,start:invite=>calls.push(invite)}});
 const task={id:'bridge',title:'古い橋を調べる',updatedAt:1,status:'todo',assignee:{type:'chat',conversationId:'b'},runs:[]};
 f.state.todos={items:[{...task,id:'blocked',source:{provider:'castle',dependsOn:['bridge']}},task]};f.view.setVisible(true);
 const markers=()=>f.root.querySelectorAll('button').filter(node=>node.dataset.villageIdea);
 assert.equal(markers().length,1);markers()[0].click();
 const accept=f.element('village-idea-start');assert.ok(accept.disabled);accept.click();assert.deepEqual(calls,[]);
 block='';f.state.todos={items:[{...task,assignee:{type:'chat',conversationId:'c'}}]};
 accept.click();assert.ok(accept.disabled);assert.deepEqual(calls,[]);
 f.element('village-quest-peek-close').click();markers()[0].click();assert.equal(markers()[0].dataset.speaker,'c');
 f.element('village-idea-dismiss').click();assert.equal(markers().length,0);assert.deepEqual(calls,[]);
});

test('dismissing one invitation reveals the same resident’s next assignment, including after reload',t=>{
 const starts=[];
 const f=fixture(t,{visible:false,initiative:{start:invite=>starts.push(invite)}});
 const first={id:'well',title:'井戸を直す',status:'todo',updatedAt:2,assignee:{type:'chat',conversationId:'b'},runs:[]};
 const second={...first,id:'bridge',title:'橋を渡る',updatedAt:1};
 f.state.todos={items:[first,second]};f.view.setVisible(true);
 const markers=()=>f.root.querySelectorAll('button').filter(node=>node.dataset.villageIdea);
 const remaining=()=>markers().map(node=>[node.dataset.speaker,node.dataset.villageIdea]);
 assert.deepEqual(remaining(),[['b','todo:well']]);
 markers()[0].click();f.element('village-idea-dismiss').click();
 assert.deepEqual(remaining(),[['b','todo:bridge']]);
 f.reload();f.view.setVisible(true);assert.deepEqual(remaining(),[['b','todo:bridge']]);
 markers()[0].click();assert.equal(f.element('village-quest-peek-title').textContent,second.title);
 f.element('village-idea-dismiss').click();assert.deepEqual(remaining(),[]);
 assert.deepEqual(starts,[]);
});


test('a live village encounter shows the named participants and links the actual dialogue to its TODO', async t => {
  const calls = [], opened = [];
  let f;
  const previous = {id:'old',participants:['a','b'],createdAt:1,turns:[],status:'completed'};
  const initial = {enabled:false,encounters:[previous]};
  const meetingOptions = {
    api:async (route, body) => {
      calls.push([route,body]);
      if (route === 'encounters/settings') return {...initial,enabled:body.enabled};
      return initial;
    },
    encounterActions:{connected:()=>true,model:()=>'sample-model',openTodo:id=>opened.push(id),
      receive:snapshot=>{f.state.encounters=snapshot;f.view.render();}},
  };
  f=fixture(t,{meetingOptions});
  await new Promise(resolve=>setImmediate(resolve));
  const toggle=f.element('village-encounters-enabled'), notice=f.element('village-encounter-notice');
  assert.equal(toggle.checked,false);
  assert.equal(notice.hidden,true);
  toggle.checked=true; await toggle.onchange();
  assert.deepEqual(calls.map(([route])=>route),['encounters/state','encounters/settings']);
  const spawned={id:'bump',participants:['a','c'],createdAt:2,status:'talking',turns:[]};
  f.state.encounters={enabled:true,encounters:[spawned,previous]};
  f.view.render();
  assert.equal(notice.hidden,false);
  assert.match(notice.textContent,/a \/ c/);
  f.state.encounters={enabled:true,encounters:[{...spawned,status:'completed',turns:[{conversationId:'c',text:'A synthetic idea'}],task:{id:'bump',title:'A synthetic task'}},previous]};
  f.state.todos={items:[{id:'bump'}]}; f.view.render();
  assert.match(notice.textContent,/A synthetic idea/);
  notice.click();
  const history=f.element('village-encounters');
  assert.equal(history.open,true);
  assert.equal(history.querySelector('select').value,'bump');
  assert.equal(notice.hidden,true);
  history.querySelector('button').click();
  assert.deepEqual(opened,['bump']);
  f.view.setVisible(false); f.view.setVisible(true);
  assert.equal(notice.hidden,true);
  await new Promise(resolve=>setImmediate(resolve));
});

test('the sample village never creates a live encounter or exposes its controls', t => {
  const f=fixture(t,{demo:true,meetingOptions:{api:()=>assert.fail('sample contacted backend'),encounterActions:{}}});
  f.advance(5);
  assert.equal(f.element('village-encounters-enabled'),null);
});

test('walking back through a teammate reports their distinct chat IDs through the live encounter endpoint', async t => {
  let f;
  const contacts = [];
  const state = {enabled:true,encounters:[]};
  const options = {
    api:async (route,body) => {
      if (route === 'encounters/contact') contacts.push(body);
      return state;
    },
    encounterActions:{connected:()=>true,model:()=>'synthetic-model',openTodo:()=>{},
      receive:value=>{f.state.encounters=value;f.view.render();}},
  };
  f=fixture(t,{meetingOptions:options});
  await new Promise(resolve=>setImmediate(resolve));
  const canvas=f.element('village-canvas');
  f.advance(3,150);
  assert.deepEqual(contacts,[]);
  for(const key of ['d','a','w','s']){
    canvas.dispatch('keydown',{key});
    f.advance(20,150);
    await new Promise(resolve=>setImmediate(resolve));
    if(contacts.length)break;
  }
  assert.ok(contacts.length,'real map walk should produce a contact');
  const receipt=contacts[0];
  assert.equal(new Set(receipt.conversationIds).size,2);
  assert.ok(receipt.conversationIds.every(id=>['a','b','c'].includes(id)));
  assert.equal(receipt.model,'synthetic-model');
  const count=contacts.length;
  f.advance(10,150);
  assert.equal(contacts.length,count);
});

test('a real village opts in locally then follows a tram departure without moving the controlled party', async t=>{
  const calls=[];
  const at=Date.parse('2026-12-01T14:05:00+09:00');
  let now=at-2*60_000, reject=true;
  t.mock.method(Date,'now',()=>now);
  const chats=['rail','unrelated','busy'].map(id=>({id,characterName:id,title:id,status:id==='busy'?'running':'idle',
    messages:[{role:'user',text:'富山駅で富山市内電車を待つ'}]}));
  chats[1].messages.push({role:'user',text:'話題を変えて、夕食を作ろう'});
  const schedule={stops:[{id:'t',name:'富山駅'}],departures:[{stopId:'t',routeId:'1',tripId:'7',
    route:'市内軌道線',headsign:'南富山駅前',departureAt:at}],fetchedAt:now,
    sourceUrl:'https://opendata.pref.toyama.jp/dataset/chitetsu_tram_gtfs',sourceName:'富山地方鉄道 市内電車'};
  const api=async(route,body,signal)=>{calls.push([route,body]);assert.ok(signal instanceof AbortSignal);if(reject)throw Error('offline');return schedule;};
  const f=fixture(t,{extraChats:chats,api}),flush=()=>new Promise(resolve=>setImmediate(resolve));
  const toggle=f.element('village-rail-enabled'),status=f.element('village-rail-status'),hero=f.hero();
  const roster=()=>f.element('village-residents').querySelectorAll('small').map(el=>el.textContent).filter(s=>s?.includes('時刻表上'));
  const canvas=f.element('village-canvas');
  assert.equal(toggle.checked,false);assert.equal(calls.length,0);
  assert.equal(f.element('village-open-timetable'),null);
  f.element('village-find').click();
  assert.equal(f.element('village-directory').open,true);
  assert.equal(f.element('village-rail').hidden,false);assert.equal(calls.length,0);
  toggle.checked=true;toggle.onchange();await flush();
  assert.deepEqual(calls,[['rail/timetable',{}]]);
  assert.equal(JSON.parse(f.storage.get(f.key)).railEnabled,true);assert.match(status.textContent,/取得できません/);
  reject=false;f.element('village-rail-retry').click();await flush();
  assert.deepEqual(calls,[['rail/timetable',{}],['rail/timetable',{}]]);
  assert.deepEqual(roster(),['時刻表上 · 電車を待つ · 富山駅 14:05発 · 市内軌道線 · 南富山駅前（日本時間）']);
  assert.equal(canvas.railMarkers.includes('#f3d28a'),true);
  assert.deepEqual(f.hero(),hero);
  f.hide(true);now=at;f.hide(false);f.advance();
  assert.match(roster().join(),/電車で移動中/);assert.equal(canvas.railMarkers.includes('#c6e1d2'),true);
  assert.equal(calls.length,2);
  toggle.checked=false;toggle.onchange();
  assert.equal(roster().length,0);assert.equal(canvas.railMarkers.length,0);
  f.hide(true);now+=20*60_000;f.hide(false);assert.equal(calls.length,2);
});

test('Toyama chats in the party or at work expose the timetable without changing their activities', async t=>{
  const now=Date.parse('2026-12-01T14:04:00+09:00');
  t.mock.method(Date,'now',()=>now);
  const message={role:'user',text:'富山駅で富山市内電車を待つ'};
  const worker={id:'worker',title:'旅路',status:'running',messages:[message]};
  let requests=0;
  const f=fixture(t,{visible:false,extraChats:[worker],api:async()=>{
    requests++;
    return {sourceName:'富山地方鉄道',sourceUrl:'https://opendata.pref.toyama.jp/',fetchedAt:now,
      stops:[{id:'t',name:'富山駅'}],departures:[{stopId:'t',route:'市内軌道線',routeId:'r',tripId:'t',departureAt:now+60_000}]};
  }});
  f.chats.find(chat=>chat.id==='a').messages.push(message);
  f.view.setVisible(true);
  assert.equal(f.element('village-rail').hidden,false);assert.equal(requests,0);
  const toggle=f.element('village-rail-enabled');
  toggle.checked=true;toggle.onchange();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests,1);
  assert.equal(f.element('village-canvas').railMarkers.length,0);
  assert.match(f.element('village-rail-status').textContent,/今は発車時刻に連動する村人はいません/);
  worker.status='idle';f.advance(1,300);f.view.render();
  assert.match(f.element('village-rail-status').textContent,/1人/);
  assert.equal(requests,1);
});

test('a saved timetable preference waits for relevant residents, cancels stale requests and resumes on return', async t=>{
  const departure=Date.parse('2026-12-01T14:05:00+09:00');
  t.mock.timers.enable({apis:['Date','setTimeout'],now:departure-2*60_000});
  const requests=[];
  const f=fixture(t,{saved:{railEnabled:true},api:(route,body,signal)=>{
    const pending=Promise.withResolvers();
    assert.equal(route,'rail/timetable');assert.deepEqual(body,{});
    requests.push({signal,resolve:pending.resolve});return pending.promise;
  }});
  const panel=f.element('village-rail'),toggle=f.element('village-rail-enabled');
  const status=f.element('village-rail-status'),canvas=f.element('village-canvas');
  const refresh=()=>{f.advance(1,300);f.view.render();};
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  assert.equal(panel.hidden,true);
  assert.equal(requests.length,0);
  const chat={id:'traveler',title:'予定',messages:[{role:'user',text:'Toyama Station: take a tram from Toyama Station.'}]};
  f.chats.push(chat);refresh();
  assert.equal(panel.hidden,false);assert.equal(toggle.checked,true);assert.equal(requests.length,1);
  panel.open=true;
  chat.messages.push({role:'user',text:'話題を変えて、夕食を作ろう'});refresh();
  assert.equal(requests[0].signal.aborted,true);
  assert.equal(panel.hidden,true);assert.equal(panel.open,false);
  t.mock.timers.tick(20*60_000);
  assert.equal(requests.length,1);

  chat.messages.push({role:'user',text:'富山駅で富山市内電車を待つ'});refresh();
  assert.equal(requests.length,2);assert.equal(toggle.checked,true);
  requests[0].resolve({stops:[],departures:[]});await flush();
  assert.match(status.textContent,/取得中/);
  requests[1].resolve({sourceUrl:'https://opendata.pref.toyama.jp/',sourceName:'富山地方鉄道',fetchedAt:Date.now(),
    stops:[{id:'t',name:'富山駅'}],departures:[{stopId:'t',route:'市内軌道線',
    departureAt:Date.now()+60_000,tripId:'trip',routeId:'r'}]});await flush();
  assert.equal(canvas.railMarkers.includes('#f3d28a'),true);

  f.view.setVisible(false);
  f.chats.pop();t.mock.timers.tick(20*60_000);
  f.view.setVisible(true);
  assert.equal(panel.hidden,true);assert.equal(canvas.railMarkers.length,0);
  assert.equal(requests.length,2,'an old roster must not restart polling when the village reopens');
  f.view.saveView();assert.equal(JSON.parse(f.storage.get(f.key)).railEnabled,true);
});

test('the sample village never downloads a timetable, including with a restored preference',t=>{
  let calls=0;
  const f=fixture(t,{demo:true,saved:{railEnabled:true},extraChats:[{id:'tram',title:'富山市内電車',messages:[
    {role:'user',text:'富山駅で路面電車を待つ'}]}],api:async()=>{calls++;}});
  const toggle=f.element('village-rail-enabled');assert.equal(toggle.disabled,true);
  assert.equal(f.element('village-rail').hidden,false);
  toggle.checked=true;toggle.onchange();
  assert.equal(toggle.checked,false);assert.equal(calls,0);
});


test('a resident visit lifts, crosses and descends onto the named person, and reverses to the exact original view', t => {
  const changes=[];
  const f=fixture(t,{extraChats:[distantChat],meetingOptions:{onResidentVisitChange:state=>changes.push(state)}});
  const original=f.camera(), controlled=f.view.getControlledSquadId();
  const directory=f.element('village-directory'),context=f.element('village-context');
  directory.open=true;assert.equal(context.open,true);
  assert.equal(f.view.visitResident('missing'),false);
  assert.equal(f.view.visitResident(distantChat.id),true);
  const sampleFlight=()=>{
    const phases=new Set();
    let lowest=Infinity;
    for(let i=0;i<22;i++){
      phases.add(f.root.dataset.visitPhase);lowest=Math.min(lowest,Number(f.camera().zoom));f.advance(1,80);
    }
    for(const phase of ['ascent','crossing','descent'])assert.ok(phases.has(phase),phase);
    return lowest;
  };
  assert.ok(sampleFlight()<Number(original.zoom));
  const marker=f.element('village-visit-marker');
  assert.equal(f.root.dataset.visitPhase,'arrived');
  assert.equal(marker.hidden,false);assert.equal(marker.textContent,distantChat.characterName);
  assert.ok(Math.abs(Number(f.camera().x)-Number(marker.dataset.worldX))<1);
  assert.ok(Math.abs(Number(f.camera().y)-Number(marker.dataset.worldY))<1);
  assert.equal(f.root.dataset.encounterId,undefined);
  assert.equal(f.view.getControlledSquadId(),controlled);
  f.view.saveView();
  assert.deepEqual(JSON.parse(f.storage.get(f.key)).camera,{x:+original.x,y:+original.y,zoom:+original.zoom});
  assert.equal(f.view.returnFromResidentVisit(),true);
  assert.equal(f.root.dataset.visitDirection,'return');assert.ok(sampleFlight()<Number(original.zoom));
  assert.deepEqual(f.camera(),original);assert.equal(marker.hidden,true);
  assert.equal(context.open,true);assert.equal(directory.open,true);
  assert.deepEqual(changes.map(record=>record?.phase),['visiting','arrived','returning',undefined]);
});

test('a visit can be interrupted, retargeted or exited without losing or persisting an intermediate camera',t=>{
  const other={...distantChat,id:'second-watch',characterName:'サラ'};
  const resets=[];
  const f=fixture(t,{extraChats:[distantChat,other],meetingOptions:{onResidentVisitChange:(state,reason)=>{if(!state)resets.push(reason);}}}),origin=f.camera();
  f.view.visitResident(distantChat.id);f.advance(4);f.element('village-zoom-in').click();
  const manuallySet=f.camera();f.advance(18);
  assert.deepEqual(f.camera(),manuallySet);assert.equal(f.root.dataset.visitPhase,'interrupted');
  f.view.visitResident(other.id);f.advance(6);
  f.view.returnFromResidentVisit();f.advance(2);
  f.view.visitResident(distantChat.id);f.advance(20);
  assert.equal(f.element('village-visit-marker').textContent,distantChat.characterName);
  f.view.returnFromResidentVisit();f.advance(3);
  f.view.setVisible(false);f.view.setVisible(true);
  assert.deepEqual(resets,['leave']);
  assert.deepEqual(f.camera(),origin);assert.equal(f.root.dataset.visitResident,undefined);
  assert.equal(f.view.returnFromResidentVisit(),false);
});

test('reduced motion and paused views snap directly to the resident and back, including during a live layout update',t=>{
  const f=fixture(t),origin=f.camera();
  f.chats[0].status='running';f.chats.push(distantChat);
  document.body.dataset.motion='reduced';
  assert.equal(f.view.visitResident(distantChat.id),true);
  assert.equal(f.root.dataset.visitPhase,'arrived');
  assert.equal(f.element('village-visit-marker').hidden,false);
  f.view.returnFromResidentVisit();assert.deepEqual(f.camera(),origin);
  delete document.body.dataset.motion;
  f.view.visitResident(distantChat.id);f.advance(3);
  f.element('village-motion').click();
  assert.equal(f.root.dataset.visitPhase,'arrived');
  f.chats.pop();f.advance(1,400);f.view.render();
  assert.equal(f.root.dataset.visitResident,undefined);
  assert.deepEqual(f.camera(),origin);
});

test('the autonomous square opens in an empty village, resumes after hiding and restores its camera',t=>{
  const f=fixture(t,{withSquare:true});
  f.chats.splice(0);delete f.state.party;
  f.hide(true);f.hide(false);
  const life=f.element('village-life'),focus=f.element('village-life-focus'),caption=f.element('village-life-caption');
  assert.equal(life.hidden,false);assert.equal(life.dataset.story,'delivery');
  assert.equal(f.root.dataset.animated,'true');
  const original=f.camera(),initial=caption.textContent;
  focus.click();
  assert.equal(focus.getAttribute('aria-pressed'),'true');assert.notDeepEqual(f.camera(),original);
  f.advance(7,1000);
  assert.notEqual(caption.textContent,initial);
  f.view.saveView();
  const saved=JSON.parse(f.storage.get(f.key));
  assert.deepEqual(saved.camera,{x:Number(original.x),y:Number(original.y),zoom:Number(original.zoom)});
  focus.click();
  assert.deepEqual(f.camera(),original);
  f.element('village-motion').click();
  const stopped=caption.textContent;f.advance(9,1000);assert.equal(caption.textContent,stopped);
  f.element('village-motion').click();f.hide(true);
  assert.equal(life.hidden,true);
  f.advance(20,1000);f.hide(false);f.advance();
  assert.equal(life.hidden,false);assert.equal(f.root.dataset.animated,'true');assert.equal(caption.textContent,stopped);
  f.advance(8,1000);assert.notEqual(caption.textContent,stopped);
  focus.click();
  f.element('village-canvas').dispatch('keydown',{key:'ArrowRight'});
  assert.equal(focus.getAttribute('aria-pressed'),'false','manual camera navigation ends the close-up');
  assert.equal(f.chats.length,0);assert.equal(f.state.todos,undefined);
});

test('sample village prayers support personal and shared decisions without requests or chat edits',async t=>{
  const calls=[];
  const f=fixture(t,{withCouncil:true,withSquare:true,demo:true,search:'?demo=1&village=sample',
    api:async(...args)=>calls.push(args)});
  const host=f.element('village-council'),dialog=host.querySelector('dialog'),life=f.element('village-life');
  const find=text=>dialog.querySelectorAll('button').find(b=>b.textContent===text);
  const before=structuredClone(f.chats);
  await host.querySelector('button').onclick();
  assert.equal(dialog.open,true);
  assert.equal(dialog.querySelectorAll('details').length,3);
  const target=dialog.querySelector('select');
  target.value='0';target.onchange();
  await find('自分で確かめる').onclick();
  assert.doesNotMatch(host.querySelector('span').textContent,/信仰/);
  await find('影響を消す').onclick();
  assert.match(host.querySelector('span').textContent,/信仰 2人/);
  await find('奇跡で泉を湧かす').onclick();
  assert.match(host.querySelector('span').textContent,/広場の泉/);
  find('見守る').click();
  f.advance(2);
  assert.equal(life.dataset.story,'debate','second topic remains split');
  await host.querySelector('button').onclick();
  await find('仲裁する').onclick();
  find('見守る').click();
  f.advance(2);
  assert.equal(life.dataset.story,'peace');
  assert.deepEqual(f.chats,before);
  assert.deepEqual(calls,[]);
  f.view.setVisible(false);
  assert.equal(host.hidden,true);
});

test('a failed prayer request offers a read-only refresh, never a retry of the action',async t=>{
  const {councilView,newCouncil}=await import('../public/village-beliefs.js');
  const data=councilView([{id:'guidance',members:[
    {id:'a',own:1,evidence:[]},{id:'b',own:-1,evidence:[]}
  ]}],newCouncil(),JSON.stringify);
  const calls=[];
  const f=fixture(t,{withCouncil:true,api:async(route,input)=>{
    if(route!=='village/council')return;
    calls.push(input.action);
    if(input.action!=='view')throw Error('stale');
    return data;
  }});
  const host=f.element('village-council'),dialog=host.querySelector('dialog');
  const find=text=>dialog.querySelectorAll('button').find(b=>b.textContent===text);
  await host.querySelector('button').onclick();
  await find('仲裁する').onclick();
  assert.equal(find('仲裁する'),undefined);
  await find('村の様子を再読').onclick();
  assert.ok(find('仲裁する'));
  assert.deepEqual(calls,['view','mediate','view']);
});

test('a prayer can be acknowledged late or immediately without forcing a truce or calling the API',async t=>{
  const calls=[];
  const f=fixture(t,{withCouncil:true,withSquare:true,demo:true,search:'?demo=1&village=sample',
    api:async(...args)=>calls.push(args)});
  const host=f.element('village-council'),dialog=host.querySelector('dialog');
  const summary=host.querySelector('span');
  const click=async text=>{
    const button=dialog.querySelectorAll('button').find(b=>b.textContent===text);
    assert.ok(button,text);
    await button.onclick();
  };
  await host.querySelector('button').onclick();
  assert.match(summary.textContent,/願い 2件/);
  assert.match(summary.textContent,/信仰 2人/);
  await click('見本で4件進める');
  assert.doesNotMatch(summary.textContent,/信仰/);
  assert.ok(dialog.querySelectorAll('p').some(p=>p.textContent.includes('4件以上')));
  await click('見守る');
  await host.querySelector('button').onclick();
  assert.doesNotMatch(summary.textContent,/信仰/);
  await click('願いを聞いたと伝える');
  assert.match(summary.textContent,/願い 1件/);
  assert.match(summary.textContent,/信仰 2人/);
  assert.match(summary.textContent,/対立 2件/);
  assert.ok(dialog.querySelectorAll('p').some(p=>p.textContent.includes('4件以上')));
  await click('見本を最初に戻す');
  await click('願いを聞いたと伝える');
  assert.ok(dialog.querySelectorAll('p').some(p=>p.textContent.includes('待った出来事は2件')));
  assert.deepEqual(calls,[]);
});
