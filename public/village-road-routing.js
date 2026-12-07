import {islandLandRoute, islandRouteWalkable, islandSegmentOnLand} from './world-island-travel.js';
import {avoidBuildings, distance, routeLength} from './world-travel.js';
import {meanderRoad} from './world-road-shape.js';

const expand = (r, p) => ({left:r.left-p, right:r.right+p, top:r.top-p, bottom:r.bottom+p});
const overlaps = (a, b) => a.left<b.right && a.right>b.left && a.top<b.bottom && a.bottom>b.top;
const boxOf = b => ({left:b.left??b.x, right:b.right??b.x+b.w, top:b.top??b.y, bottom:b.bottom??b.y+b.h});

function roadClearance(width, {obstacles=[], water=[], bridges=[]}) {
  const padding = width/2+5;
  return {obstacles:obstacles.map(r => expand(r,padding)), water:water.map(r => expand(r,padding)),
    bridges:bridges.map(b => {
      const r = boxOf(b);
      // Water strips were expanded for the shoulders. Restore the same amount
      // at each bank; across the deck the whole carriageway must still fit.
      return r.right-r.left >= r.bottom-r.top
        ? {left:r.left-padding,right:r.right+padding,top:r.top+width/2,bottom:r.bottom-width/2}
        : {left:r.left+width/2,right:r.right-width/2,top:r.top-padding,bottom:r.bottom+padding};
    }).filter(r => r.left<r.right && r.top<r.bottom)};
}

function safeRoute(points, width, island, clear) {
  if (!islandRouteWalkable(points,island,clear)) return false;
  const padding=width/2+5;
  for(let i=1;i<points.length;i++) {
    const a=points[i-1], b=points[i], d=distance(a,b);
    if(!d) continue;
    const nx=-(b.y-a.y)/d*padding, ny=(b.x-a.x)/d*padding;
    for(const sign of [-1,1]) if(!islandSegmentOnLand({x:a.x+nx*sign,y:a.y+ny*sign},
      {x:b.x+nx*sign,y:b.y+ny*sign},island)) return false;
  }
  return true;
}

export function roadRouteIsSafe(points,width,island,terrain={}) {
  return safeRoute(points,width,island,roadClearance(width,terrain));
}

// The village river is surveyed in horizontal strips. A cross-section with
// multiple separate channels has no unambiguous pair of banks for this planner.
function banksAt(water,y) {
  const slices=water.filter(r => r.top<=y && y<r.bottom).sort((a,b)=>a.left-b.left);
  if(!slices.length) return null;
  let {left,right}=slices[0];
  for(const r of slices.slice(1)) {
    if(r.left>right) return null;
    right=Math.max(right,r.right);
  }
  return {left,right};
}

function surveyedBridge(water,y,width) {
  const breadth=Math.max(34,width+18), top=y-breadth/2,bottom=y+breadth/2;
  const north=banksAt(water,top), south=banksAt(water,bottom), center=banksAt(water,y);
  if(!north||!south||!center) return null;
  // Cross a narrow, approximately north-south reach, away from bends or mouths.
  if(Math.abs(north.left-south.left)>breadth || Math.abs(north.right-south.right)>breadth) return null;
  const strip=water.filter(r => r.top<=bottom && r.bottom>=top);
  const left=Math.min(...strip.map(r=>r.left)), right=Math.max(...strip.map(r=>r.right));
  if(center.right-center.left>150 || right-left>175) return null;
  const approach=width/2+9, x=left-approach, w=right-left+2*approach;
  return {id:'village-bridge:'+Math.round((left+right)/2)+':'+y, x,y:top,w,h:breadth,orientation:'horizontal'};
}

function compact(points) {
  return points.filter((p,i) => !i || distance(p,points[i-1])>.01).map(({x,y})=>({x,y}));
}

export function createVillageRoadRouter({island, obstacles=[], water=[], bridges=[], roads=[]}) {
  const bankCache=new WeakMap();
  const bank = point => {
    if(!bankCache.has(point)) {
      const section=banksAt(water,point.y);
      bankCache.set(point,!section?0:point.x<section.left?-1:point.x>section.right?1:0);
    }
    return bankCache.get(point);
  };
  // An endpoint on a fixed street can serve as a junction. Approaching it
  // adds one gentle bend instead of making a second almost-parallel street.
  const junctions=roads.filter(road=>road.kind!=='bridge').flatMap(road=>(road.points||[]));
  function plan(start,end,width,seed,{allowDetour=true,plannedBridges=[]}={}) {
    const direct=distance(start,end);
    if(direct<1 || direct>2000) return null;
    const maxLength=direct*1.55+80;
    // A viable detour fits inside this ellipse. Exclude distant mountains,
    // trees and water strips before testing every segment in the local search.
    const margin=Math.sqrt(maxLength**2-direct**2)/2+width+10;
    const bounds={left:Math.min(start.x,end.x)-margin,right:Math.max(start.x,end.x)+margin,
      top:Math.min(start.y,end.y)-margin,bottom:Math.max(start.y,end.y)+margin};
    const local={obstacles:obstacles.filter(r=>overlaps(r,bounds)),water:water.filter(r=>overlaps(r,bounds))};
    const clear=roadClearance(width,local);
    const dry=points=>safeRoute(points,width,island,clear);
    function approach(a,b,grid=false) {
      if(dry([a,b])) return [a,b];
      const corridor={left:Math.min(a.x,b.x)-100,right:Math.max(a.x,b.x)+100,top:Math.min(a.y,b.y)-100,bottom:Math.max(a.y,b.y)+100};
      const avoid=avoidBuildings(a,b,clear.obstacles.filter(r=>overlaps(r,corridor)));
      if(avoid.length && distance(avoid.at(-1),b)<.01 && dry(avoid)) return avoid;
      if(!grid) return [];
      const path=islandLandRoute(a,b,island,clear);
      return path.length && distance(path.at(-1),b)<.01 && dry(path)?path:[];
    }
    const shape = points => meanderRoad(compact(points),{seed,amplitude:14,step:85,isSafe:dry});
    const crossing=bank(start)*bank(end)===-1;
    if(crossing) {
      const middle=(start.y+end.y)/2;
      const decks=bridges.map((b,i)=>{
        const r=boxOf(b);
        return {id:b.id||'village-existing-bridge:'+i,x:r.left,y:r.top,w:r.right-r.left,h:r.bottom-r.top,existing:true,orientation:'horizontal'};
      });
      const yStep=32, middleY=Math.round(middle/yStep)*yStep;
      for(const offset of [0,-1,1,-2,2,-4,4]) {
        const deck=surveyedBridge(water,middleY+offset*yStep,width);
        if(deck && ![...bridges,...plannedBridges].some(b=>Math.abs((b.y+b.h/2)-(deck.y+deck.h/2))<220)) decks.push(deck);
      }
      const viable=[];
      for(const deck of decks) {
        if(deck.w<=deck.h || deck.h<width+2 || obstacles.some(o=>overlaps(o,boxOf(deck)))) continue;
        const cy=deck.y+deck.h/2, west={x:deck.x,y:cy},east={x:deck.x+deck.w,y:cy};
        const [entry,exit]=bank(start)<0?[west,east]:[east,west];
        // Existing survey endpoints can sit close to a bank. Use a short dry
        // abutment so their approach is validated with the same water buffer.
        const sign=entry===west?-1:1;
        const before=deck.existing?{x:entry.x+sign*(width/2+8),y:cy}:entry;
        const after=deck.existing?{x:exit.x-sign*(width/2+8),y:cy}:exit;
        const estimate=distance(start,before)+distance(before,after)+distance(after,end);
        if(estimate>maxLength) continue;
        const box=boxOf(deck);
        if(!islandSegmentOnLand({x:box.left,y:box.top},{x:box.right,y:box.top},island) ||
           !islandSegmentOnLand({x:box.left,y:box.bottom},{x:box.right,y:box.bottom},island) ||
           !roadRouteIsSafe([before,after],width,island,{...local,bridges:[deck]})) continue;
        const a=approach(start,before), b=approach(after,end);
        if(!a.length || !b.length) continue;
        const length=routeLength(a)+routeLength(b)+distance(before,after);
        if(length<=maxLength) viable.push({price:length+(deck.existing?0:120),a,b,deck,entry,exit});
      }
      const best=viable.sort((a,b)=>a.price-b.price||a.deck.id.localeCompare(b.deck.id))[0];
      if(!best) return null;
      const {a,b,entry,exit,deck}=best;
      const leading=compact([...shape(a),entry]), trailing=compact([exit,...shape(b)]);
      return {points:[...leading,...trailing],bridges:[{...deck,existing:!!deck.existing,
        width:deck.h,start:entry,end:exit,startIndex:leading.length-1,endIndex:leading.length}]};
    }
    let path=approach(start,end,allowDetour);
    if(!path.length || routeLength(path)>maxLength) return null;
    if(path.length===2 && direct>=80) {
      const nearest=junctions.map(point=>({point,first:distance(start,point),last:distance(point,end)}))
        .filter(c=>Math.min(c.first,c.last)>24 && c.first+c.last<=direct*1.06 && c.first+c.last>direct+1)
        .sort((a,b)=>a.first+a.last-b.first-b.last);
      for(const {point} of nearest) if(dry([start,point,end])) {path=[start,point,end];break;}
    }
    return {points:shape(path),bridges:[]};
  }
  return {plan,crossesRiver:(a,b)=>bank(a)*bank(b)===-1};
}
