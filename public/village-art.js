import {worldText} from './i18n-world.js';
import {drawMapBuilding,drawMapPerson,drawMapScenery,drawIntoTerrainBitmap} from './world-map-models.js';
import {projectModel,facilityModel,cottageModel,characterPose} from './world-model-descriptors.js';
import {VILLAGE_PLACES,VILLAGE_WORLD} from './village-world.js';
import {biomeLandmarks} from './world-biomes.js';
import {biomeColorField} from './world-biome-blend.js';
import {mainAgentLabel} from './village-delegates.js';
import {meadowPattern,paintMeadowBanks,paintTracks,understory} from './village-meadow.js';
import {districtLanes} from './village-lanes.js';
import {drawRoadNetwork} from './world-road-art.js';
import {constructionCrew, paintConstructionBridges} from './village-construction-art.js';
import {sceneryOutsideClearings, districtScenery, villageRiverBanks, villageRiverSection, villageBridge, villageOutskirtsGeometry, villageSurroundingsScenery} from './world-terrain.js';
export {drawWorldHydrology,drawWorldHydrologyOutlets,drawWorldBridges} from './world-hydrology-art.js';

// Original canvas artwork. The settlement occupies a 1000 × 640 clearing in a
// larger world; the caller owns camera and device-pixel scaling.
const WIDTH=1000,HEIGHT=640;
const grass=['#718e4c','#789451','#819b55','#6e8a48','#8b9f5c'];
const clothing=['#cfaa5b','#7895ae','#c36e56','#af8ba3','#789b6c','#e0c7a1','#687b9e','#a6bfb0'];
const objectLayers={project:0,marker:1,resident:2,adventurer:3,builder:3};
let cachedBackground=null,cachedHomes=-1,cachedPlots="";
const outskirtsBounds={left:-700,top:-440,right:1780,bottom:780};
const surroundingTiles=new Map(),TILE=256,MAX_SURROUNDING_TILES=128;
const islandBackgrounds=new WeakMap();
const integer=value=>Number(value)||0;
const seedOf=value=>{
 if(Number.isFinite(Number(value)))return Number(value)>>>0;
 let result=2166136261;for(const char of String(value??''))result=Math.imul(result^char.charCodeAt(0),16777619);return result>>>0;
};
export function worldPersonColor(item,{hero=false,party=false,index=0,squadSeed}={}){
 if(item.nativeColor||item.color)return item.nativeColor||item.color;
 if(hero)return index===0?'#e7be70':index%2?'#739cb6':'#a17da9';
 if(party)return ['#7ca7ac','#a28cad','#91aa70'][(seedOf(squadSeed)+index)%3];
 return clothing[seedOf(item.seed??item.conversationId)%clothing.length];
}
function random(seed){let value=seed>>>0;return ()=>{value=(Math.imul(value,1664525)+1013904223)>>>0;return value/4294967296;};}
function rect(ctx,color,x,y,w,h){ctx.fillStyle=color;ctx.fillRect(integer(x),integer(y),integer(w),integer(h));}
function polygon(ctx,color,points){ctx.fillStyle=color;ctx.beginPath();points.forEach(([x,y],i)=>i?ctx.lineTo(integer(x),integer(y)):ctx.moveTo(integer(x),integer(y)));ctx.closePath();ctx.fill();}
function ellipse(ctx,color,x,y,rx,ry){ctx.fillStyle=color;ctx.beginPath();ctx.ellipse(integer(x),integer(y),rx,ry,0,0,Math.PI*2);ctx.fill();}
function line(ctx,color,x1,y1,x2,y2,width=2){ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();ctx.moveTo(integer(x1),integer(y1));ctx.lineTo(integer(x2),integer(y2));ctx.stroke();}

// The same world heading is used by the 3D scene: north is 0, east is PI/2.
// Four pixel profiles keep a conversation's facing readable at map scale.



function tree(ctx,x,y,size=1,tone=0){drawMapScenery(ctx,{kind:'tree',x,y,size,tone});}
function pine(ctx,x,y,size=1){drawMapScenery(ctx,{kind:'pine',x,y,size});}
function rock(ctx,x,y,size=1){drawMapScenery(ctx,{kind:'rock',x,y,size});}
function railFence(ctx,points){
 for(let i=1;i<points.length;i++){
  const [ax,ay]=points[i-1],[bx,by]=points[i],n=Math.ceil(Math.hypot(bx-ax,by-ay)/16);
  line(ctx,'#45533055',ax+2,ay+1,bx+2,by+1,4);
  for(const h of [3,8]){
   line(ctx,'#78502e',ax,ay-h,bx,by-h,3);
   line(ctx,'#daad6a',ax,ay-h-1,bx,by-h-1,1.6);
  }
  for(let j=0;j<=n;j++){
   const a=ax+(bx-ax)*j/n,b=ay+(by-ay)*j/n;
   rect(ctx,'#654129',a-1,b-11,4,13);rect(ctx,'#b88749',a-1,b-11,2,11);rect(ctx,'#f3cc88',a-1,b-12,4,2);
  }
 }
}
function field(ctx,x,y,w=92,h=48,kind=0){
 const rng=random(cellSeed(x,y,31));
 polygon(ctx,'#5c7538',[[x-4,y],[x+w,y-5],[x+w+6,y+h],[x,y+h+6]]);
 rect(ctx,'#795832',x,y,w,h);
 for(let row=5;row<h;row+=8){
  line(ctx,'#9c7642',x+2,y+row+1,x+w-2,y+row-1,5);
  for(let col=4;col<w-2;col+=kind?3:7){
   const a=x+col+rng()*2,b=y+row+rng()*3-2*col/w;
   rect(ctx,'#604425',a-1,b-2,5,3);
   if(kind){
    const height=5+rng()*5;
    rect(ctx,'#b1812b',a-1,b-height,3,height);
    rect(ctx,rng()>.6?'#ffc255':'#e9a93e',a-1,b-height,2,height*.67);
    rect(ctx,rng()>.6?'#ffdf87':'#ffd15e',a-2,b-height-2,3,4);
   }else{
    rect(ctx,'#395726',a-3,b-4,7,5);rect(ctx,'#70a242',a-2,b-6,5,5);
    rect(ctx,rng()>.5?'#a9cc51':'#91bf45',a-3,b-6,3,3);rect(ctx,'#639038',a+1,b-6,3,3);
   }
  }
 }
 railFence(ctx,[[x-3,y+3],[x-3,y+h+4],[x+w*.62,y+h+4]]);
}
function cottage(ctx,x,y,tone=0){drawMapBuilding(ctx,cottageModel({x,y,tone}));}
function well(ctx,x,y){
 ellipse(ctx,'#3c513660',x+2,y+7,20,7);
 rect(ctx,'#718276',x-12,y-2,24,14);rect(ctx,'#b9b99b',x-14,y-5,28,8);rect(ctx,'#3d696b',x-9,y-5,18,5);
 rect(ctx,'#b1a580',x-12,y+4,10,3);rect(ctx,'#889d8d',x+1,y+7,10,3);
 rect(ctx,'#6e5438',x-16,y-27,4,33);rect(ctx,'#9a774b',x+12,y-27,4,33);
 polygon(ctx,'#715b3e',[[x-24,y-24],[x,y-43],[x+24,y-24],[x+20,y-21],[x-22,y-21]]);
 polygon(ctx,'#ab8652',[[x-21,y-25],[x,y-41],[x+19,y-25]]);rect(ctx,'#cfaa68',x-10,y-29,19,2);
 line(ctx,'#bdad7e',x,y-25,x,y-7,1);rect(ctx,'#9d784c',x-4,y-12,8,6);
}


function drawTerrainScenery(ctx,items){
 for(const item of items){
  if(item.kind==='tree'||item.kind==='pine')understory(ctx,item.x,item.y,item.size||1);
  if(item.kind==='field')field(ctx,item.x,item.y,item.w,item.h,item.tone);
  else if(item.kind==='cottage')cottage(ctx,item.x,item.y,item.tone);
  else if(item.kind==='well')well(ctx,item.x,item.y);
  else if(item.kind==='tree')tree(ctx,item.x,item.y,item.size,item.tone);
  else if(item.kind==='pine')pine(ctx,item.x,item.y,item.size);
  else if(item.kind==='rock')rock(ctx,item.x,item.y,item.size);
  else if(item.kind==='signpost'){
   const {x,y,width,height,direction}=item,top=y-height;
   rect(ctx,'#715738',x-2,top,4,height);rect(ctx,'#c8a66a',x-width/2,top,width,12);rect(ctx,'#e1c18b',x-width/2,top,width,2);
   if(direction){
    line(ctx,'#715b38',x-11,top+6,x+11,top+6,2);
    line(ctx,'#715b38',x+direction*12,top+6,x+direction*6,top+2,2);
    line(ctx,'#715b38',x+direction*12,top+6,x+direction*6,top+10,2);
   }else{
    line(ctx,'#5f5c47',x-7,top+5,x+7,top+15,2);line(ctx,'#5f5c47',x+7,top+5,x-7,top+15,2);
   }
  }
 }
}

const biomePaintings = new WeakMap();
function biomePainting(field) {
 if (biomePaintings.has(field)) return biomePaintings.get(field);
 const pixels = 14, w = field.width * pixels, h = field.height * pixels;
 const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w,h) : globalThis.document?.createElement('canvas');
 if (!canvas) return null;
 canvas.width = w; canvas.height = h;
 const context = canvas.getContext('2d'), image = context?.createImageData?.(w,h);
 if (!image?.data) return null;
 for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
  const gx = field.left + (x+.5)/pixels, gy = field.top + (y+.5)/pixels;
  if (!field.cell(Math.floor(gx),Math.floor(gy))) continue;
  const rgb = field.sample(gx*field.step,gy*field.step), index = (y*w+x)*4;
  image.data[index]=rgb[0]; image.data[index+1]=rgb[1]; image.data[index+2]=rgb[2]; image.data[index+3]=255;
 }
 context.putImageData(image,0,0);
 biomePaintings.set(field, canvas);
 return canvas;
}

export function drawWorldBiomes(ctx,biomes,{left=-Infinity,right=Infinity,top=-Infinity,bottom=Infinity,meadow=false}={}){
 if(!biomes)return;
 const visible=item=>item.x+item.width>=left&&item.x<=right&&item.y+item.depth>=top&&item.y<=bottom;
 const field=biomeColorField(biomes), painting=field && biomePainting(field);
 if(painting){
  ctx.save();
  ctx.imageSmoothingEnabled=true;
  if(meadow)ctx.globalAlpha=.82;
  ctx.drawImage(painting,field.left*field.step,field.top*field.step,field.width*field.step,field.height*field.step);
  ctx.restore();
 }else for(const patch of biomes.ground||[])if(visible(patch))rect(ctx,patch.color,patch.x,patch.y,patch.width,patch.depth);
 for(const patch of biomes.scenery||[])if(visible(patch))for(const item of biomeLandmarks(patch)){
  drawMapScenery(ctx,item);
 }
}
function plantBorder(ctx,x,y,n,rng){
 const colors=['#ffcb64','#fff1bb','#ee9478','#edd7ff'];
 for(let i=0;i<n;i++){
  const a=x+i*6,b=y+Math.floor(rng()*5);
  ellipse(ctx,'#496a3d93',a+1,b+1,5,3);
  rect(ctx,'#68934d',a-2,b-4,5,4);
  rect(ctx,'#a6bc64',a-3,b-3,3,2);
  rect(ctx,colors[(i+Math.floor(rng()*2))%colors.length],a,b-5,3,3);
 }
}
function villageFestival(ctx,homes){
 const rng=random(9227);
 for(const points of [
  [[-487,373],[-470,380],[-442,382]],[[-398,382],[-373,388],[-353,380]],
  [[-198,449],[-163,451],[-139,460]],[[394,-96],[424,-90],[450,-86],[472,-95]],
  [[478,-16],[501,-27],[524,-48],[533,-77]],[[1102,386],[1139,376],[1176,349]],
  [[1267,391],[1294,399],[1332,418]],[[687,449],[730,443],[763,427]],
  [[374,534],[404,543],[433,557],[462,553]],[[177,243],[205,228],[245,221]],
  [[459,261],[480,273],[517,272]],[[566,313],[592,303],[612,299]]
 ])railFence(ctx,points);
 for(const [x,y] of [[-477,372],[-397,377],[424,-95],[491,-36],[1286,390],[686,442],[442,465],[521,466]]){
  plantBorder(ctx,x,y,5,rng);
 }
 for(const [x,y] of [[368,272],[208,292],[707,280],[529,301],[378,467],[552,510],[689,463],[244,488]]){
  ellipse(ctx,'#61854040',x,y,35,16);
  for(let i=0;i<15;i++){
   const a=x+rng()*58-29,b=y+rng()*22-12;
   rect(ctx,'#a3b760',a,b+2,4,2);
   rect(ctx,i%2?'#fff9c3':'#f1b6a9',a,b,2,2);
  }
 }
 // A little rest at the end of the southern footpath.
 ellipse(ctx,'#a4a75d92',500,647,41,18);
 ellipse(ctx,'#35493775',500,655,24,6);
 for(const x of [486,510])rect(ctx,'#67442a',x,642,4,16);
 for(const y of [637,641,649,652]){
  rect(ctx,'#734d32',481,y,38,4);rect(ctx,'#cd8f48',481,y,38,2);
 }
 for(const x of [455,525])plantBorder(ctx,x,657,4,rng);
 for(const item of districtScenery(homes))if(item.kind==='cottage'){
  plantBorder(ctx,item.x-24,item.y+7,3,rng);plantBorder(ctx,item.x+11,item.y+6,3,rng);
 }
}
// The shared walkable road surface also crosses the plaza and the bridge.
// Paint their topmost details after the road fill, before the walking party.
function plazaDetails(ctx){
 rect(ctx,'#b5a172',420,386,148,63);rect(ctx,'#d9c690',423,389,142,57);
 for(let row=0;row<6;row++)for(let col=0;col<10;col++){
  rect(ctx,['#c9b780','#cdb988','#d7c594'][(row*3+col*7)%3],425+col*14,391+9*row,13,8);
 }
 const b=villageBridge;
 rect(ctx,'#214d47a3',b.x+4,b.y+7,b.w-4,b.h+2);
 rect(ctx,'#77583e',b.x,b.y,b.w,b.h);
 for(let x=b.x+3;x<b.x+b.w;x+=9){
  rect(ctx,x%2?'#bd8c50':'#cca069',x,b.y,8,b.h);rect(ctx,'#6e5238',x+7,b.y,2,b.h);
  rect(ctx,'#edc17c',x,b.y+1,1,b.h-2);rect(ctx,'#a87a45',x+4,b.y+x%9+2,1,18);
  for(const y of [b.y+4,b.y+b.h-5])rect(ctx,'#754c31',x+3,y,2,2);
 }
 for(const y of b.railY){
  rect(ctx,'#6d5239',b.railX,y,b.railWidth,5);rect(ctx,'#c89e67',b.railX,y,b.railWidth,2);
  for(let x=b.railX+4;x<=b.railX+b.railWidth-8;x+=23)rect(ctx,'#f0cf8a',x,y-3,5,6);
 }
 well(ctx,489,414);
 for(const [x,y] of [[435,380],[552,380],[435,458],[552,458]]){
  ellipse(ctx,'#50492b66',x+3,y,10,4);
  rect(ctx,'#725737',x-2,y-39,5,39);rect(ctx,'#bf9861',x-2,y-39,2,38);
  rect(ctx,'#67482e',x-6,y-39,13,3);rect(ctx,'#67482e',x-5,y-51,11,14);
  rect(ctx,'#ffce55',x-4,y-50,9,10);rect(ctx,'#fff4ab',x-2,y-49,4,8);
  polygon(ctx,'#404c50',[[x-9,y-51],[x,y-57],[x+9,y-51]]);
 }
 const hues=['#bd5140','#ffe9af','#457881','#e99f4b'];
 for(let i=0;i<11;i++){
  const x=437+10.4*i,y=347+12*Math.sin(Math.PI*i/10);
  line(ctx,'#5a422e',x-3,y-1,x+9,y+2,1);
  polygon(ctx,hues[i%4],[[x,y],[x+8,y+1],[x+4,y+11]]);
 }
}
// Small glints follow the current. Leave the bridge, banks and static atlas alone.
function riverLight(ctx,time){
 const matrix=ctx.getTransform?.();
 if(matrix?.a>0&&(matrix.e+matrix.a*1000<0||matrix.e+matrix.a*780>ctx.canvas?.width))return;
 for(let i=0;i<95;i++){
  const t=i*7.85+time/950,alpha=.55+.45*Math.sin(t);
  const y=(i*59.53+time*.014)%1860-820;
  if(y>=370&&y<430)continue;
  const bank=villageRiverSection(y);
  const x=bank.left+11+((i*113)%73)/73*(bank.right-bank.left-34);
  rect(ctx,'#cbfff3a0',x+Math.sin(t)*2,y,alpha*(6+i%10),1.2);
  if(i%3===0)rect(ctx,'#b3ece7a0',x-3,y+2,4*alpha,1);
 }
}
function drawTerrain(ctx,homes,bitmap=false,plots){
 const outskirts=villageOutskirtsGeometry();
 const lanes=[...districtLanes(homes).filter(road=>road.kind==='lane'),...outskirts.roads];
 if(!bitmap||!paintTracks(ctx,lanes,outskirtsBounds))drawRoadNetwork(ctx,lanes);
 // An uninterrupted ground layer for the village and its outskirts.
 villageFestival(ctx,homes);
 drawTerrainScenery(ctx,[...districtScenery(homes),...outskirts.landmarks].filter(plots.keep).sort((a,b)=>a.y-b.y));
 plazaDetails(ctx);
}
function terrain(ctx,population,plots=emptyPlots){
 const homes=Math.min(12,Math.ceil(Math.max(0,population)/8));
 const {left,top,right,bottom}=outskirtsBounds;
 if(!cachedBackground||cachedHomes!==homes||cachedPlots!==plots.key){
  const width=right-left,height=bottom-top;
  const canvas=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(width,height):globalThis.document?.createElement('canvas');
  if(canvas){
   canvas.width=width;canvas.height=height;
   const ink=canvas.getContext('2d');
   if(ink){
    ink.translate(-left,-top);
    drawTerrain(ink,homes,true,plots);
    cachedBackground=canvas;cachedHomes=homes;cachedPlots=plots.key;
   }
  }
 }
 if(cachedBackground&&cachedHomes===homes&&cachedPlots===plots.key)ctx.drawImage(cachedBackground,left,top);
 else drawTerrain(ctx,homes,false,plots);
}
function cellSeed(x,y,salt=0){return (Math.imul(x,73856093)^Math.imul(y,19349663)^salt)>>>0;}
function drawSurroundingRiver(ctx,top,bottom){
 const {left:riverLeft,right:riverRight}=villageRiverBanks(top,bottom);
 polygon(ctx,'#b5b58b',riverLeft.map(([x,y])=>[x-13,y]).concat(riverRight.map(([x,y])=>[x+13,y])));
 polygon(ctx,'#4d8781',riverLeft.map(([x,y])=>[x-4,y]).concat(riverRight.map(([x,y])=>[x+4,y])));
 polygon(ctx,'#477d87',riverLeft.concat(riverRight));
 polygon(ctx,'#599ba0',riverLeft.map(([x,y])=>[x+9,y]).concat(riverRight.map(([x,y])=>[x-20,y])));
 for(let row=Math.floor(top/9)-1;row<=Math.ceil(bottom/9)+1;row++){
  const y=8+row*9,x=villageRiverSection(y).left+20+((row%3+3)%3)*14;
  rect(ctx,row%3?'#79b5b0':'#a1ccc0',x,y,8+((row%4+4)%4)*4,2);
 }
}
function drawSurroundingTile(ctx,tileX,tileY){
 const left=tileX*TILE,top=tileY*TILE;
 ctx.save();ctx.translate(-left,-top);
 rect(ctx,'#78924f',left,top,TILE,TILE);
 // Sampling a world-aligned grid makes adjacent cached tiles join cleanly.
 for(let gy=Math.floor(top/16)-1;gy<=Math.ceil((top+TILE)/16);gy++){
  for(let gx=Math.floor(left/16)-1;gx<=Math.ceil((left+TILE)/16);gx++){
   const rng=random(cellSeed(gx,gy,72619));
   const x=gx*16+Math.floor(rng()*9),y=gy*16+Math.floor(rng()*9);
   rect(ctx,grass[Math.floor(rng()*grass.length)],x,y,4+Math.floor(rng()*10),3+Math.floor(rng()*5));
   if(rng()>.75){rect(ctx,'#54783f',x+4,y+6,2,4);rect(ctx,'#95a963',x+2,y+5,6,2);}
  }
 }
 drawSurroundingRiver(ctx,top,top+TILE);
 drawTerrainScenery(ctx,villageSurroundingsScenery({left,right:left+TILE,top,bottom:top+TILE}));
 ctx.restore();
}

// The survey and navigation use these same village woods in both projections.
const woodsBounds={left:VILLAGE_WORLD.left-96,right:VILLAGE_WORLD.right+96,
 top:VILLAGE_WORLD.top-96,bottom:VILLAGE_WORLD.bottom+96};
const emptyPlots={key:'',keep:()=>true};
const plotCache=new WeakMap();
function villagePlots(clearings){
 if(!clearings.length)return emptyPlots;
 // The semantic layout replaces the array as a unit. Distant settlements
 // and chat edits with identical footprints need no new valley bitmaps.
 if(!plotCache.has(clearings)){
  const nearby=clearings.filter(c=>c.patches?.some(p=>p.left<woodsBounds.right&&p.right>woodsBounds.left&&
    p.top<woodsBounds.bottom&&p.bottom>woodsBounds.top));
  plotCache.set(clearings,nearby.length?{
   key:JSON.stringify(nearby.map(c=>c.patches)),keep:sceneryOutsideClearings(nearby),
  }:emptyPlots);
 }
 return plotCache.get(clearings);
}
let woodsBitmap=null,woodsPlots='';
function paintVillageWoods(ctx,viewport,plots){
 if(viewport&&(viewport.right<woodsBounds.left||viewport.left>woodsBounds.right||
   viewport.bottom<woodsBounds.top||viewport.top>woodsBounds.bottom))return;
 if(viewport&&(!woodsBitmap||woodsPlots!==plots.key)){
  const width=woodsBounds.right-woodsBounds.left,height=woodsBounds.bottom-woodsBounds.top;
  const canvas=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(width,height):globalThis.document?.createElement('canvas');
  if(canvas){
   canvas.width=width;canvas.height=height;
   const ink=canvas.getContext('2d');
   if(ink){
    ink.translate(-woodsBounds.left,-woodsBounds.top);
    // putImageData ignores transforms. Rasterize just the surveyed channel
    // instead of allocating a second RGBA image the size of the entire woods.
    const banks=villageRiverBanks(woodsBounds.top,woodsBounds.bottom);
    const left=2*Math.floor(Math.min(...banks.left.map(p=>p[0]))/2)-52;
    const right=2*Math.ceil(Math.max(...banks.right.map(p=>p[0]))/2)+52;
    paintMeadowBanks(ink,{...woodsBounds,left,right},left-woodsBounds.left);
    drawIntoTerrainBitmap(()=>drawTerrainScenery(ink,villageSurroundingsScenery(VILLAGE_WORLD).filter(plots.keep)));
    woodsBitmap=canvas;woodsPlots=plots.key;
   }
  }
 }
 if(viewport&&woodsBitmap&&woodsPlots===plots.key)ctx.drawImage(woodsBitmap,woodsBounds.left,woodsBounds.top);
 else drawTerrainScenery(ctx,villageSurroundingsScenery(VILLAGE_WORLD).filter(plots.keep));
}

function drawIslandBackgroundScene(ctx,bounds,population,biomes,clearings,viewport){
 const view=viewport||bounds;
 const left=Math.max(view.left,bounds.left),right=Math.min(view.right,bounds.right),
  top=Math.max(view.top,bounds.top),bottom=Math.min(view.bottom,bounds.bottom);
 if(right<=left||bottom<=top)return;
 const meadow=viewport&&meadowPattern(ctx);
 rect(ctx,meadow||'#78924f',left,top,right-left,bottom-top);
 if(!meadow){
  // The small overview needs only the larger flecks, never a full-size tile.
  const step=Math.max(96,Math.ceil(Math.max(bounds.right-bounds.left,bounds.bottom-bounds.top)/80/96)*96);
  for(let y=Math.floor(top/step)*step;y<bottom;y+=step)for(let x=Math.floor(left/step)*step;x<right;x+=step){
   const seed=cellSeed(x,y,72619);
   rect(ctx,grass[seed%grass.length],x+seed%53,y+(seed>>>6)%43,8,3);
  }
 }
 drawSurroundingRiver(ctx,top,bottom);
 drawWorldBiomes(ctx,biomes,{...view,meadow});
 // Grade the lot before adding roads and river banks. The apron of a
 // resident's lot can extend beyond the house as far as the market road.
 if(clearings.length)drawWorldSettlement(ctx,{clearings},{...view,layer:'ground',meadow});
 const plots=villagePlots(clearings);
 paintVillageWoods(ctx,viewport,plots);
 if(!viewport)drawTerrain(ctx,Math.min(12,Math.ceil(Math.max(0,population)/8)),false,plots);
 else if(right>outskirtsBounds.left&&left<outskirtsBounds.right&&bottom>outskirtsBounds.top&&top<outskirtsBounds.bottom)terrain(ctx,population,plots);
}

// One bounded bitmap replaces hundreds of detailed terrain tiles at overview.
// Coast contents also invalidate it when a live island keeps the same identity.
// Camera position and frame time never regenerate the terrain.
export function drawVillageIslandBackground(ctx,island,{population=0,biomes,viewport,clearings=[]}={}){
 const bounds=island.bounds;
 // At walking distance a stretched overview would blur the other half of a
 // river or forest as soon as it crosses the detailed district boundary.
 if(viewport?.zoom>=.25){drawIslandBackgroundScene(ctx,bounds,population,biomes,clearings,viewport);return;}
 const homes=Math.min(12,Math.ceil(Math.max(0,population)/8));
 const shape=JSON.stringify([bounds,island.coast,island.landPatches,biomes,clearings]);
 let cached=islandBackgrounds.get(island);
 if(!cached||cached.homes!==homes||cached.shape!==shape){
  const width=bounds.right-bounds.left,height=bounds.bottom-bounds.top,scale=Math.min(1,1400/Math.max(width,height));
  let canvas;
  if(typeof OffscreenCanvas!=='undefined')canvas=new OffscreenCanvas(Math.ceil(width*scale),Math.ceil(height*scale));
  else if(typeof document!=='undefined'){canvas=document.createElement('canvas');canvas.width=Math.ceil(width*scale);canvas.height=Math.ceil(height*scale);}
  const context=canvas?.getContext('2d');
  if(context){
   const sx=canvas.width/width,sy=canvas.height/height;
   context.setTransform(sx,0,0,sy,-bounds.left*sx,-bounds.top*sy);context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';
   drawIntoTerrainBitmap(()=>drawIslandBackgroundScene(context,bounds,population,biomes,clearings));
   cached={canvas,homes,shape};islandBackgrounds.set(island,cached);
  }
 }
 if(cached)ctx.drawImage(cached.canvas,bounds.left,bounds.top,bounds.right-bounds.left,bounds.bottom-bounds.top);
 else drawIslandBackgroundScene(ctx,bounds,population,biomes,clearings);
}

// Draw this before drawVillageWorld, with the same camera transform. The map's
// core remains exactly 1000 × 640; wide/tall viewports reveal surrounding land.
export function drawVillageSurroundings(ctx,{left=0,right=WIDTH,top=0,bottom=HEIGHT}={}){
 const number=(value,fallback)=>Number.isFinite(Number(value))?Number(value):fallback;
 const bounds={left:Math.max(-4096,number(left,0)),right:Math.min(WIDTH+4096,number(right,WIDTH)),top:Math.max(-4096,number(top,0)),bottom:Math.min(HEIGHT+4096,number(bottom,HEIGHT))};
 const minX=Math.floor(bounds.left/TILE),maxX=Math.ceil(bounds.right/TILE),minY=Math.floor(bounds.top/TILE),maxY=Math.ceil(bounds.bottom/TILE);
 const reserveTile=()=>{
  if(surroundingTiles.size<MAX_SURROUNDING_TILES)return true;
  // Keep every tile in the current view: FIFO eviction can rebuild an entire
  // tall, zoomed-out viewport on each frame. The cache stays at most 32 MiB.
  for(const key of surroundingTiles.keys()){
   const [x,y]=key.split(',').map(Number);
   if(x<minX||x>=maxX||y<minY||y>=maxY){surroundingTiles.delete(key);return true;}
  }
  // Exceptionally large views paint excess tiles directly instead of
  // allocating and immediately discarding hundreds of offscreen canvases.
  return false;
 };
 ctx.save();ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
 for(let ty=minY;ty<maxY;ty++)for(let tx=minX;tx<maxX;tx++){
  const x=tx*TILE,y=ty*TILE;
  if(x>=0&&y>=0&&x+TILE<=WIDTH&&y+TILE<=HEIGHT)continue;
  const key=tx+','+ty;let tile=surroundingTiles.get(key);
  if(!tile&&reserveTile()){
   let canvas;
   if(typeof OffscreenCanvas!=='undefined')canvas=new OffscreenCanvas(TILE,TILE);
   else if(typeof document!=='undefined'){canvas=document.createElement('canvas');canvas.width=TILE;canvas.height=TILE;}
   const context=canvas?.getContext('2d');
   if(context){
    context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';drawSurroundingTile(context,tx,ty);tile=canvas;
    surroundingTiles.set(key,tile);
   }
  }
  if(tile)ctx.drawImage(tile,x,y);
  else{ctx.save();ctx.beginPath();ctx.rect(x,y,TILE,TILE);ctx.clip();ctx.translate(x,y);drawSurroundingTile(ctx,tx,ty);ctx.restore();}
 }
 ctx.restore();
}


function project(ctx,item,time,motion,selectedId){
 const model=projectModel(item,{district:Boolean(item.id&&!item.conversationId)});
 if(selectedId===item.conversationId||selectedId===item.id){
  ctx.strokeStyle='#fff1b2';ctx.lineWidth=2;ctx.strokeRect(model.x-model.width/2-5,model.y-model.depth/2-5,model.width+10,model.depth+10);
 }
 drawMapBuilding(ctx,model);
}

function resident(ctx,item,time,motion,selectedId){
 const pose=characterPose({...item,kind:item.kind||'agent',color:worldPersonColor(item)},{time,motion});
 if(selectedId===item.conversationId){ctx.strokeStyle='#fff0ae';ctx.lineWidth=1;ctx.strokeRect(item.x-10,item.y-30,20,34);}
 drawMapPerson(ctx,pose);
}


function questMarker(ctx,squad,time,motion){
 const x=integer(squad.x)+4,y=integer(squad.y);
 const leader=squad.members?.find(member=>member.isLeader)||squad.members?.[0];
 const cloth=worldPersonColor(leader||{},{hero:squad.isProtagonist,party:true,index:0,squadSeed:squad.seed});
 const flutter=motion?Math.sin(time/480+seedOf(squad.seed)%16):0;
 line(ctx,'#695d47',x,y-31,x,y,1.5);
 ctx.fillStyle=cloth;ctx.beginPath();ctx.moveTo(x,y-30);
 ctx.quadraticCurveTo(x+4,y-31,x+12,y-28+flutter);
 ctx.quadraticCurveTo(x+7,y-28+flutter,x,y-23);
 ctx.closePath();ctx.fill();
}
function adventurer(ctx,item,squad,index,time,motion,selectedId){
 const hero=Boolean(squad.isProtagonist),pose=characterPose({...item,hero:hero&&index===0,
  kind:item.conversationId?'agent':'party',color:worldPersonColor(item,{hero,party:true,index,squadSeed:squad.seed})},{time,motion});
 if(selectedId===item.conversationId){ctx.strokeStyle='#fff0ae';ctx.lineWidth=1;ctx.strokeRect(item.x-10,item.y-30,20,34);}
 drawMapPerson(ctx,pose);
}


function identityZoom(ctx){
 const transform=ctx.getTransform?.(),ratio=ctx.canvas?.clientWidth?ctx.canvas.width/ctx.canvas.clientWidth:1;
 return Math.max(.01,transform?Math.hypot(transform.a,transform.b)/ratio:1);
}
function identityBadge(ctx,x,y,label,{helper=false,color='#c5cfb1',compact=false}={}){
 const zoom=identityZoom(ctx);ctx.save();ctx.translate(x,y);ctx.scale(1/zoom,1/zoom);
 ctx.font=helper?'italic 11px sans-serif':'bold 11px sans-serif';ctx.textAlign='left';ctx.textBaseline='middle';
 let shown=compact?(helper?worldText('補'):worldText('主')):label;
 while(ctx.measureText(shown).width>165&&shown.length>3)shown=shown.slice(0,-2)+'…';
 const w=ctx.measureText(shown).width+24,left=-w/2;
 ctx.fillStyle=helper?'#142d2bf2':'#192b2af2';ctx.fillRect(left,-10,w,20);
 ctx.strokeStyle=color;ctx.lineWidth=helper?1:2;ctx.setLineDash?.(helper?[3,2]:[]);ctx.strokeRect(left,-10,w,20);ctx.setLineDash?.([]);
 ctx.beginPath();
 if(helper){ctx.moveTo(left+9,-5);ctx.lineTo(left+14,0);ctx.lineTo(left+9,5);ctx.lineTo(left+4,0);ctx.closePath();ctx.strokeStyle='#e5e5d1';ctx.lineWidth=1.4;ctx.stroke();}
 else{ctx.moveTo(left+4,-5);ctx.lineTo(left+14,-5);ctx.lineTo(left+13,2);ctx.lineTo(left+9,6);ctx.lineTo(left+5,2);ctx.closePath();ctx.fillStyle=color;ctx.fill();ctx.strokeStyle='#fff0bd';ctx.lineWidth=1;ctx.stroke();}
 ctx.fillStyle=helper?'#d6e2dc':'#fff1cc';ctx.fillText(shown,left+19,0);ctx.restore();
}

export function drawWorldAgentIdentity(ctx,item,{badge=true}={}){
 if(item.kind!=='agent')return;
 const color=worldPersonColor(item),x=item.x,y=item.y;
 // A solid shield distinguishes a main session even when its name is hidden.
 polygon(ctx,'#f8e5b0',[[x-9,y-13],[x-3,y-13],[x-4,y-7],[x-6,y-4],[x-8,y-7]]);
 polygon(ctx,color,[[x-8,y-12],[x-4,y-12],[x-5,y-7],[x-6,y-6],[x-7,y-7]]);
 if(badge&&item.identityFocused&&!item.delegation?.total){
  const zoom=identityZoom(ctx);
  identityBadge(ctx,x,y-25-12/zoom,mainAgentLabel(item),{color,compact:zoom<.45});
 }
}

export function drawWorldDelegates(ctx,delegates){
 if(!delegates)return;
 const zoom=identityZoom(ctx),detailed=zoom>=.45;
 // These short dotted tethers identify ownership, not travel paths.
 ctx.save();ctx.lineWidth=1.4/zoom;ctx.setLineDash?.([3/zoom,3/zoom]);
 for(const helper of delegates.helpers){
  if(!Number.isFinite(helper.parentX)||!Number.isFinite(helper.parentY))continue;
  ctx.strokeStyle=helper.color||'#c5cfb1';ctx.globalAlpha=.75;ctx.beginPath();
  ctx.moveTo(helper.parentX,helper.parentY+2);ctx.lineTo(helper.x,helper.y+2);ctx.stroke();
 }
 ctx.restore();
 for(const helper of delegates.helpers){
  ctx.save();ctx.translate(helper.x,helper.y);ctx.scale(helper.scale,helper.scale);
  resident(ctx,{...helper,x:0,y:0,scale:1,nativeColor:helper.color,walking:false},0,false,null);ctx.restore();
  const r=3/zoom;
  ctx.beginPath();ctx.moveTo(helper.x,helper.y-17-r);ctx.lineTo(helper.x+r,helper.y-17);ctx.lineTo(helper.x,helper.y-17+r);ctx.lineTo(helper.x-r,helper.y-17);ctx.closePath();
  ctx.fillStyle='#152d29';ctx.fill();ctx.strokeStyle=helper.statusColor||'#e4e3d4';ctx.lineWidth=1.3/zoom;ctx.stroke();
  if(detailed){
   const slot=helper.clusterIndex||0,lx=helper.x+[-65,65,0][slot]/zoom,ly=helper.y+[20,20,45][slot]/zoom;
   ctx.save();ctx.strokeStyle=helper.color||'#c5cfb1';ctx.lineWidth=1/zoom;ctx.beginPath();ctx.moveTo(helper.x,helper.y+3);ctx.lineTo(lx,ly-10/zoom);ctx.stroke();ctx.restore();
   identityBadge(ctx,lx,ly,helper.label,{helper:true,color:helper.color});
  }
 }
 for(const badge of delegates.badges){
  identityBadge(ctx,badge.x,badge.y-27-12/zoom,badge.label,{color:badge.color,compact:!detailed});
 }
}

// Screen-space conversation markers retain the actors' world coordinates and
// stay readable among a crowd; they never replace, move or remove an actor.
export function villageConversationMarkers({person,leader,name,transform,width,height,measureText,avoid=[]}){
 if(!person||!leader||!transform||!(transform.scale>0))return [];
 const scale=transform.scale,clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
 const overlap=(a,b)=>Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))*
  Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top));
 const markers=[{actor:person,role:'resident',name:name||person.name||worldText('住民'),color:'#a7eee6'},
  {actor:leader,role:'leader',name:worldText('リーダー'),color:'#ffe49b'}].map(item=>{
   const x=transform.x+item.actor.x*scale,y=transform.y+item.actor.y*scale,
    half=Math.max(12,10*scale),top=Math.max(30,26*scale),bottom=Math.max(9,7*scale);
   return {...item,x,y,body:{left:x-half,right:x+half,top:y-top,bottom:y+bottom}};
  });
 const placed=[];
 for(const marker of markers){
  let text=marker.role==='resident'?worldText('話し相手 · ')+marker.name:marker.name;
  const measure=measureText||((text)=>text.length*12);
  while(measure(text)>150&&text.length>4)text=text.slice(0,-2)+'…';
  const w=measure(text)+18,h=24,body=marker.body,other=markers.find(item=>item!==marker),
   outward=marker.x<=other.x?'left':'right';
  const choices={left:{left:body.left-w-8,top:(body.top+body.bottom-h)/2},
   right:{left:body.right+8,top:(body.top+body.bottom-h)/2},
   above:{left:marker.x-w/2,top:body.top-h-8},below:{left:marker.x-w/2,top:body.bottom+8}};
  const candidates=[outward,'above','below',outward==='left'?'right':'left'].map(key=>{
   const point=choices[key],left=clamp(point.left,8,Math.max(8,width-w-8)),top=clamp(point.top,8,Math.max(8,height-h-8));
   return {left,top,right:left+w,bottom:top+h};
  });
  const scores=box=>[markers.reduce((sum,item)=>sum+overlap(box,item.body),0),
   placed.reduce((sum,item)=>sum+overlap(box,item.label),0),avoid.reduce((sum,rect)=>sum+overlap(box,rect),0)];
  candidates.sort((a,b)=>{const aa=scores(a),bb=scores(b);return aa[0]-bb[0]||aa[1]-bb[1]||aa[2]-bb[2];});
  marker.label=candidates[0];marker.text=text;placed.push(marker);
 }
 return markers;
}

export function drawVillageConversationFocus(ctx,options){
 ctx.save();ctx.font='bold 12px sans-serif';
 const markers=villageConversationMarkers({...options,measureText:text=>ctx.measureText(text).width});
 if(markers.length!==2){ctx.restore();return markers;}
 const [person,leader]=markers;
 ctx.strokeStyle='#142a27';ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(person.x,person.y+3);ctx.lineTo(leader.x,leader.y+3);ctx.stroke();
 ctx.strokeStyle='#fff0c6';ctx.lineWidth=1.5;ctx.setLineDash([4,4]);ctx.stroke();ctx.setLineDash([]);
 for(const marker of markers){
  const {x,y,body,label,color,role}=marker,radius=Math.max(10,9*options.transform.scale);
  ctx.strokeStyle='#142a27';ctx.lineWidth=5;ctx.beginPath();
  if(role==='resident')ctx.ellipse(x,y+2,radius,radius*.5,0,0,Math.PI*2);
  else{ctx.moveTo(x-radius,y+2);ctx.lineTo(x,y-5);ctx.lineTo(x+radius,y+2);ctx.lineTo(x,y+9);ctx.closePath();}
  ctx.stroke();ctx.strokeStyle=color;ctx.lineWidth=2;ctx.stroke();
  // Corner brackets make the exact body distinguishable without painting over it.
  ctx.beginPath();
  for(const [xx,yy,dx,dy] of [[body.left,body.top,1,1],[body.right,body.top,-1,1],
   [body.left,body.bottom,1,-1],[body.right,body.bottom,-1,-1]]){
   ctx.moveTo(xx+dx*5,yy);ctx.lineTo(xx,yy);ctx.lineTo(xx,yy+dy*5);
  }
  ctx.stroke();
  const anchorX=Math.max(label.left,Math.min(label.right,x)),anchorY=Math.max(label.top,Math.min(label.bottom,(body.top+body.bottom)/2));
  ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(anchorX,anchorY);ctx.lineTo(x,(body.top+body.bottom)/2);ctx.stroke();
  ctx.fillStyle='#142b29';ctx.fillRect(label.left,label.top,label.right-label.left,label.bottom-label.top);
  ctx.strokeRect(label.left,label.top,label.right-label.left,label.bottom-label.top);
  ctx.fillStyle=color;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(marker.text,(label.left+label.right)/2,(label.top+label.bottom)/2);
 }
 ctx.restore();return markers;
}

// A short garden path ends at the patrol point. It sits on the reserved
// dry plot beneath the route layer, leaving the working entrance unobstructed.
function doorstep(ctx,item,view){
 if(item.x+72<view.left||item.x-72>view.right||item.y+56<view.top||item.y>view.bottom)return;
 const model=projectModel(item),x=model.x,y=model.y+model.depth/2;
 const rng=random(cellSeed(x,y,682));
 for(let i=0;i<5;i++){
  const a=x-10+rng()*4,b=y+i*8,w=16+rng()*4;
  rect(ctx,'#5557339c',a+1,b+2,w,7);
  rect(ctx,i%2?'#b4a379':'#c1af87',a,b,w,6);
  rect(ctx,'#e6d4a5',a+1,b,w-3,1.5);
 }
 if(item.stage==='complete'){
  for(const a of [x-45,x+20])plantBorder(ctx,a,y+11,5,rng);
 }
}

export function drawVillageWorld(ctx,{time=0,residents=[],projects=[],population=0,selectedId=null,motion=true,squads=[],protagonist=null,outskirtsVisible=true,terrainVisible=true,backgroundPainted=false,viewport,delegates=null,roads=[],clearings=[],construction=null}={}){
 ctx.save();ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
 if(terrainVisible&&!backgroundPainted)terrain(ctx,population);
 if(terrainVisible&&motion&&outskirtsVisible)riverLight(ctx,time);
 const close=viewport?.zoom>=.25;
 drawWorldSettlement(ctx,{clearings},{...viewport,layer:'ground',meadow:close&&clearings.length?meadowPattern(ctx):null});
 if(close)for(const item of projects)doorstep(ctx,item,viewport);
 const additions=roads.filter(r=>!['lane','square','bridge'].includes(r.kind));
 if(construction?.roads.length)additions.push(...construction.roads);
 drawRoadNetwork(ctx,additions,{edgeWidth:35,width:25});
 if(terrainVisible&&additions.length&&(!viewport||viewport.left<970&&viewport.right>410&&viewport.top<470&&viewport.bottom>310))plazaDetails(ctx);
 if(construction)paintConstructionBridges(ctx,construction.bridges);
 // Never bake the facades under the second road pass. Keep the doorsteps
 // and the full-resolution roofs visible even when the ground is cached.
 if(outskirtsVisible&&(terrainVisible||roads.length))for(const place of VILLAGE_PLACES)drawMapBuilding(ctx,facilityModel(place));
 const clock=motion?time:0;
 const groups=Array.isArray(squads)?[...squads]:[];
 if(protagonist&&!groups.some(squad=>squad.id===protagonist.id||protagonist.activityId&&squad.id===protagonist.activityId))groups.push({...protagonist,isProtagonist:true});
 // Depth sorting lets villagers pass behind roofs and in front of doorsteps.
 const objects=[...projects.map(value=>({type:'project',value})),...residents.map(value=>({type:'resident',value}))];
 for(const value of constructionCrew(construction?.active,time,motion))objects.push({type:'builder',value});
 for(const squad of groups){
  objects.push({type:'marker',value:squad});
  for(const [index,member]of(Array.isArray(squad.members)?squad.members:[]).entries())objects.push({type:'adventurer',value:{...member,x:Number.isFinite(member.x)?member.x:squad.x-12-index*12,y:Number.isFinite(member.y)?member.y:squad.y+index*6},squad,index});
 }
 objects.sort((a,b)=>(a.value.y||0)-(b.value.y||0)||objectLayers[a.type]-objectLayers[b.type]);
 for(const {type,value,squad,index} of objects){
  if(type==='project')project(ctx,value,clock,motion,selectedId);
  else if(type==='marker')questMarker(ctx,value,clock,motion);
  else if(type==='adventurer')adventurer(ctx,value,squad,index,clock,motion,selectedId);
  else if(type==='builder')drawMapPerson(ctx,value);
  else resident(ctx,value,clock,motion,selectedId);
 }
 drawWorldDelegates(ctx,delegates);
 if(motion&&terrainVisible){
  for(let i=0;i<9;i++){const y=54+i*67,x=villageRiverSection(y).left+18+((clock/250+i*13)%42);rect(ctx,'#add7c66b',x,y,9,1);}
 }
 ctx.restore();
}

// A settlement is a set of dry, terrain-shaped clearings and landmarks. The
// project map owns the shared river and street network; no 1000x640 stamp is
// painted here. The optional layers let roads sit below buildings and trees.
export function drawWorldSettlement(ctx,settlement,{left=-Infinity,right=Infinity,top=-Infinity,bottom=Infinity,layer='all',meadow=null}={}){
 if(!settlement)return;
 const visible=(x,y,rx=0,ry=rx)=>x+rx>=left&&x-rx<=right&&y+ry>=top&&y-ry<=bottom;
 if(layer!=='scenery')for(const clearing of settlement.clearings||[]){
  if(Array.isArray(clearing.patches)){
   const visiblePatches=clearing.patches.filter(patch=>['left','right','top','bottom'].every(key=>Number.isFinite(patch[key]))&&
    patch.left<patch.right&&patch.top<patch.bottom&&patch.right>=left&&patch.left<=right&&patch.bottom>=top&&patch.top<=bottom);
   if(!visiblePatches.length)continue;
   const color=clearing.color||'#829650';
   if(typeof clearing.id==='string'&&clearing.id.startsWith('conversation-clearing:')){
    // The three strips reserve exactly the same dry ground as the 3D mesh.
    // Reuse the meadow at its original world scale through the whole lot.
    // The soft tint then fades back to the same grass at each outer edge.
    const loX=Math.min(...clearing.patches.map(p=>p.left)),hiX=Math.max(...clearing.patches.map(p=>p.right));
    const loY=Math.min(...clearing.patches.map(p=>p.top)),hiY=Math.max(...clearing.patches.map(p=>p.bottom));
    const rx=(hiX-loX)/2,ry=(hiY-loY)/2,cx=loX+rx,cy=loY+ry;
    if(Number.isFinite(cx)&&Number.isFinite(cy)&&rx>0&&ry>0){
     if(meadow)for(const p of visiblePatches)rect(ctx,meadow,p.left,p.top,p.right-p.left,p.bottom-p.top);
     ctx.save();ctx.translate(cx,cy);ctx.scale(rx,ry);
     const fade=ctx.createRadialGradient?.(0,0,0,0,0,1);
     if(fade?.addColorStop){
      fade.addColorStop(0,color);
      if(meadow){fade.addColorStop(1,'#78924f00');ctx.globalAlpha=.45;}
      else{fade.addColorStop(.86,'#78924f');fade.addColorStop(1,'#78924f');}
     }
     ctx.fillStyle=fade?.addColorStop?fade:color;
     for(const p of visiblePatches)ctx.fillRect((p.left-cx)/rx,(p.top-cy)/ry,(p.right-p.left)/rx,(p.bottom-p.top)/ry);
     ctx.restore();continue;
    }
   }
   for(const p of visiblePatches)rect(ctx,color,p.left,p.top,p.right-p.left,p.bottom-p.top);
   continue;
  }
  const points=(clearing.points||[]).filter(point=>Array.isArray(point)&&point.slice(0,2).every(Number.isFinite));
  if(points.length<3)continue;
  const xs=points.map(point=>point[0]),ys=points.map(point=>point[1]);
  const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
  if(maxX<left||minX>right||maxY<top||minY>bottom)continue;
  polygon(ctx,clearing.color||'#829650',points);
  if(clearing.inset?.length>=3)polygon(ctx,'#8ba05a',clearing.inset);
 }
 if(layer!=='ground')drawTerrainScenery(ctx,(settlement.scenery||[]).filter(item=>visible(item.x,item.y,
  item.kind==='field'?(item.w||item.width||92):55,item.kind==='field'?(item.h||item.depth||48):80))
  .sort((a,b)=>a.y-b.y||a.x-b.x));
}

export function drawDevelopmentLandscape(ctx,{left,right,top,bottom,zoom=1,scenery,biomes}){
 const step=Math.max(180,Math.ceil(40/zoom/180)*180);
 ctx.fillStyle=biomes?.landColor||'#6e8a48';ctx.fillRect(left,top,right-left,bottom-top);
 for(let y=Math.floor(top/step)*step;y<bottom;y+=step)for(let x=Math.floor(left/step)*step;x<right;x+=step){
  const seed=seedOf(x+':'+y);rect(ctx,'#819b5544',x+seed%80,y+(seed>>>4)%80,35,2);
  if(!Array.isArray(scenery)){
   if(seed%4===0)for(let n=0;n<3;n++)tree(ctx,x+25+n*18,y+45+n*6,.9,seed%2);
   else if(seed%7===0)rock(ctx,x+60,y+50,.8);
  }
 }
 drawWorldBiomes(ctx,biomes,{left,right,top,bottom});
 if(Array.isArray(scenery))for(const item of scenery){
  if(item.x+24<left||item.x-24>right||item.y+12<top||item.y-64>bottom)continue;
  if(item.kind==='tree')tree(ctx,item.x,item.y,item.size,item.tone);
  else if(item.kind==='pine')pine(ctx,item.x,item.y,item.size);
  else if(item.kind==='rock')rock(ctx,item.x,item.y,item.size);
 }
}

export function drawWorldPerson(ctx,item,{hero=false,index=0,time=0,motion=true}={}){
 if(hero)adventurer(ctx,item,{isProtagonist:true,seed:'hero'},index,time,motion,null);
 else resident(ctx,item,time,motion,null);
 drawWorldAgentIdentity(ctx,item);
}
export function drawWorldFacility(ctx,item){drawMapBuilding(ctx,facilityModel(item,{district:true}));}
