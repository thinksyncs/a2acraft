import test from 'node:test';
import assert from 'node:assert/strict';
import {createVillageConstruction} from '../public/village-construction.js';

const point=(x,y=0)=>({x,y});
const dry=(id='a:b',points=[point(0),point(100),point(200)])=>({id,from:'a',to:'b',similarity:.9,width:20,points});
function crossing(id='a:c',reverse=false) {
  const points=[point(0),point(100),point(160),point(260)];
  if (reverse) points.reverse();
  return {...dry(id,points),from:reverse?'c':'a',to:reverse?'a':'c',bridges:[
    {id:'ford',x:100,y:-16,w:60,h:32,width:32,startIndex:1,endIndex:2,start:points[1],end:points[2],existing:false}
  ]};
}

test('a new road grows from one bank, builds its entire deck, then continues on dry land',()=>{
  const clock=createVillageConstruction(),road=crossing();
  assert.equal(clock.reconcile([road]),true);
  const start=clock.view();
  assert.deepEqual(start.active.position,point(0));assert.deepEqual(start.roads,[]);
  assert.equal(start.completedBridges.length,0);
  clock.advance(1700);
  assert.deepEqual(clock.view().roads[0].points,[point(0),point(50)]);
  assert.equal(clock.view().active.kind,'road');
  clock.advance(1700);const bank=clock.view();
  assert.equal(bank.active.kind,'bridge');assert.deepEqual(bank.active.position,point(100));
  assert.equal(bank.bridges.length,0);assert.equal(bank.completedRoadIds.size,0);
  clock.advance(3000);
  const halfway=clock.view();
  assert.equal(halfway.bridges[0].built,.5);
  assert.deepEqual(halfway.active.position,point(130));assert.equal(halfway.active.phaseProgress,.5);
  assert.equal(halfway.roads[0],bank.roads[0]);assert.equal(halfway.completedBridges,bank.completedBridges);
  assert.equal(halfway.completedRoadIds,bank.completedRoadIds);
  clock.advance(3000);
  const open=clock.view();
  assert.equal(open.active.kind,'road');assert.deepEqual(open.active.position,point(160));
  assert.equal(open.completedBridges[0].built,1);assert.ok(open.bridgeRevision>bank.bridgeRevision);
  clock.advance(1700);
  assert.deepEqual(clock.view().roads.map(r=>r.points),[[point(0),point(100)],[point(160),point(210)]]);
  assert.equal(clock.view().completedBridges,open.completedBridges);
  clock.advance(1700);
  const end=clock.view();
  assert.equal(end.completed,1);assert.equal(end.queued,0);assert.equal(end.active,null);
  assert.ok(end.completedRoadIds.has(road.id));assert.equal(end.lastCompleted.roadId,road.id);
  assert.deepEqual(end.lastCompleted.position,point(260));
  assert.equal(end.roads[0].roadId,road.id);assert.equal(end.roads[1].roadId,road.id);
  assert.equal(clock.advance(20_000),false);assert.equal(clock.view(),end);
});

test('no-op reconciliation, reload, reordered and newly inserted chats preserve visible progress',()=>{
  const clock=createVillageConstruction(),work=crossing(),next=dry('d:e');
  clock.reconcile([next,work]);clock.advance(5000);
  const during=clock.view();
  assert.equal(during.active.roadId,work.id);assert.equal(during.queued,1);
  assert.equal(clock.reconcile(structuredClone([work,next])),false);
  assert.equal(clock.view(),during);
  for (const delta of [0,-1,NaN,Infinity]) assert.equal(clock.advance(delta),false);
  const resumed=createVillageConstruction(JSON.parse(JSON.stringify(clock.snapshot())));
  resumed.reconcile([dry('f:g'),next,work]);
  assert.deepEqual(resumed.view().active,during.active);
  assert.deepEqual(resumed.view().roads,during.roads);
  assert.equal(resumed.view().queued,2);
  resumed.advance(50_000);
  assert.equal(resumed.view().completed,3);
  const done=createVillageConstruction(resumed.snapshot());
  done.reconcile([work,next,dry('f:g')]);
  assert.deepEqual(done.view().lastCompleted,resumed.view().lastCompleted);
  assert.equal(done.view().completed,3);
});

test('an authoritative empty migration stays empty and new dynamic bridges are never seeded complete',()=>{
  const clock=createVillageConstruction();
  const old=dry(),dynamic=crossing(),fixed=crossing('fixed');
  fixed.bridges[0].existing=true;
  assert.equal(clock.reconcile([],{seedComplete:true,ready:false}),false);
  clock.reconcile([old,dynamic,fixed],{seedComplete:true});
  assert.deepEqual([...clock.view().completedRoadIds].sort(),[old.id,fixed.id].sort());
  assert.equal(clock.view().completedBridges.length,0);assert.equal(clock.view().lastCompleted,null);
  assert.equal(clock.view().active.roadId,dynamic.id);
  const empty=createVillageConstruction();empty.reconcile([],{seedComplete:true});
  empty.reconcile([old],{seedComplete:true});
  assert.equal(empty.view().active.roadId,old.id);assert.equal(empty.view().completed,0);
});

test('a changed route keeps its aligned built prefix and never teleports old work onto a new route',()=>{
  const clock=createVillageConstruction(),old=dry('lane',[point(0),point(100),point(200),point(300)]);
  clock.reconcile([old]);clock.advance(8400);
  const moved=dry('lane',[point(0),point(100),point(100,110),point(240,140)]);
  for (const candidate of [createVillageConstruction(clock.snapshot()),clock]) {
    candidate.reconcile([moved]);
    assert.deepEqual(candidate.view().roads[0].points,[point(0),point(100)]);
    assert.deepEqual(candidate.view().active.position,point(100));
    candidate.reconcile([dry('lane',[point(10,20),point(170,20)])]);
    assert.deepEqual(candidate.view().roads,[]);assert.deepEqual(candidate.view().active.position,point(10,20));
  }
});

test('both directions share one deck, retained only while a current route uses it',()=>{
  const clock=createVillageConstruction(),a=crossing('first'),b=crossing('second',true);
  clock.reconcile([a,b]);clock.advance(12_800);
  assert.ok(clock.view().completedRoadIds.has('first'));assert.equal(clock.view().active.roadId,'second');
  clock.reconcile([b]);assert.equal(clock.view().completedBridges.length,1);
  const resumed=createVillageConstruction(clock.snapshot());resumed.reconcile([b]);
  assert.equal(resumed.view().completedBridges.length,1);
  resumed.advance(3400);
  assert.equal(resumed.view().active.kind,'road');assert.deepEqual(resumed.view().active.position,point(100));
  resumed.advance(3400);assert.equal(resumed.view().bridges.length,1);
  resumed.reconcile([]);assert.equal(resumed.view().completedBridges.length,0);assert.equal(resumed.view().lastCompleted,null);
});

test('malformed deck geometry is rejected, corrupted saves are ignored, and large villages have a bounded receipt',()=>{
  const bad=crossing();bad.bridges[0].start=point(99);
  const clock=createVillageConstruction({version:1,routes:[['bad',Infinity,42],42,null]});
  clock.reconcile([bad]);assert.equal(clock.view().active,null);
  const long=Array.from({length:512},(_,i)=>point(i));
  clock.reconcile(Array.from({length:60},(_,i)=>dry(String(i),long)));clock.advance(2_000_000);
  assert.equal(clock.view().completed,40);assert.equal(clock.view().roads.length,40);
  assert.ok(JSON.stringify(clock.snapshot()).length<250_000);
});
