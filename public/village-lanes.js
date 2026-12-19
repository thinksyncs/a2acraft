import {VILLAGE_PLACES} from './village-world.js';
import {closestRoadPoint} from './world-road-walk.js';

export const homesAt = [[390,338],[550,338],[710,338],[230,338],[390,170],[550,170],
  [710,170],[230,170],[91,206],[84,382],[91,555],[197,613]];
export const villageBridge = {x:812,y:379,w:144,h:38,railX:810,railWidth:148,railY:[376,416]};

// Interpolate surveyed points with a shared tangent at each bend. Freeze the
// samples so the map, mesh and pathfinder can reuse them across camera frames.
function lane(id,width,anchors){
  const tangents=anchors.map(([x,y],i)=>{
    const [ax,ay]=anchors[i-1]||[x,y],[bx,by]=anchors[i+1]||[x,y];
    const left=Math.hypot(x-ax,y-ay),right=Math.hypot(bx-x,by-y);
    const weight=Math.min(left||right,right||left)/(Math.hypot(bx-ax,by-ay)||1);
    return [(bx-ax)*weight,(by-ay)*weight];
  });
  const points=[];
  for(let i=1;i<anchors.length;i++){
    const [x,y]=anchors[i-1],[u,v]=anchors[i],a=tangents[i-1],b=tangents[i];
    const n=Math.ceil(Math.hypot(u-x,v-y)/12);
    for(let j=0;j<n;j++){
      const t=j/n,k=t*t*(3-2*t),l=t*(1-t)*(1-t),r=t*t*(t-1);
      const blend=(lo,hi,axis)=>Math.round((lo+(hi-lo)*k+a[axis]*l+b[axis]*r)*16)/16;
      points.push(Object.freeze({x:blend(x,u,0),y:blend(y,v,1)}));
    }
  }
  const [x,y]=anchors.at(-1);
  points.push(Object.freeze({x,y}));
  return Object.freeze({id,width,points:Object.freeze(points),kind:'lane'});
}

const farm=[163,416],fork=[310,400],mill=[646,413],ford=[776,398],green=[315,238];
const deck=villageBridge,axis=deck.y+deck.h/2;
const gate=id=>{const {x,y}=VILLAGE_PLACES.find(p=>p.id===id).entrance;return [x,y];};
const porch=id=>{const {x,y}=VILLAGE_PLACES.find(p=>p.id===id);return [x,y+14];};

// Long streets drift between orchards. Farm tracks join on a tangent, with
// short straight landings on the timber bridge and at the three doorsteps.
export const highStreet=lane('market',26,[[0,400],[55,416],[102,421],farm,[239,391],fork,
  [362,415],[420,401],[461,398],[521,398],[568,400],mill,[716,413],ford,[deck.x,axis]]);
const gardens=lane('orchards',17,[farm,[176,369],[155,311],[166,267],[222,249],green,
  [394,218],[484,254],[546,246],[626,213],[707,231],[764,267],[753,333],ford]);
const pasture=lane('pasture',17,[farm,[174,468],[150,520],[165,551],[234,571],[312,553],
  [374,561],[438,589],[500,570],[557,558],[621,526],[629,469],mill]);
const millRoad=lane('mill',15,[green,[291,293],[311,355],fork]);
const north=lane('ridge',22,[green,[328,175],[280,95],[294,37],[316,0]]);
const south=lane('grove',12,[[500,570],[492,598],[506,624],[500,640]]);
const east=lane('east',26,[[deck.x+deck.w,axis],[980,398],[1000,401]]);
const streets=Object.freeze([highStreet,gardens,pasture,millRoad,north,south,east]);
const bridge=Object.freeze({width:deck.h,height:1.5,kind:'bridge',points:Object.freeze([
  Object.freeze({x:deck.x,y:axis}),Object.freeze({x:deck.x+deck.w,y:axis})])});
const square=Object.freeze({kind:'square',width:63,points:Object.freeze([
  Object.freeze({x:420,y:417.5}),Object.freeze({x:568,y:417.5})])});

export const outskirtsLanes=Object.freeze([
  lane('tavern',24,[porch('tavern'),gate('tavern'),[-391,426],[-313,418],[-222,386],[-167,392],[-107,412],[-41,391],[0,400]]),
  lane('crofter',11,[[-90,351],[-88,370],[-106,394],[-107,412]]),
  lane('well',10,[[-267,488],[-284,477],[-295,449],[-313,418]]),
  lane('castle',26,[[1000,401],[1069,426],[1137,409],[1231,350],[1298,363],[1378,403],gate('castle'),porch('castle')]),
  lane('weapon',22,[[316,0],[349,-52],[400,-66],[454,-57],gate('weapon'),porch('weapon')]),
]);

// Only an occupied lot has a footpath. Snap to an actual segment so road
// intersection splitting also finds it when a district has been translated.
const drives=homesAt.map(([x,y],i)=>{
  if(i===11)return lane('home-'+i,10,[[x,y+8],[220,628],[239,607],[234,571]]);
  const start={x,y:y+10},road=i<4?highStreet:i<9?gardens:i===9?highStreet:pasture;
  const {point}=closestRoadPoint(start,[road]);
  // Curve around the porch before turning uphill to the pasture. A tight
  // switchback at the doorstep would fold the inner edge of the 3D path.
  if(point.y<y)return lane('home-'+i,10,[[x,y+8],[x+10,y+17],[(x+point.x)/2,y+8],[point.x,point.y]]);
  const sign=i%2?1:-1;
  return lane('home-'+i,10,[[x,y+8],[x+sign*4,y+18],[(x+point.x)/2+sign*5,(y+18+point.y)/2],[point.x,point.y]]);
});
const districts=new Map();
export function districtLanes(homes=0){
  const count=Math.max(0,Math.min(homesAt.length,Math.trunc(homes)||0));
  if(!districts.has(count))districts.set(count,Object.freeze([...streets,...drives.slice(0,count),square,bridge]));
  return districts.get(count);
}

// Two small walking arcs go around the well on the paved square. There is
// no dirt stripe across the paving. Leave decorative cottage steps off the
// through network: the last few units are inside the building clearance.
const westArc=lane('square-w',8,[[461,398],[462,426],[490,430]]);
const eastArc=lane('square-e',8,[[490,430],[519,427],[521,398]]);
export const villageFootways=Object.freeze([...streets,bridge,...outskirtsLanes,westArc,eastArc]);

// The idle party follows a closed walk through the same junctions, in order.
const section=(road,a,b)=>{
  const index=([x,y])=>road.points.findIndex(p=>p.x===x&&p.y===y);
  return road.points.slice(index(a),index(b)+1);
};
export const promenade=Object.freeze([...westArc.points].reverse().concat(
 section(highStreet,fork,[461,398]).reverse().slice(1),millRoad.points.slice().reverse().slice(1),
 section(gardens,green,ford).slice(1),section(highStreet,[521,398],ford).reverse().slice(1),
 eastArc.points.slice().reverse().slice(1,-1)));
