// Shared landmarks and terrain for the pixel map and the leader's 3D view.
// Coordinates are world units; this module has no drawing or browser state.
import {VILLAGE_PLACES, VILLAGE_WORLD} from './village-world.js';
import {homesAt,districtLanes, outskirtsLanes, villageBridge} from './village-lanes.js';
export {homesAt, villageBridge} from './village-lanes.js';

// Surveyed bends above and below the occupied district. The bridge and the
// developed banks keep their established coordinates through the village and its outskirts.
const riverReaches = [
  [-7200,-680],[-5780,-710],[-5010,-890],[-3950,-2130],[-2970,-1240],
  [-2220,160],[-1510,-195],[-900,0],
  [1150,0],[1650,560],[2140,225],[2930,1110],[3600,2050],
  [4390,1390],[5120,1830],[5940,3010],[7300,2470],
];

function meanderOffset(y) {
  if(y>=VILLAGE_WORLD.top&&y<=VILLAGE_WORLD.bottom)return 0;
  const end=riverReaches.length-1;
  if(y<=riverReaches[0][0])return riverReaches[0][1];
  if(y>=riverReaches[end][0])return riverReaches[end][1];
  const i=riverReaches.findIndex(point=>point[0]>y)-1;
  const [ay,ax]=riverReaches[i],[by,bx]=riverReaches[i+1];
  const tangent=index=>{
    const [cy]=riverReaches[index];
    if(index===0||index===end||cy===VILLAGE_WORLD.top||cy===VILLAGE_WORLD.bottom)return 0;
    const a=riverReaches[index-1],b=riverReaches[index+1];
    return (b[1]-a[1])/(b[0]-a[0]);
  };
  const span=by-ay,t=(y-ay)/span;
  return ax+(bx-ax)*t*t*(3-2*t)+span*t*(1-t)*((1-t)*tangent(i)-t*tangent(i+1));
}

export function villageRiverSection(y) {
  const distance=Math.max(0,VILLAGE_WORLD.top-y,y-VILLAGE_WORLD.bottom);
  const floodplain=Math.min(1,distance/1600);
  const left=840+Math.sin(y/105)*21+Math.cos(y/57)*8+meanderOffset(y);
  const width=96+Math.sin(y/80)*8+floodplain*(26+23*Math.sin(y/530)+15*Math.cos(y/260));
  return {left,right:left+width};
}

export function villageRiverBanks(top=0,bottom=640) {
  const left=[],right=[];
  for(let y=Math.floor((top-20)/20)*20;y<=Math.ceil((bottom+20)/20)*20;y+=20){
    const section=villageRiverSection(y);
    left.push([section.left,y]); right.push([section.right,y]);
  }
  return {left,right:right.reverse()};
}

export function villageRiverWater(top=0,bottom=640,place={x:0,y:0},step=4) {
  const river=villageRiverBanks(top,bottom),right=[...river.right].reverse();
  const at=(bank,y)=>{
    const index=Math.min(bank.length-2,Math.max(0,Math.floor((y-bank[0][1])/20)));
    const [a,b]=[bank[index],bank[index+1]],t=(y-a[1])/(b[1]-a[1]);
    return a[0]+(b[0]-a[0])*t;
  };
  const result=[];
  const stride=Number.isFinite(step)&&step>0?step:4;
  for(let y=top;y<bottom;y+=stride){
    const end=Math.min(y+stride,bottom),middle=(y+end)/2;
    result.push({left:(place.x||0)+at(river.left,middle),right:(place.x||0)+at(right,middle),
      top:(place.y||0)+y,bottom:(place.y||0)+end,color:'#599ba0'});
  }
  return result;
}

const random = seed => {
  let value=seed>>>0;
  return () => {value=(Math.imul(value,1664525)+1013904223)>>>0;return value/4294967296;};
};

// Remove a whole tree or rock when a resident settles there. Both camera
// projections use the same footprint so the atlas never slices a tree in half.
export function sceneryOutsideClearings(clearings) {
  const patches=clearings.flatMap(c=>c.patches||[]);
  return item=>{
    if(item.kind==='clearing')return true;
    const size=item.size||1,box=['woodland','mountain-range'].includes(item.kind)?{left:item.x,right:item.x+item.width,top:item.y,bottom:item.y+item.depth}:
      {left:item.x-22*size,right:item.x+22*size,top:item.y-58*size,bottom:item.y+10*size};
    return !patches.some(p=>box.left<p.right&&box.right>p.left&&box.top<p.bottom&&box.bottom>p.top);
  };
}

export function districtScenery(homes=0) {
  const scenery=[{kind:'well',x:489,y:414},
    {kind:'field',x:47,y:93,w:94,h:51,width:94,depth:51,tone:1},
    {kind:'field',x:34,y:266,w:92,h:48,width:92,depth:48,tone:0},
    {kind:'field',x:42,y:442,w:88,h:49,width:88,depth:49,tone:1}];
  for(const [index,[x,y]] of homesAt.slice(0,Math.max(0,Math.min(12,Math.floor(homes)))).entries())
    scenery.push({kind:'cottage',x,y,tone:index});
  // Small orchards frame the square and keep road entrances clear.
  for(const [x,y] of [[256,331],[358,333],[598,329],[679,340],[256,166],[704,499],[450,166],[520,515],[200,490],[448,498],[752,175],[353,505]]){
    scenery.push({kind:'tree',x,y,size:1.04,tone:0},{kind:'tree',x:x+11,y:y+10,size:.76,tone:1});
  }
  // One dedicated scenery sequence is shared by both renderers. Changing grass
  // texture density must never move the landmarks seen from the other view.
  const rng=random(58377);
  // Uneven wooded pockets replace the straight rows around the old grid.
  for(const [cx,cy,rx,ry,count] of [
    [28,204,26,43,5],[29,540,23,43,5],[221,66,35,56,6],[135,34,85,23,6],
    [425,99,68,54,10],[647,60,90,39,8],[780,145,28,60,5],
    [971,159,22,110,7],[981,553,15,62,4],[710,570,55,49,8],
    [565,624,24,10,3],[333,625,35,10,4],[675,493,14,22,3],
  ]){
    for(let i=0;i<count;i++){
      const x=cx+(rng()*2-1)*rx,y=cy+(rng()*2-1)*ry,river=villageRiverSection(y);
      if(x>river.left-18&&x<river.right+18)continue;
      scenery.push({kind:rng()<.28?'pine':'tree',x,y,size:.82+rng()*.68,tone:i%2});
    }
  }
  for(const [x,y,size] of [[164,151,.8],[783,148,.8],[199,333,.7],[795,314,.8],
    [183,496,.75],[778,492,.75],[366,610,.8],[569,618,.9],[761,612,.75]])
    scenery.push({kind:'tree',x,y,size,tone:1});
  for(const [x,y,size] of [[823,75,.8],[792,474,.8],[802,600,.6],[155,601,.7],[960,309,.7]])
    scenery.push({kind:'rock',x,y,size});
  return scenery.map((item,index)=>({...item,id:'terrain:'+index}));
}

export function districtTerrainGeometry(place={x:0,y:0}, {population=0}={}) {
  const ox=place.x||0,oy=place.y||0;
  const local=districtLanes(Math.ceil(population/8));
  const roads=ox||oy?local.map(road=>({...road,points:road.points.map(p=>({x:p.x+ox,y:p.y+oy}))})):local;
  // Existing mesh ground cutting uses rectangles. Fine strips follow the same
  // polygon to within one world unit without flattening it to a wide channel.
  const water=villageRiverWater(0,640,place);
  const scenery=districtScenery(Math.ceil(Math.max(0,population)/8))
    .map(item=>({...item,x:item.x+ox,y:item.y+oy}));
  return {roads,water,scenery,bridge:{...villageBridge,x:villageBridge.x+ox,y:villageBridge.y+oy,
    railX:villageBridge.railX+ox,railY:villageBridge.railY.map(y=>y+oy)}};
}

const scenerySeed = value => {
  let result=2166136261;
  for(const char of String(value))result=Math.imul(result^char.charCodeAt(0),16777619);
  return result>>>0;
};
const overlaps = (a,b) => a.left<b.right && a.right>b.left && a.top<b.bottom && a.bottom>b.top;
const sceneryFootprint = item => ({left:item.x-20*item.size,right:item.x+20*item.size,
  top:item.y-(item.kind==='rock'?16:52)*item.size,bottom:item.y+8*item.size});

// One stable world grid supplies both views. Viewport and zoom may cull objects,
// but must never regenerate another forest at the same world coordinates.
export function developmentScenery(bounds, {districts=[],roads=[],facilities=[]}={}) {
  if(!bounds||!['left','right','top','bottom'].every(key=>Number.isFinite(bounds[key]))||
    bounds.left>=bounds.right||bounds.top>=bounds.bottom)return [];
  const clearings=(Array.isArray(districts)?districts:Object.values(districts)).map(place=>({
    left:place.x,right:place.x+1000,top:place.y,bottom:place.y+640}));
  const entrances=facilities.map(place=>({
    left:place.left??place.x-(place.width??180)/2,
    right:place.right??place.x+(place.width??180)/2,
    top:place.top??place.y-(place.depth??150)/2,
    bottom:place.bottom??place.y+(place.depth??150)/2,
  }));
  const segments=roads.flatMap(road=>(road.points||[]).slice(1).map((b,index)=>({
    a:road.points[index],b,radius:Math.max(0,road.width??25)/2,
  }))).filter(({a,b})=>[a?.x,a?.y,b?.x,b?.y].every(Number.isFinite));
  const onRoad = item => segments.some(({a,b,radius})=>{
    const dx=b.x-a.x,dy=b.y-a.y,length=dx*dx+dy*dy;
    const t=length?Math.max(0,Math.min(1,((item.x-a.x)*dx+(item.y-a.y)*dy)/length)):0;
    return Math.hypot(item.x-a.x-t*dx,item.y-a.y-t*dy)<radius+20*item.size;
  });
  const result=[],step=180;
  for(let y=Math.floor((bounds.top-80)/step)*step;y<bounds.bottom+80;y+=step)
    for(let x=Math.floor((bounds.left-80)/step)*step;x<bounds.right+80;x+=step){
      const seed=scenerySeed(x+':'+y),items=[];
      if(seed%4===0)for(let n=0;n<3;n++)items.push({kind:'tree',x:x+25+n*18,y:y+45+n*6,size:.9,tone:seed%2,
        id:`landscape:${x}:${y}:${n}`});
      else if(seed%7===0)items.push({kind:'rock',x:x+60,y:y+50,size:.8,id:`landscape:${x}:${y}:rock`});
      for(const item of items){
        const footprint=sceneryFootprint(item);
        if(!overlaps(footprint,bounds)||clearings.some(rect=>overlaps(footprint,rect))||
          entrances.some(rect=>overlaps(footprint,rect))||onRoad(item))continue;
        result.push(item);
      }
    }
  return result.sort((a,b)=>a.y-b.y||a.x-b.x||a.id.localeCompare(b.id));
}

function outskirtsClearings() {
  return VILLAGE_PLACES.map(place=>{
    const rx=place.id==='castle'?189:185,ry=place.id==='castle'?157:125;
    const rng=random(scenerySeed(place.id)),points=[];
    for(let i=0;i<18;i++){
      const angle=i*Math.PI/9,radius=.94+rng()*.14;
      points.push([place.x+Math.cos(angle)*(rx+17)*radius,place.y-38+Math.sin(angle)*(ry+17)*radius]);
    }
    return {kind:'clearing',id:'clearing:'+place.id,seed:scenerySeed(place.id),x:place.x,y:place.y-38,rx,ry,points,color:'#849a54',
      inset:points.map(([x,y])=>[place.x+(x-place.x)*.91,place.y-38+(y-place.y+38)*.9])};
  });
}

export function villageOutskirtsLandmarks() {
  const objects=[
    {kind:'field',x:-230,y:305,w:92,h:46,width:92,depth:46,tone:1},
    {kind:'field',x:-205,y:466,w:104,h:42,width:104,depth:42,tone:0},
    {kind:'cottage',x:-90,y:345,tone:0}, {kind:'well',x:-267,y:480},
    {kind:'signpost',x:-49,y:472,width:39,height:31,depth:4,direction:-1},
    {kind:'signpost',x:1042,y:472,width:39,height:31,depth:4,direction:1},
    {kind:'signpost',x:368,y:17,width:29,height:30,depth:4,direction:0},
  ];
  for(const [x,y,size]of[[-614,269,1.15],[-590,432,.95],[-243,211,1.1],[-178,529,.8],
    [1092,309,.9],[1137,478,1.2],[1699,354,1.15],[1617,509,1.1]])objects.push({kind:'tree',x,y,size,tone:1});
  for(const [x,y,size]of[[1150,205,1.1],[1670,204,1.2],[1263,117,1],[1083,503,.9],
    [211,-203,1.1],[261,-319,1.2],[720,-279,1.1],[706,-82,.95]])objects.push({kind:'pine',x,y,size});
  const rng=random(73085);
  for(const [cx,cy,n,extent] of [
   [-543,311,6,43],[-332,278,6,37],[-370,518,7,48],[-33,277,5,36],
   [263,-90,4,32],[383,-176,5,35],[543,17,5,50],[613,-126,5,31],
   [1100,299,6,46],[1203,474,9,46],[1313,256,6,33],[1551,408,8,60],
   [116,671,7,36],[410,692,5,28],[596,695,5,32],
  ])for(let i=0;i<n;i++){
    const x=cx+(rng()*2-1)*extent,y=cy+(rng()*2-1)*extent;
    objects.push({x,y,kind:rng()>.26?'tree':'pine',tone:i%2,size:.79+rng()*.76});
  }
  return objects.map((item,index)=>({...item,id:'outskirts:'+index}));
}

const villageCellSeed=(x,y,salt=0)=>(Math.imul(x,73856093)^Math.imul(y,19349663)^salt)>>>0;
export function villageSurroundingsScenery(bounds=VILLAGE_WORLD) {
  const objects=[],core={left:0,right:1000,top:0,bottom:640};
  for(let gy=Math.floor((bounds.top-64)/54);gy<=Math.ceil((bounds.bottom+64)/54);gy++)
    for(let gx=Math.floor((bounds.left-64)/46);gx<=Math.ceil((bounds.right+64)/46);gx++){
      const seed=villageCellSeed(gx,gy,59137),rng=random(seed);
      const x=gx*46+Math.floor(rng()*28),y=gy*54+Math.floor(rng()*32),chance=rng();
      const channel=villageRiverSection(y);
      if(x>channel.left-20&&x<channel.right+20)continue;
      if(x>-470&&x<1490&&y>336&&y<478)continue;
      if(x>250&&x<367&&y>-130&&y<100)continue;
      if(x>280&&x<535&&y>-125&&y<-10)continue;
      if(VILLAGE_PLACES.some(place=>Math.abs(x-place.x)<217&&y>place.y-275&&y<place.y+165))continue;
      if(x>-255&&x<-65&&y>280&&y<540)continue;
      const clearing=Math.sin(x/137)+Math.cos(y/161)>1.15;
      if(chance>(clearing ? .16 : .72))continue;
      const item={x,y,seed,size:.66+rng()*.6,kind:seed%8===0?'rock':seed%8<3?'pine':'tree',
        tone:seed%2,id:`surroundings:${gx}:${gy}`};
      const footprint=sceneryFootprint(item);
      // 2D clears the village rectangle after painting its surroundings. Do not
      // leave a second, half-hidden forest at that edge in either projection.
      if(overlaps(footprint,core)||!overlaps(footprint,bounds))continue;
      objects.push(item);
    }
  return objects.sort((a,b)=>a.y-b.y||a.x-b.x);
}

let cachedVillageOutskirts;
export function villageOutskirtsGeometry() {
  if(cachedVillageOutskirts)return cachedVillageOutskirts;
  const clearings=outskirtsClearings(),landmarks=villageOutskirtsLandmarks();
  return cachedVillageOutskirts={roads:outskirtsLanes,clearings,landmarks,
    water:[...villageRiverWater(VILLAGE_WORLD.top,0),...villageRiverWater(640,VILLAGE_WORLD.bottom)],
    scenery:[...clearings,...landmarks,...villageSurroundingsScenery(VILLAGE_WORLD)]};
}
