// This clock is advanced only by the visible village. Planning a route and
// painting its current geometry never run the clock or use a model.
const maxRoutes = 40, maxPoints = 512, bridgeMs = 6_000;
const finitePoint = p => Number.isFinite(p?.x) && Number.isFinite(p?.y);
const pointKey = p => p.x + ',' + p.y;
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 2048;
const clamp = (n, low, high) => Math.max(low, Math.min(n, high));
const pointAt = (a,b,t) => ({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});

function fingerprint(text) {
  let hash = 2166136261;
  for (let i=0;i<text.length;i++) hash=Math.imul(hash^text.charCodeAt(i),16777619);
  return (hash>>>0).toString(36);
}

function makePlan(road) {
  const points=road?.points;
  if (!validId(road?.id) || !Array.isArray(points) || points.length<2 || points.length>maxPoints ||
      !points.every(finitePoint)) return null;
  if (road.bridges!=null && !Array.isArray(road.bridges)) return null;
  const decks=new Map();
  for (const deck of road.bridges||[]) {
    const i=deck?.startIndex;
    // A malformed bridge must never turn into a dirt road across the water.
    if (!Number.isInteger(i) || i<0 || i+1>=points.length || i+1!==deck.endIndex || decks.has(i) ||
        !finitePoint(deck.start) || !finitePoint(deck.end) || pointKey(deck.start)!==pointKey(points[i]) ||
        pointKey(deck.end)!==pointKey(points[i+1]) || !(Number.isFinite(deck.width)&&deck.width>0)) return null;
    decks.set(i,deck);
  }
  const legs=[],tokens=[],lengths=points.slice(1).map((b,i)=>Math.hypot(b.x-points[i].x,b.y-points[i].y));
  if (!lengths.every(Number.isFinite)) return null;
  const dryLength=lengths.reduce((sum,n,i)=>sum+(decks.has(i)?0:n),0);
  const roadMs=clamp(dryLength*34,5_000,20_000);
  const sections=[];
  let totalMs=0;
  // The planner has validated this centerline with the full road/bridge width.
  // Keep its exact vertices and both dry banks in the construction geometry.
  for (let i=0;i<lengths.length;i++) {
    const a=points[i],b=points[i+1],length=lengths[i],deck=decks.get(i);
    if (!length) { if (deck) return null; continue; }
    const key=deck ? [pointKey(a),pointKey(b)].sort().join('/')+':'+deck.width : '';
    const time=deck ? (deck.existing?0:bridgeMs) : length/dryLength*roadMs;
    const index=legs.length;
    tokens.push(fingerprint([pointKey(a),pointKey(b),key,deck?.existing===true].join('|')));
    legs.push({a,b,time,startMs:totalMs,deck,key,direction:{x:(b.x-a.x)/length,y:(b.y-a.y)/length}});
    totalMs+=time;
    const last=sections.at(-1);
    if (!deck && last?.kind==='road') {
      last.end=index+1;last.points.push(b);
    } else {
      sections.push({kind:deck?'bridge':'road',start:index,end:index+1,points:[a,b],deck});
    }
  }
  if (!legs.length) return null;
  const meta={roadId:road.id,from:road.from,to:road.to,width:road.width,similarity:road.similarity};
  for (const section of sections) {
    section.full=section.deck ? {...section.deck,roadId:road.id,built:1} :
      {...meta,id:road.id+':'+section.start,points:section.points,rounded:!decks.size};
  }
  return {id:road.id,meta,legs,tokens,sections,totalMs,cursor:0,rendered:null};
}

function readRows(saved) {
  const rows=new Map();
  if (saved?.version!==1 || !Array.isArray(saved.routes)) return rows;
  for (const row of saved.routes.slice(0,maxRoutes)) {
    if (!Array.isArray(row)) continue;
    const [id,cursor,tokens]=row;
    if (validId(id) && Number.isFinite(cursor) && cursor>=0 && cursor<=maxPoints &&
        Array.isArray(tokens) && tokens.length<=maxPoints && tokens.every(t=>typeof t==='string' && /^[a-z0-9]{1,7}$/.test(t))) {
      rows.set(id,{id,cursor:Math.min(cursor,tokens.length),tokens});
    }
  }
  return rows;
}

function restoredCursor(previous, plan) {
  if (!previous) return 0;
  let aligned=0;
  while (aligned<previous.cursor && aligned<plan.tokens.length && previous.tokens[aligned]===plan.tokens[aligned]) aligned++;
  return Math.min(aligned,previous.cursor);
}

function projectPlan(plan) {
  if (plan.rendered) return plan.rendered;
  const roads=[],bridges=[];
  for (const part of plan.sections) {
    if (part.start>=plan.cursor) break;
    if (part.deck?.existing) continue;
    if (plan.cursor>=part.end) {
      (part.deck?bridges:roads).push(part.full);
    } else if (part.deck) {
      bridges.push({...part.full,built:plan.cursor-part.start});
    } else {
      const index=Math.floor(plan.cursor),fraction=plan.cursor-index;
      const points=part.points.slice(0,index-part.start+1);
      if (fraction>0) points.push(pointAt(plan.legs[index].a,plan.legs[index].b,fraction));
      if (points.length>1) roads.push({...part.full,points});
    }
  }
  return plan.rendered={roads,bridges};
}

const complete=plan=>plan.cursor>=plan.legs.length;
const bridgeGeometryKey=deck=>[pointKey(deck.start),pointKey(deck.end)].sort().join('/')+':'+deck.width;

export function createVillageConstruction(saved) {
  let previousRows=readRows(saved), initialized=saved?.version===1 && saved.initialized===true;
  let lastId=saved?.version===1 && validId(saved.lastId)?saved.lastId:null;
  let plans=[],byId=new Map(),revision=0,bridgeRevision=0,cached=null;
  let completedBridges=[],bridgeKeys=new Set(),completedRoadIds=new Set();
  // Only retain previously open decks when a currently approved route still
  // uses that exact physical crossing. Reversing a route shares the same deck.
  let restoredDecks=new Set(saved?.version===1 && Array.isArray(saved.decks)
    ? saved.decks.slice(0,maxRoutes*4).filter(key=>typeof key==='string'&&key.length<=256) : []);

  function updateDecks(){
    const next=new Map();
    for (const plan of plans) {
      for (const part of plan.sections) {
        if (!part.deck || part.deck.existing) continue;
        const key=bridgeGeometryKey(part.full);
        if (!next.has(key) && (part.end<=plan.cursor || bridgeKeys.has(key) || restoredDecks.has(key))) next.set(key,part.full);
      }
    }
    const same=next.size===bridgeKeys.size && [...next.keys()].every(key=>bridgeKeys.has(key));
    if (!same || [...next.values()].some((deck,i)=>deck.roadId!==completedBridges[i]?.roadId)) {
      completedBridges=[...next.values()];
      bridgeKeys=new Set(next.keys());
      bridgeRevision++;
    }
    restoredDecks.clear();
  }

  function updateOpenRoads() {
    const next=plans.filter(complete).map(plan=>plan.id);
    if (completedRoadIds.size!==next.length || next.some(id=>!completedRoadIds.has(id))) completedRoadIds=new Set(next);
  }

  function unfinished(){return plans.find(plan=>!complete(plan));}

  function step(plan, cursor){
    plan.cursor=cursor;plan.rendered=null;
    if (complete(plan)) lastId=plan.id;
  }

  // Reusing an existing deck does not create a second construction site.
  function skipBuiltDecks(){
    let plan=unfinished();
    while (plan) {
      const index=Math.floor(plan.cursor),leg=plan.legs[index];
      if (!leg.deck || (!leg.deck.existing && !bridgeKeys.has(leg.key))) break;
      step(plan,index+1);
      plan=unfinished();
    }
  }

  function reconcile(roads,{seedComplete=false,ready=true}={}) {
    if (!ready) return false;
    const fresh=new Map();
    for (const road of roads||[]) {
      if (fresh.size>=maxRoutes) break;
      if (fresh.has(road?.id)) continue;
      const plan=makePlan(road);
      if (plan) fresh.set(plan.id,plan);
    }
    let changed=!initialized || fresh.size!==plans.length || previousRows.size>0 || restoredDecks.size>0;
    const pending=[...fresh.values()].filter(p=>!byId.has(p.id)&&!previousRows.has(p.id));
    // Newly warranted crossings enter first among new jobs, without
    // interrupting the crew's current assignment or reordered snapshots.
    const crossing=plan=>plan.legs.some(leg=>leg.deck&&!leg.deck.existing);
    pending.sort((a,b)=>Number(crossing(b))-Number(crossing(a)));
    const ordered=[...new Set([...byId.keys(),...previousRows.keys(),...pending.map(p=>p.id)])];
    const next=[];
    for (const id of ordered) {
      const plan=fresh.get(id);
      if (!plan) continue;
      const old=byId.get(id);
      if (old && old.meta.width===plan.meta.width && old.meta.similarity===plan.meta.similarity &&
          old.meta.from===plan.meta.from && old.meta.to===plan.meta.to &&
          old.tokens.length===plan.tokens.length && old.tokens.every((v,i)=>v===plan.tokens[i])) {
        next.push(old);continue;
      }
      changed=true;
      plan.cursor=!initialized && seedComplete && !crossing(plan) ? plan.legs.length : restoredCursor(old||previousRows.get(id),plan);
      next.push(plan);
    }
    if (!changed) return false;
    initialized=true;previousRows=new Map();
    plans=next;byId=new Map(next.map(plan=>[plan.id,plan]));
    if (!byId.has(lastId) || !complete(byId.get(lastId))) lastId=null;
    updateDecks();skipBuiltDecks();updateOpenRoads();
    revision++;cached=null;
    return true;
  }

  function advance(deltaMs) {
    if (!Number.isFinite(deltaMs) || deltaMs<=0) return false;
    let remaining=deltaMs,plan=unfinished();
    if (!plan) return false;
    while (plan && remaining>0) {
      const index=Math.floor(plan.cursor),leg=plan.legs[index];
      const required=(index+1-plan.cursor)*leg.time;
      const nextCursor=plan.cursor+remaining/leg.time;
      if (remaining<required && nextCursor<index+1) {
        step(plan,nextCursor);
        break;
      }
      step(plan,index+1);
      remaining=Math.max(0,remaining-required);
      if (leg.deck&&!leg.deck.existing) updateDecks();
      skipBuiltDecks();plan=unfinished();
    }
    updateOpenRoads();revision++;cached=null;
    return true;
  }

  function view() {
    if (cached) return cached;
    const roads=[],decks=new Map(completedBridges.map(deck=>[bridgeGeometryKey(deck),deck])),current=unfinished();
    let completed=0;
    for (const plan of plans) {
      const geometry=projectPlan(plan);
      roads.push(...geometry.roads);
      for (const deck of geometry.bridges) {
        const key=bridgeGeometryKey(deck),prior=decks.get(key);
        if (!prior || deck.built>prior.built) decks.set(key,deck);
      }
      if (complete(plan)) completed++;
    }
    let active=null;
    if (current) {
      const index=Math.floor(current.cursor),leg=current.legs[index],fraction=current.cursor-index;
      const part=current.sections.find(section=>index<section.end);
      const builtMs=leg.startMs+fraction*leg.time, startMs=current.legs[part.start].startMs;
      const endMs=current.legs[part.end]?.startMs??current.totalMs;
      const phaseProgress=(builtMs-startMs)/(endMs-startMs);
      active={roadId:current.id,from:current.meta.from,to:current.meta.to,kind:leg.deck?'bridge':'road',
        position:pointAt(leg.a,leg.b,fraction),direction:leg.direction,phaseProgress,progress:builtMs/current.totalMs};
    }
    const finished=byId.get(lastId);
    const lastCompleted=finished&&complete(finished) ? {roadId:finished.id,from:finished.meta.from,to:finished.meta.to,
      position:finished.legs.at(-1).b} : null;
    return cached={revision,bridgeRevision,roads,bridges:[...decks.values()],completedBridges,completedRoadIds,active,lastCompleted,
      completed,queued:plans.length-completed-Number(Boolean(current))};
  }

  function snapshot() {
    const rows=plans.length ? plans : [...previousRows.values()];
    return {version:1,initialized,lastId,decks:[...(plans.length?bridgeKeys:restoredDecks)],routes:rows.map(({id,cursor,tokens})=>[id,cursor,tokens.slice(0,Math.ceil(cursor))])};
  }
  return {reconcile,advance,view,snapshot};
}
