import test from 'node:test';
import assert from 'node:assert/strict';
import {createVillageRoadRouter, roadRouteIsSafe} from '../public/village-road-routing.js';
import {islandRouteWalkable} from '../public/world-island-travel.js';

const bounds={left:-400,right:800,top:-500,bottom:800};
const island={bounds,gridSize:50,landPatches:[bounds],
  coast:[{x:-400,y:-500},{x:800,y:-500},{x:800,y:800},{x:-400,y:800}]};
const stream=[{left:120,right:178,top:-450,bottom:780}];
const a={x:0,y:160}, b={x:360,y:225};
const make=(props={})=>createVillageRoadRouter({island,water:stream,...props});

test('surveyed road crosses straight between two dry banks; only the completed deck makes it walkable',()=>{
  for(const [from,to] of [[a,b],[b,a]]) {
    const router=make(), route=router.plan(from,to,23,'village walk');
    const [bridge]=route.bridges;
    assert.equal(route.bridges.length,1);
    assert.equal(bridge.existing,false);
    assert.equal(bridge.startIndex+1,bridge.endIndex);
    assert.deepEqual(route.points[bridge.startIndex],bridge.start);
    assert.deepEqual(route.points[bridge.endIndex],bridge.end);
    assert.equal(bridge.start.y,bridge.end.y);
    assert.ok(bridge.x<120 && bridge.x+bridge.w>178);
    assert.ok(bridge.w<135 && bridge.h>=23);
    assert.equal(roadRouteIsSafe(route.points,23,island,{water:stream,bridges:[bridge]}),true);
    assert.equal(islandRouteWalkable(route.points,island,{water:stream}),false);
    assert.deepEqual(router.plan(from,to,23,'village walk'),route);
  }
});

test('nearby permanent timber deck is used before adding a new crossing',()=>{
  const deck={x:90,y:180,w:120,h:38};
  const route=make({bridges:[deck]}).plan(a,b,22,'existing');
  assert.equal(route.bridges.length,1);
  assert.equal(route.bridges[0].existing,true);
  assert.equal(route.bridges[0].x,deck.x);
  assert.ok(roadRouteIsSafe(route.points,22,island,{water:stream,bridges:[deck]}));
  const tooNarrow={...deck,h:8};
  assert.equal(make({bridges:[tooNarrow]}).plan(a,b,22,'no duplicate'),null);
});

test('survey declines broad water, wet landings, parallel canals, remote destinations and duplicate new crossings',()=>{
  const wide=[{left:90,right:280,top:-500,bottom:800}];
  assert.equal(make({water:wide}).plan(a,b,20,''),null);
  const marsh={left:95,right:200,top:-480,bottom:770};
  assert.equal(make({obstacles:[marsh]}).plan(a,b,20,''),null);
  const disconnected={...island,landPatches:[{...bounds,right:110},{...bounds,left:190}]};
  assert.equal(make({island:disconnected}).plan(a,b,20,''),null);
  const via=make().plan(a,b,20,'');
  assert.equal(make().plan(a,b,20,'',{plannedBridges:via.bridges}),null);
  const same=make().plan(a,{x:0,y:320},20,'');
  assert.deepEqual(same.bridges,[]);
  assert.equal(make().plan(a,{x:5000,y:100},20,''),null);
});

test('dry route rounds a building and can join an existing junction without drifting off the safe land',()=>{
  const junction={x:105,y:22};
  const direct=make({water:[],roads:[{points:[junction,{x:105,y:120}]}]}).plan({x:0,y:0},{x:250,y:0},16,'j');
  assert.ok(direct.points.some(p=>p.x===junction.x&&p.y===junction.y));
  const rock={left:85,right:150,top:-22,bottom:25};
  const route=make({obstacles:[rock],water:[]}).plan({x:0,y:0},{x:250,y:0},16,'detour');
  assert.ok(route.points.length>2);
  assert.ok(roadRouteIsSafe(route.points,16,island,{obstacles:[rock]}));
});
