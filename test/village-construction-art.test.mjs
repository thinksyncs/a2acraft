import test from 'node:test';
import assert from 'node:assert/strict';
import {constructionCrew, paintConstructionBridges} from '../public/village-construction-art.js';
import {constructionMesh, peopleMesh} from '../public/world-3d-mesh.js';
import {village3DScene} from '../public/village-3d-scene.js';

const bridge = {id:'span', roadId:'river-road', start:{x:110,y:40}, end:{x:10,y:40}, width:18};
const active = {roadId:'river-road', kind:'bridge', position:{x:58,y:40}, direction:{x:-1,y:0}};
function horizontalExtent(vertices) {
  let min = Infinity, max = -Infinity;
  for (let index=0; index<vertices.length; index+=9) {
    min = Math.min(min, vertices[index]);
    max = Math.max(max, vertices[index]);
  }
  return [min,max];
}

test('2D timberwork and 3D mesh follow the built length from either bank, before a permanent deck reaches the far side',()=>{
  for (const [start,end] of [[bridge.start,bridge.end],[bridge.end,bridge.start]]) {
    for (const built of [0,.12,.5,1]) {
      const part = {...bridge,start,end,built};
      let x=0,direction=0, min=Infinity,max=-Infinity;
      const materials = new Set();
      const canvas = {save(){},restore(){},translate(value){x=value;},rotate(angle){direction=angle;},
        fillRect(left,top,width){const edge=x+Math.cos(direction)*left;
          const other=edge+Math.cos(direction)*width;min=Math.min(min,edge,other);max=Math.max(max,edge,other);
          materials.add(this.fillStyle);}};
      paintConstructionBridges(canvas,[part]);
      const vertices = constructionMesh([part]);
      if (!built) {assert.equal(materials.size,0);assert.equal(vertices.length,0);continue;}
      const front = start.x + (end.x - start.x) * built;
      const bounds = [Math.min(start.x,front),Math.max(start.x,front)];
      assert.deepEqual([min,max].map(Math.round),bounds);
      assert.deepEqual(horizontalExtent(vertices),bounds);
      assert.ok(materials.has('#654c36'), 'pile');
      assert.ok(materials.has('#b08a56'), 'deck');
      assert.ok(materials.has('#e1c48e'), 'rail');
    }
  }
  assert.equal(constructionMesh([{...bridge,built:1,existing:true}]).length,0);
});

test('dry road construction mesh stops at its projected tip and no crew remains on completion',()=>{
  const route = {roadId:active.roadId, points:[{x:1,y:20},{x:43,y:20}], width:12, rounded:false};
  assert.deepEqual(horizontalExtent(constructionMesh([route])),[1,43]);
  const first = constructionCrew(active,0,true), working = constructionCrew(active,400,true);
  assert.equal(first.length,2);
  assert.ok(first.every(person=>person.x>=active.position.x && person.x<active.position.x+25));
  assert.notDeepEqual(peopleMesh(first),peopleMesh(working));
  assert.deepEqual(constructionCrew(active,0,false),constructionCrew(active,400,false));
  assert.deepEqual(constructionCrew(null,0,true),[]);
  const view = {roads:[route],bridges:[{...bridge,built:.5}],active};
  const scene = village3DScene({construction:view,time:400});
  assert.deepEqual(scene.people.filter(person=>person.kind==='builder'),working);
  assert.ok(!scene.roads.includes(route), 'changing construction must not rebuild the static ground mesh');
  assert.equal(scene.construction,view);
});
