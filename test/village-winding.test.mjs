import test from 'node:test';
import assert from 'node:assert/strict';
import {village3DScene} from '../public/village-3d-scene.js';
import {districtLanes, villageFootways, outskirtsLanes, promenade, villageBridge} from '../public/village-lanes.js';
import {VILLAGE_PLACES} from '../public/village-world.js';
import {islandRouteWalkable} from '../public/world-island-travel.js';
import {roadWalkingRoute,closestRoadPoint} from '../public/world-road-walk.js';
import {staticMesh} from '../public/world-3d-mesh.js';
import {districtTerrainGeometry} from '../public/world-terrain.js';
import {PartyTravel} from '../public/world-travel.js';
import {sceneBuildingObstacles} from '../public/project-buildings.js';
import {paintTracks,paintMeadowBanks} from '../public/village-meadow.js';

const scene=village3DScene({population:96});
const constraints={water:scene.water,bridges:scene.bridges,obstacles:sceneBuildingObstacles(scene)};
const locations=[{x:490,y:430},...VILLAGE_PLACES.map(p=>p.entrance)];
test('all six trips through the village and their returns follow continuous, dry curves with the full party',()=>{
 assert.ok(islandRouteWalkable([...promenade,promenade[0]],scene.island,constraints));
 for(const a of locations)for(const b of locations){
  if(a===b)continue;
  const route=roadWalkingRoute(a,b,villageFootways);
  assert.ok(route.length>30);
  assert.deepEqual(route[0],a);
  assert.deepEqual(route.at(-1),b);
  assert.ok(islandRouteWalkable(route,scene.island,constraints));
  const party=new PartyTravel(a,4);
  party.go(route);
  let onDeck=false;
  for(let tick=0;tick<400&&party.route;tick++){
   party.advance(.15);
   for(const point of party.members){
    assert.ok(closestRoadPoint(point,villageFootways).distance<1e-5);
    if(point.x>villageBridge.x&&point.x<villageBridge.x+villageBridge.w){
     onDeck=true;
     assert.equal(point.y,villageBridge.y+villageBridge.h/2);
    }
   }
  }
  assert.equal(onDeck,(a.x>956)!==(b.x>956));
  assert.equal(party.route,null);
  for(const member of party.members)assert.ok(Math.hypot(member.x-b.x,member.y-b.y)<1e-5);
 }
});

test('drives join actual bends, and every main road keeps fields and trunks clear',()=>{
 const lanes=scene.roads.filter(r=>r.kind==='lane');
 for(const road of lanes){
  if(road.id.startsWith('home-'))assert.ok(closestRoadPoint(road.points.at(-1),villageFootways).distance<1e-5);
  for(const point of road.points){
   assert.ok(Number.isFinite(point.x)&&Number.isFinite(point.y));
   for(const item of scene.scenery.filter(p=>p.kind==='field')){
    const dx=Math.max(item.x-point.x,point.x-item.x-item.width,0);
    const dy=Math.max(item.y-point.y,point.y-item.y-item.depth,0);
    assert.ok(Math.hypot(dx,dy)>=road.width/2,road.id+' through '+item.id);
   }
  }
 }
 for(const tree of scene.scenery.filter(item=>['tree','pine'].includes(item.kind))){
  const near=closestRoadPoint(tree,lanes);
  assert.ok(near.distance>lanes[near.roadIndex].width/2+5*tree.size,tree.id);
  assert.ok(!scene.water.some(w=>tree.y>=w.top&&tree.y<w.bottom&&tree.x>w.left&&tree.x<w.right));
 }
});

test('the 3D lane surfaces face upwards even on tight cottage bends',()=>{
 const ground={bounds:scene.bounds,scenery:[]};
 const start=staticMesh({...ground,roads:[{points:[]}]}).length;
 for(const road of scene.roads.filter(r=>r.kind==='lane')){
  const mesh=staticMesh({...ground,roads:[road]});
  assert.equal(mesh.length-start,(road.points.length-1)*6*9,road.id);
  for(let i=start;i<mesh.length;i+=9)assert.ok(mesh[i+4]>.99,road.id+' folded at vertex '+(i-start)/9);
 }
});

test('each cottage in a translated district connects to both ends of the bridge',()=>{
 const {roads}=districtTerrainGeometry({x:1234,y:-567},{population:96});
 const deck=roads.find(r=>r.kind==='bridge').points;
 const exit=roads.find(r=>r.id==='east').points.at(-1);
 const drives=roads.filter(r=>r.id?.startsWith('home-'));
 assert.equal(drives.length,12);
 for(const drive of drives){
  const path=roadWalkingRoute(drive.points[0],exit,roads);
  const west=path.findIndex(p=>Math.hypot(p.x-deck[0].x,p.y-deck[0].y)<1e-5);
  assert.ok(west>0,drive.id);
  assert.deepEqual(path[west+1],deck[1],drive.id);
 }
});

function raster(bounds,fn){
 const width=bounds.right-bounds.left;
 let ink;
 fn({createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData:im=>{ink=im.data;},fillRect(){}});
 return (x,y)=>ink.slice(((y-bounds.top)*width+x-bounds.left)*4,((y-bounds.top)*width+x-bounds.left)*4+4);
}
test('packed earth crosses the district joins without reverting to straight strips',()=>{
 const roads=[...districtLanes().filter(r=>r.kind==='lane'),...outskirtsLanes];
 const box={left:-480,right:1480,top:-200,bottom:670};
 const at=raster(box,ctx=>paintTracks(ctx,roads,box));
 for(const road of roads)for(const p of road.points)
  assert.ok(at(Math.round(p.x),Math.round(p.y))[3]>200,road.id);
 for(const [x,y] of [[0,400],[316,0],[1000,401]])assert.equal(at(x,y)[3],255);
 for(const [x,y] of [[885,400],[1231,400],[310,-90],[500,230]])assert.equal(at(x,y)[3],0);
 assert.equal(at(1231,350)[3],255);
});
test('bank and shallow river color stay fixed across the edge of a camera crop',()=>{
 const sample=left=>{
  const box={left,right:1310,top:0,bottom:600};
  return raster(box,ctx=>paintMeadowBanks(ctx,box));
 };
 const a=sample(0),b=sample(140);
 for(const x of [330,530,806,884,971])assert.deepEqual(a(x,400),b(x,400));
 const water=a(884,400),grass=a(806,400);
 assert.equal(a(530,400)[3],0);
 assert.ok(grass[3]>0&&grass[3]<water[3]);
 assert.ok(water[2]>water[0]&&grass[1]>grass[2]);
});
