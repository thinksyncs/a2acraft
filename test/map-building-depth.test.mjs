import test from 'node:test';
import assert from 'node:assert/strict';
import {rasterizeBuilding} from '../public/map-building-depth.js';
import {projectedModelFaces,buildingProjection,drawMapBuilding,drawIntoTerrainBitmap,mapBuildingBounds} from '../public/world-map-models.js';
import {buildingMesh} from '../public/world-building-model.js';
import {facilityModel,projectModel} from '../public/world-model-descriptors.js';
import {VILLAGE_PLACES} from '../public/village-world.js';

const imageData=(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4)});
function render(faces) {
  const image=imageData(200,250),pixels=image.data;
  rasterizeBuilding(image,faces,-100,-180,1,buildingProjection.y);
  return (x,y)=>[...pixels.slice(((y+180)*200+x+100)*4,((y+180)*200+x+100)*4+4)];
}

test('overlapping triangles resolve by depth at each pixel, independent of painter order',()=>{
  const points=[[0,0],[24,0],[0,24]];
  const roof={points,rgb:[1,2,3],heights:[10,40,40]};
  const wall={points,rgb:[4,5,6],heights:[20,20,20]};
  for(const faces of [[roof,wall],[wall,roof]]){
    const sample=render(faces);
    assert.deepEqual(sample(2,2),[4,5,6,255]);
    assert.deepEqual(sample(2,14),[1,2,3,255]);
    assert.deepEqual(sample(0,-1),[0,0,0,0]);
  }
});

test('the finished house has a continuous roof over the beams and a visible door',()=>{
  const model=projectModel({conversationId:'sample',x:0,y:24,stage:'complete'}),mesh=[];
  buildingMesh(mesh,model);
  const at=render(projectedModelFaces(mesh,buildingProjection));
  // Follow the pitch across the left slope, leaving the gable and trim outside.
  for(let x=-model.width/2;x<-6;x++){
    const h=model.height+4+model.height*.42*(1-Math.abs(x+.5)/(model.width/2+4));
    for(let z=-model.depth/2+2; z<model.depth/2-2;z++){
      const y=Math.floor(z-h*buildingProjection.y);
      const [r,g,b,a]=at(x,y);
      assert.ok(b>r&&g>r&&a===255,'no exposed rafters, cracks or transparent seams at '+x+','+y);
    }
  }
  const [r,g,b,a]=at(0,21);
  assert.ok(r>b&&r>=g&&a===255,'door is visible at the path center');
});

test('the tavern roof window clears its main ridge and both shops keep their path anchors',()=>{
  for(const place of VILLAGE_PLACES.filter(p=>p.id==='tavern'||p.id==='weapon')){
    const model=facilityModel(place);
    assert.equal(model.kind,place.id);
    assert.equal(model.x,place.entrance.x);
    assert.equal(model.y+model.depth/2,place.y+10);
    if(place.id==='tavern'){
      const mesh=[];
      buildingMesh(mesh,{...model,x:0,y:0});
      const at=render(projectedModelFaces(mesh,buildingProjection));
      const y=Math.floor(model.depth*.42+1.9-(model.height*1.36+8)*buildingProjection.y);
      const [r,g,b,a]=at(2,y);
      assert.ok(r>g && g>b && g>140 && a===255,'lit roof window is visible');
    }
  }
});

test('a terrain bitmap and a walking view use the same depth-resolved sprite in either order',t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'OffscreenCanvas');
  let rasters=0;
  class Canvas {
    constructor(width,height){this.width=width;this.height=height;}
    getContext(){return {createImageData:imageData,putImageData:image=>{this.image=image;rasters++;}};}
  }
  Object.defineProperty(globalThis,'OffscreenCanvas',{value:Canvas,configurable:true});
  t.after(()=>original?Object.defineProperty(globalThis,'OffscreenCanvas',original):delete globalThis.OffscreenCanvas);
  const images=[];
  const target={createImageData:imageData,save(){},restore(){},beginPath(){},ellipse(){},fill(){},translate(){},
    drawImage:(canvas,...bounds)=>images.push({canvas,bounds})};
  for(const terrainFirst of [true,false]){
    const model=projectModel({conversationId:'sample',x:0,y:24,stage:'complete'});
    // Keep different finishes in the two trials so each starts with a cold cache.
    if(!terrainFirst)model.color='#876543';
    const start=rasters,draw=()=>drawMapBuilding(target,model);
    if(terrainFirst){drawIntoTerrainBitmap(draw);draw();}
    else{draw();drawIntoTerrainBitmap(draw);}
    const [{canvas,bounds},second]=images.splice(0);
    assert.equal(second.canvas,canvas);
    assert.equal(rasters,start+1);
    const [left,top,width,height]=bounds;
    assert.deepEqual(mapBuildingBounds(model),{left,top,right:left+width,bottom:top+height});
    const {data,width:stride}=canvas.image;
    const index=(Math.floor((-52.5-top)*3)*stride+Math.floor((-45.5-left)*3))*4;
    assert.ok(data[index+2]>data[index]&&data[index+3]===255,'tiles cover the roof base');
    for(let i=0;i<140;i++)drawMapBuilding(target,{...model,x:i,title:String(i),id:'plot-'+i});
    assert.equal(rasters,start+1,'moving or renaming projects does not regenerate identical buildings');
    images.length=0;
  }
});
