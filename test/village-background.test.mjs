import test from 'node:test';
import assert from 'node:assert/strict';
import {drawVillageIslandBackground,drawVillageWorld} from '../public/village-art.js';
import {villageIsland} from '../public/village-3d-scene.js';

const context = () => {
  const calls=[],stack=[];let matrix={a:1,b:0,c:0,d:1,e:0,f:0};
  const ctx=new Proxy({calls,measureText:text=>({width:String(text).length*6}),
    getTransform:()=>({...matrix}),
    setTransform(a,b,c,d,e,f){matrix={a,b,c,d,e,f};calls.push({key:'setTransform',args:[a,b,c,d,e,f]});},
    scale(x,y){matrix.a*=x;matrix.d*=y;calls.push({key:'scale',args:[x,y]});},
    translate(x,y){matrix.e+=matrix.a*x;matrix.f+=matrix.d*y;calls.push({key:'translate',args:[x,y]});},
    save(){stack.push({...matrix});calls.push({key:'save',args:[]});},
    restore(){matrix=stack.pop()||matrix;calls.push({key:'restore',args:[]});}},{
    get:(target,key)=>key in target?target[key]:(...args)=>calls.push({key,args}),
  });
  return ctx;
};

test('distant village terrain builds one bounded bitmap and reuses it across frames and cameras',t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'OffscreenCanvas'),allocated=[];
  class Canvas {
    constructor(width,height){this.width=width;this.height=height;this.context=context();allocated.push(this);}
    getContext(){return this.context;}
  }
  Object.defineProperty(globalThis,'OffscreenCanvas',{value:Canvas,writable:true,configurable:true});
  t.after(()=>original?Object.defineProperty(globalThis,'OffscreenCanvas',original):delete globalThis.OffscreenCanvas);
  const island=structuredClone(villageIsland()),screen=context();
  drawVillageIslandBackground(screen,island,{population:87});
  const count=allocated.length,operations=allocated.reduce((sum,c)=>sum+c.context.calls.length,0);
  assert.ok(count>0&&count<=2,'background plus the existing village-core cache, never hundreds of tile canvases');
  assert.ok(allocated.every(c=>c.width<=1400&&c.height<=1400),'bitmap dimensions are bounded');
  for(let i=0;i<24;i++){
    screen.setTransform(.08+i*.002,0,0,.08+i*.002,i*9,i*-7);
    drawVillageIslandBackground(screen,island,{population:88});
  }
  assert.equal(allocated.length,count,'panning and repeated frames do not allocate terrain');
  assert.equal(allocated.reduce((sum,c)=>sum+c.context.calls.length,0),operations,'static artwork is not regenerated');
  const images=screen.calls.filter(call=>call.key==='drawImage');
  assert.equal(images.length,25,'each frame paints a single static image');
  const bounds=island.bounds;
  for(const call of images)assert.deepEqual(call.args.slice(1),[bounds.left,bounds.top,bounds.right-bounds.left,bounds.bottom-bounds.top]);
  drawVillageIslandBackground(screen,island,{population:89});
  assert.ok(allocated.length>count,'new homes invalidate the static image');
  const afterHomes=allocated.length;
  island.coast=structuredClone(island.coast);
  island.coast[0].x+=2;
  drawVillageIslandBackground(screen,island,{population:89});
  assert.ok(allocated.length>afterHomes,'a changed coast invalidates an island object reused by the caller');
  const afterShape=allocated.length;
  drawVillageIslandBackground(screen,island,{population:89});
  assert.equal(allocated.length,afterShape,'the updated coast is cached again');
});

test('foreground rendering can omit static terrain without omitting current project buildings',()=>{
  const empty=context();
  drawVillageWorld(empty,{terrainVisible:false,motion:false});
  assert.equal(empty.calls.filter(call=>call.key==='drawImage'||call.key==='fillRect').length,0);
  const building=context();
  drawVillageWorld(building,{terrainVisible:false,motion:false,projects:[{
    conversationId:'work',title:'工房',stage:'building',seed:7,x:230,y:180,
  }]});
  assert.ok(building.calls.some(call=>call.key==='fill')||building.calls.some(call=>call.key==='drawImage'),
    'the current construction model still draws above the cached land');
  assert.ok(building.calls.some(call=>call.key==='translate'&&call.args[0]===230&&call.args[1]===156),
    'the construction model is anchored at its shared project coordinates');
  assert.ok(building.calls.filter(call=>call.key==='drawImage').length<=1,
    'only a cached building sprite may be painted; static terrain is not painted a second time');
});

test('close cameras paint the same river and forest at village resolution across the southern border',t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'OffscreenCanvas'),allocated=[];
  class Canvas {
    constructor(width,height){this.width=width;this.height=height;this.context=context();allocated.push(this);}
    getContext(){return this.context;}
  }
  Object.defineProperty(globalThis,'OffscreenCanvas',{value:Canvas,configurable:true});
  t.after(()=>original?Object.defineProperty(globalThis,'OffscreenCanvas',original):delete globalThis.OffscreenCanvas);
  const island=structuredClone(villageIsland()),overview=context(),close=context();
  drawVillageIslandBackground(overview,island,{population:8});
  const atlas=overview.calls.find(call=>call.key==='drawImage').args[0];
  const viewport={left:400,right:1150,top:440,bottom:940,zoom:1};
  drawVillageIslandBackground(close,island,{population:8,viewport});
  const images=close.calls.filter(call=>call.key==='drawImage');
  assert.ok(!images.some(call=>call.args[0]===atlas),'the close view never enlarges the whole-island thumbnail');
  const woods=images.find(call=>call.args[1]<-900&&call.args[2]<-900);
  assert.ok(woods&&woods.args.length===3,'nearby woods are drawn at native world scale');
  assert.ok(close.calls.some(call=>call.key==='lineTo'&&call.args[1]>640&&call.args[0]>800&&call.args[0]<1000),
    'the real river bank continues south of the 640-unit village seam');
  const next=context(),count=allocated.length;
  drawVillageIslandBackground(next,island,{population:8,viewport:{...viewport,top:620,bottom:1120}});
  assert.ok(next.calls.some(call=>call.key==='drawImage'&&call.args[0]===woods.args[0]),'moving the camera reuses the high-resolution forest');
  assert.equal(allocated.length,count);
});

test('a conversation clearing shades each dry patch without painting outside its reserved footprint',()=>{
  const screen=context(),stops=[],drawn=[];
  screen.createRadialGradient=()=>({addColorStop:(at,color)=>stops.push([at,color])});
  screen.fillRect=(x,y,w,h)=>{
    const m=screen.getTransform();
    drawn.push([m.a*x+m.e,m.d*y+m.f,m.a*w,m.d*h]);
  };
  const patches=[{left:85,right:133,top:115,bottom:131},
    {left:69,right:149,top:131,bottom:177},{left:85,right:133,top:177,bottom:193}];
  drawVillageWorld(screen,{terrainVisible:false,motion:false,clearings:[{
    id:'conversation-clearing:a',kind:'clearing',color:'#829650',patches}]});
  assert.deepEqual(stops[0],[0,'#829650']);
  assert.deepEqual(stops.at(-1),[1,'#78924f']);
  assert.deepEqual(drawn.map(row=>row.map(Math.round)),patches.map(p=>[p.left,p.top,p.right-p.left,p.bottom-p.top]));
});

test('a single world-aligned meadow covers the outer island and the visible dry strips of a work plot',t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'OffscreenCanvas'),textures=[];
  class Canvas {
    constructor(width,height){this.width=width;this.height=height;}
    getContext(){return {fillRect(){},putImageData(image){textures.push(image);}};}
  }
  Object.defineProperty(globalThis,'OffscreenCanvas',{value:Canvas,configurable:true});
  t.after(()=>original?Object.defineProperty(globalThis,'OffscreenCanvas',original):delete globalThis.OffscreenCanvas);
  const screen=context(),pattern={},covered=[];
  let patterns=0;
  screen.createImageData=(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4)});
  screen.createPattern=(canvas,repeat)=>{
    assert.equal(repeat,'repeat');
    assert.ok(canvas.width<=1024&&canvas.height<=1024);
    patterns++;
    return pattern;
  };
  screen.createRadialGradient=()=>({addColorStop(){}});
  screen.fillRect=function(...box){
    if(this.fillStyle===pattern)covered.push({box,transform:this.getTransform()});
  };
  const viewport={left:3750,right:4350,top:-1700,bottom:-1200,zoom:1};
  const island={bounds:{left:-6000,right:6000,top:-4000,bottom:4000}};
  const patches=[{left:3854,right:3966,top:-1600,bottom:-1584},
    {left:3838,right:3982,top:-1584,bottom:-1450},{left:3854,right:3966,top:-1450,bottom:-1434}];
  const clearings=[{id:'conversation-clearing:work',patches},
    {id:'conversation-clearing:far',patches:[{left:0,right:150,top:0,bottom:180}]}];
  for(const dx of [0,80]){
    const view={...viewport,left:viewport.left+dx,right:viewport.right+dx};
    screen.setTransform(1,0,0,1,-view.left,-view.top);
    drawVillageIslandBackground(screen,island,{viewport:view});
    drawVillageWorld(screen,{backgroundPainted:true,viewport:view,clearings,motion:false,outskirtsVisible:false});
    const frame=covered.splice(0);
    assert.deepEqual(frame.map(fill=>fill.box),[[view.left,view.top,600,500],
      ...patches.map(p=>[p.left,p.top,p.right-p.left,p.bottom-p.top])]);
    assert.ok(frame.every(fill=>fill.transform.a===1&&fill.transform.d===1&&
      fill.transform.e===-view.left&&fill.transform.f===-view.top),'the clearing keeps the island grain at world scale');
  }
  assert.equal(patterns,1);
  assert.equal(textures.length,1,'no texture rebuild on camera movement');
  const {data,width,height}=textures[0],tones=new Set();
  for(let i=0;i<data.length;i+=4*137){
    assert.equal(data[i+3],255);
    tones.add(data[i+1]);
  }
  assert.ok(tones.size>=32,'visible variation in the pasture');
  const green=(x,y)=>data[(y*width+x)*4+1];
  for(let i=0;i<width;i+=17){
    assert.ok(Math.abs(green(0,i)-green(width-1,i))<20);
    assert.ok(Math.abs(green(i,0)-green(i,height-1))<20);
  }
});

test('the market road covers the lot apron, and only nearby lot changes rebuild the valley',t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'OffscreenCanvas');
  class Canvas {
    constructor(width,height){this.width=width;this.height=height;this.context=context();}
    getContext(){return this.context;}
  }
  Object.defineProperty(globalThis,'OffscreenCanvas',{configurable:true,value:Canvas});
  t.after(()=>original?Object.defineProperty(globalThis,'OffscreenCanvas',original):delete globalThis.OffscreenCanvas);
  const viewport={left:120,right:720,top:0,bottom:550,zoom:1};
  const lot={id:'conversation-clearing:work',patches:[{left:318,right:462,top:270,bottom:436}]};
  const far={id:'conversation-clearing:far',patches:[{left:4500,right:4570,top:10,bottom:90}]};
  function frame(clearings){
    const screen=context();
    drawVillageIslandBackground(screen,villageIsland(),{population:1,viewport,clearings});
    const road=screen.calls.find(c=>c.key==='drawImage'&&c.args[1]===-700);
    assert.ok(road);
    if(clearings.includes(lot)){
      const apron=screen.calls.findIndex(c=>c.key==='translate'&&c.args[0]===390&&c.args[1]===353);
      assert.ok(apron>=0 && apron<screen.calls.indexOf(road),'a clearing must never erase a street');
    }
    return road.args[0];
  }
  const empty=frame([]),occupied=frame([lot]);
  assert.notEqual(occupied,empty);
  assert.equal(frame([lot,far]),occupied);
  assert.equal(frame([structuredClone(lot)]),occupied);
  assert.notEqual(frame([]),occupied);
});
