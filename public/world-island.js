import {smoothCoast, offshoreIslets, onCoastalLand} from './world-coast.js';
// Display geometry only. Existing work, routes and saved world positions stay put.
const finitePoint = point => point && Number.isFinite(point.x) && Number.isFinite(point.y);
const cross = (a,b,c) => (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
const rectPoints = rect => rect && ['left','right','top','bottom'].every(key=>Number.isFinite(rect[key]))
  ? [{x:Math.min(rect.left,rect.right),y:Math.min(rect.top,rect.bottom)},
    {x:Math.max(rect.left,rect.right),y:Math.min(rect.top,rect.bottom)},
    {x:Math.max(rect.left,rect.right),y:Math.max(rect.top,rect.bottom)},
    {x:Math.min(rect.left,rect.right),y:Math.max(rect.top,rect.bottom)}] : [];

function hull(points) {
  const sorted=[...new Map(points.filter(finitePoint).map(point=>[point.x+':'+point.y,{...point}])).values()]
    .sort((a,b)=>a.x-b.x||a.y-b.y);
  if(sorted.length<3)return sorted;
  const half = list => {
    const result=[];
    for(const point of list){
      while(result.length>1&&cross(result.at(-2),result.at(-1),point)<=0)result.pop();
      result.push(point);
    }
    return result;
  };
  return [...half(sorted).slice(0,-1),...half([...sorted].reverse()).slice(0,-1)];
}

function boundsOf(points) {
  return points.reduce((bounds,point)=>({left:Math.min(bounds.left,point.x),right:Math.max(bounds.right,point.x),
    top:Math.min(bounds.top,point.y),bottom:Math.max(bounds.bottom,point.y)}),
  {left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity});
}

function touchesConvex(rect,polygon,bounds) {
  if(rect.right<bounds.left||rect.left>bounds.right||rect.bottom<bounds.top||rect.top>bounds.bottom)return false;
  const corners=rectPoints(rect);
  return polygon.every((a,index)=>corners.some(point=>cross(a,polygon[(index+1)%polygon.length],point)>=-1e-7));
}

// Main headlands in map-relative coordinates, moving clockwise from the west.
// Each recess opens to the sea so an inlet reads as a cut into a peninsula.
const shoreline = [
  [-.97,-.29],[-.91,-.46],[-.81,-.53],[-.83,-.60],[-.72,-.59],[-.61,-.67],
  [-.65,-.77],[-.53,-.82],[-.46,-.76],[-.38,-.77],[-.31,-.89],[-.22,-.98],
  [-.17,-.91],[-.23,-.80],[-.31,-.73],[-.28,-.63],[-.17,-.56],[-.01,-.59],
  [.11,-.66],[.16,-.81],[.28,-.90],[.37,-.85],[.43,-.77],[.56,-.73],
  [.62,-.61],[.62,-.50],[.69,-.45],[.76,-.52],[.89,-.57],[.97,-.66],
  [.94,-.50],[.88,-.45],[.87,-.38],[.79,-.29],[.76,-.21],[.85,-.18],
  [.88,-.12],[.82,-.05],[.71,-.06],[.60,-.12],[.49,-.07],[.36,.02],
  [.31,.10],[.42,.14],[.54,.10],[.63,.12],[.74,.08],[.84,.05],
  [.93,.11],[.96,.20],[.87,.28],[.79,.35],[.74,.45],[.78,.55],
  [.82,.65],[.79,.74],[.72,.79],[.62,.77],[.53,.73],[.46,.66],
  [.40,.70],[.38,.78],[.43,.88],[.39,.98],[.30,.94],[.22,.82],
  [.17,.72],[.13,.61],[.04,.51],[-.03,.55],[-.08,.61],[-.07,.71],
  [-.16,.78],[-.25,.79],[-.32,.86],[-.42,.89],[-.56,.86],[-.63,.78],
  [-.67,.68],[-.77,.63],[-.86,.52],[-.91,.42],[-.84,.34],[-.71,.30],
  [-.57,.21],[-.42,.14],[-.40,.06],[-.47,.02],[-.55,.07],[-.68,.13],
  [-.76,.09],[-.83,.03],[-.90,-.08],[-.90,-.14],[-.97,-.22],
];

function mainlandAt(nx,ny) {
  // Displace shorelines on two scales. The outer shelf stays coherent while
  // neighboring coves acquire different slopes and orientations.
  const rocks=.5+.5*Math.cos(3*nx-4*ny);
  const x=nx+.044*Math.sin(8*ny+2*nx)+.019*Math.sin(24*ny-5*nx)+rocks*.012*Math.sin(51*ny+17*nx);
  const y=ny+.041*Math.sin(9*nx-3*ny)+.016*Math.cos(27*nx+8*ny)+rocks*.009*Math.cos(46*nx-13*ny);
  let inside=false;
  for(let i=0,j=shoreline.length-1;i<shoreline.length;j=i++){
    const a=shoreline[j],b=shoreline[i];
    if((a[1]>y)!==(b[1]>y)&&x<a[0]+(b[0]-a[0])*(y-a[1])/(b[1]-a[1]))inside=!inside;
  }
  return inside;
}

function tileCoast(bounds,protectedHull) {
  // This is a world around the work settlements, rather than a buffer around
  // their footprints. Its resolution stays bounded even for sparse old maps.
  const cell=Math.max(120,Math.ceil(Math.max(bounds.right-bounds.left,bounds.bottom-bounds.top)/112/40)*40);
  const left=Math.floor(bounds.left/cell)*cell-cell*2,top=Math.floor(bounds.top/cell)*cell-cell*2;
  const cols=Math.ceil((bounds.right-left)/cell)+2,rows=Math.ceil((bounds.bottom-top)/cell)+2;
  const center={x:(bounds.left+bounds.right)/2,y:(bounds.top+bounds.bottom)/2};
  const halfWidth=(bounds.right-bounds.left)/2,halfHeight=(bounds.bottom-bounds.top)/2;
  const key=(x,y)=>x+','+y,land=new Set(),protectedCells=new Set();
  const neighbors=([x,y])=>[[x-1,y],[x+1,y],[x,y-1],[x,y+1]];
  const hullBounds=boundsOf(protectedHull);
  const landAt=(x,y)=>mainlandAt((x-center.x)/halfWidth,(y-center.y)/halfHeight);
  for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
    const rect={left:left+x*cell,right:left+(x+1)*cell,top:top+y*cell,bottom:top+(y+1)*cell};
    const point={x:(rect.left+rect.right)/2,y:(rect.top+rect.bottom)/2};
    // Keep the smoothed fringe clear of the saved world's convex footprint.
    const buffer=cell*.65;
    const protectedCell=touchesConvex({left:rect.left-buffer,right:rect.right+buffer,
      top:rect.top-buffer,bottom:rect.bottom+buffer},protectedHull,hullBounds);
    if(protectedCell)protectedCells.add(key(x,y));
    if(protectedCell||landAt(point.x,point.y))land.add(key(x,y));
  }
  // Preserve one walkable island. Optional fringe pixels must not become
  // detached rocks or invisible diagonal bridges around the protected world.
  const connected=new Set(),queue=[[...protectedCells][0].split(',').map(Number)];
  for(let i=0;i<queue.length;i++){
    const point=queue[i],id=key(...point);if(connected.has(id)||!land.has(id))continue;
    connected.add(id);queue.push(...neighbors(point));
  }
  for(const id of land)if(!connected.has(id))land.delete(id);
  for(let y=0;y<rows-1;y++)for(let x=0;x<cols-1;x++){
    const a=land.has(key(x,y)),b=land.has(key(x+1,y)),c=land.has(key(x,y+1)),d=land.has(key(x+1,y+1));
    if(a&&d&&!b&&!c)land.add(key(x+1,y));
    else if(b&&c&&!a&&!d)land.add(key(x,y));
  }
  // An inlet stays connected to the ocean. Fill any enclosed single-tile holes
  // so coast remains one unambiguous exterior loop for both renderers.
  const ocean=new Set(),seaQueue=[];
  for(let x=0;x<cols;x++)seaQueue.push([x,0],[x,rows-1]);
  for(let y=0;y<rows;y++)seaQueue.push([0,y],[cols-1,y]);
  for(let i=0;i<seaQueue.length;i++){
    const point=seaQueue[i],[x,y]=point,id=key(x,y);
    if(x<0||x>=cols||y<0||y>=rows||land.has(id)||ocean.has(id))continue;
    ocean.add(id);seaQueue.push(...neighbors(point));
  }
  for(let y=0;y<rows;y++)for(let x=0;x<cols;x++)if(!ocean.has(key(x,y)))land.add(key(x,y));
  const edges=new Map();
  const edge=(a,b)=>edges.set(key(...a),b);
  for(let y=0;y<rows;y++)for(let x=0;x<cols;x++)if(land.has(key(x,y))){
    if(!land.has(key(x,y-1)))edge([x,y],[x+1,y]);
    if(!land.has(key(x+1,y)))edge([x+1,y],[x+1,y+1]);
    if(!land.has(key(x,y+1)))edge([x+1,y+1],[x,y+1]);
    if(!land.has(key(x-1,y)))edge([x,y+1],[x,y]);
  }
  const start=[...edges.keys()].map(id=>id.split(',').map(Number)).sort((a,b)=>a[0]-b[0]||a[1]-b[1])[0];
  const vertices=[];let point=start;
  do {vertices.push(point);point=edges.get(key(...point));} while(point&&key(...point)!==key(...start)&&vertices.length<=edges.size);
  const gridOutline=vertices.filter((b,index)=>{
    const a=vertices[(index+vertices.length-1)%vertices.length],c=vertices[(index+1)%vertices.length];
    return (b[0]-a[0])*(c[1]-b[1])!==(b[1]-a[1])*(c[0]-b[0]);
  }).map(([x,y])=>({x:left+x*cell,y:top+y*cell}));
  const landPatches=[];let active=new Map();
  for(let y=0;y<rows;y++){
    const next=new Map();
    for(let x=0;x<cols;x++)if(land.has(key(x,y))){
      const from=x;while(x+1<cols&&land.has(key(x+1,y)))x++;
      const id=from+':'+x,patch=active.get(id)||{left:left+from*cell,right:left+(x+1)*cell,top:top+y*cell,bottom:top+y*cell};
      if(!active.has(id))landPatches.push(patch);
      patch.bottom=top+(y+1)*cell;next.set(id,patch);
    }
    active=next;
  }
  const gridBounds=boundsOf(gridOutline);
  // Recover the shoreline between adjacent cell centers before smoothing.
  // Keeping the grid only for topology avoids a staircase at walking scale.
  const controls=vertices.map(([x,y],i)=>{
    const next=vertices[(i+1)%vertices.length];
    const dx=next[0]-x,dy=next[1]-y;
    const mx=left+(x+dx/2)*cell,my=top+(y+dy/2)*cell;
    const px=-dy*cell,py=dx*cell;
    let outside=-.5,inside=.5;
    if(landAt(mx+px*outside,my+py*outside)||!landAt(mx+px*inside,my+py*inside))return {x:mx,y:my};
    for(let n=0;n<5;n++){
      const mid=(outside+inside)/2;
      if(landAt(mx+px*mid,my+py*mid))inside=mid;else outside=mid;
    }
    const t=(inside+outside)/2;
    return {x:mx+px*t,y:my+py*t};
  });
  const coast=smoothCoast(controls),islets=offshoreIslets(coast,cell,gridBounds);
  return {coast,islets,landPatches,gridSize:cell,gridBounds};
}

/** One stable coastline encloses every district, facility and recorded road. */
export function createWorldIsland({regions=[],roads=[],buildings=[],bounds,padding=250}={}) {
  const points=regions.flatMap(rectPoints);
  for(const route of roads){
    const radius=Math.max(0,Number.isFinite(route.width)?route.width/2:13)+30;
    for(const point of route.points||[])if(finitePoint(point))points.push(...rectPoints({
      left:point.x-radius,right:point.x+radius,top:point.y-radius,bottom:point.y+radius}));
  }
  for(const building of buildings)if(finitePoint(building)){
    const w=Math.max(1,Number.isFinite(building.width)?building.width:100)/2+35;
    const d=Math.max(1,Number.isFinite(building.depth)?building.depth:80)/2+35;
    points.push(...rectPoints({left:building.x-w,right:building.x+w,top:building.y-d,bottom:building.y+d}));
  }
  if(!points.length)points.push(...rectPoints(bounds||{left:0,right:1000,top:0,bottom:640}));
  if(!points.length)points.push(...rectPoints({left:0,right:1000,top:0,bottom:640}));
  const protectedHull=hull(points),protectedBounds=boundsOf(protectedHull);
  const margin=Math.max(80,Number.isFinite(padding)?padding:250);
  const width=Math.max(16000,(protectedBounds.right-protectedBounds.left)*3.6+margin*2);
  const height=Math.max(12800,(protectedBounds.bottom-protectedBounds.top)*3.6+margin*2);
  const cx=(protectedBounds.left+protectedBounds.right)/2,cy=(protectedBounds.top+protectedBounds.bottom)/2;
  const world={left:cx-width/2,right:cx+width/2,top:cy-height/2,bottom:cy+height/2};
  const {coast,islets,landPatches,gridSize,gridBounds}=tileCoast(world,protectedHull);
  const coastBounds={left:Math.min(gridBounds.left,...coast.map(p=>p.x)),right:Math.max(gridBounds.right,...coast.map(p=>p.x)),
    top:Math.min(gridBounds.top,...coast.map(p=>p.y)),bottom:Math.max(gridBounds.bottom,...coast.map(p=>p.y))};
  const seaMargin=Math.max(320,Math.hypot(coastBounds.right-coastBounds.left,coastBounds.bottom-coastBounds.top)*.07);
  return {coast,islets,landPatches,gridSize,gridBounds,bounds:coastBounds,protectedBounds,
    seaBounds:{left:coastBounds.left-seaMargin,right:coastBounds.right+seaMargin,
      top:coastBounds.top-seaMargin,bottom:coastBounds.bottom+seaMargin},
    seaColor:'#315e75',sandColor:'#c7bb83',landColor:'#78924f',shoreWidth:18};
}

export function pointInIsland(point,island) {
  const coast=island?.coast;
  if(!finitePoint(point)||!Array.isArray(coast)||coast.length<3)return false;
  if(island.islets)return onCoastalLand(point,island);
  if(Array.isArray(island.landPatches))return island.landPatches.some(rect=>
    point.x>=rect.left-1e-6&&point.x<=rect.right+1e-6&&point.y>=rect.top-1e-6&&point.y<=rect.bottom+1e-6);
  let inside=false;
  for(let i=0,j=coast.length-1;i<coast.length;j=i++){
    const a=coast[j],b=coast[i];
    if(Math.abs(cross(a,b,point))<1e-6&&point.x>=Math.min(a.x,b.x)-1e-6&&point.x<=Math.max(a.x,b.x)+1e-6&&
      point.y>=Math.min(a.y,b.y)-1e-6&&point.y<=Math.max(a.y,b.y)+1e-6)return true;
    if((a.y>point.y)!==(b.y>point.y)&&point.x<(b.x-a.x)*(point.y-a.y)/(b.y-a.y)+a.x)inside=!inside;
  }
  return inside;
}
