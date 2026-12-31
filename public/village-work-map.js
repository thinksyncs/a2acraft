import {worldText} from './i18n-world.js';
import {mapBuildingBounds} from './world-map-models.js';
import {projectModel} from './world-model-descriptors.js';

function control(className, onClick) {
  const button = document.createElement('button');
  button.type = 'button'; button.className = className; button.onclick = onClick; button.hidden = true;
  return button;
}
function place(node, x, y) {
  node.style.left = Math.round(x) + 'px'; node.style.top = Math.round(y) + 'px';
}

export function createVillageWorkMap({status,open,openDistrict,focusHandoff}) {
  const layer = document.createElement('div'); layer.className = 'village-work-markers';
  const line = document.createElement('div'); line.className = 'work-handoff-line'; line.hidden = true;
  const route = control('work-route', () => open(trace.toId, route));
  route.dataset.workHandoff = '';
  const clear = control('work-route-clear', () => {
    clearTrace();
    layer.parentElement?.querySelector('canvas')?.focus({preventScroll:true});
  });
  clear.textContent = '×';
  const routeActions = document.createElement('div'); routeActions.className = 'work-route-actions';
  routeActions.append(route, clear); routeActions.hidden = true;
  layer.append(line,routeActions);
  let layout, records = new Map(), markers = [], districts = [], trace, viewport;

  function clearTrace() {
    if (!trace) return;
    trace = null; line.hidden = true; routeActions.hidden = true;
    if (viewport) position(viewport);
  }
  function rebuildDistricts() {
    for (const district of districts) district.node.remove();
    districts = [];
    const alerts = new Map();
    for (const record of records.values()) {
      if (!record.conversationId || !['attention','unknown'].includes(record.status)) continue;
      const rows = alerts.get(record.conversationId) || [];
      rows.push(record); alerts.set(record.conversationId,rows);
    }
    for (const [index, district] of (layout?.neighborhoods || []).entries()) {
      const rows = district.members.flatMap(id=>alerts.get(id) || []);
      if (!rows.length) continue;
      const label = worldText('集落{district} · 要対応{count}件',{district:index+1,count:rows.length});
      const node = control('work-map-district',()=>openDistrict(index,rows,node));
      node.dataset.workDistrict = String(index+1); node.dataset.workIds = JSON.stringify(rows.map(row=>row.id)); node.textContent = label;
      layer.append(node); districts.push({node,at:district,rows});
    }
    districts.sort((a,b)=>b.rows.length-a.rows.length);
  }
  function update(scoped, visible) {
    records = new Map(scoped.map(row=>[row.id,row]));
    for (const marker of markers) marker.node.remove();
    markers = [];
    if (trace && !records.get(trace.toId)?.dependencies?.some(dep=>dep.id===trace.fromId)) clearTrace();
    const seen = new Set();
    for (const row of visible) {
      if (!row.conversationId || seen.has(row.conversationId)) continue;
      seen.add(row.conversationId);
      const node = control('work-map-marker', () => open(row.id,node));
      node.tabIndex = -1; // The same record is available in the keyboard overview.
      node.setAttribute('aria-label',[row.title,row.owner,row.stage].filter(Boolean).join(' · '));
      const title = document.createElement('small'); title.textContent = row.title;
      node.append(status(row),title); layer.append(node);
      markers.push({row,node});
    }
    rebuildDistricts();
    if (viewport) position(viewport);
  }
  function endpoints(fromId,toId) {
    const from = records.get(fromId), to = records.get(toId);
    if (!from || !to || from.conversationId === to.conversationId) return null;
    const start = layout?.homes.get(from.conversationId), end = layout?.homes.get(to.conversationId);
    return start && end ? {start,end,from,to} : null;
  }
  function select(fromId,toId) {
    const points = endpoints(fromId,toId);
    if (!points) return;
    trace = {fromId,toId};
    const {start,end,from,to} = points;
    route.textContent = [from.owner || from.title,to.owner || to.title].join(' → ');
    route.title = [from.title,to.title].join(' → ');
    route.setAttribute('aria-label',worldText('引き継ぎを見る · {from} → {to}',{from:from.title,to:to.title}));
    clear.setAttribute('aria-label',worldText('引き継ぎの道を閉じる'));
    route.hidden = false; clear.hidden = false; routeActions.hidden = false;
    focusHandoff(start,end); route.focus({preventScroll:true});
  }
  function position(next) {
    viewport = next;
    const {people,projects,transform,width,height,semanticLayout,distant} = viewport;
    if (semanticLayout !== layout) {layout = semanticLayout; rebuildDistricts();}
    const scale = transform.scale;
    const point = at => ({x:transform.x + at.x*scale, y:transform.y + at.y*scale});
    const placed = [];
    function show(node, at, yOffset, district = false) {
      if (!at) { node.hidden = true; return; }
      const p = point(at), x = Math.round(p.x), y = Math.round(p.y+yOffset);
      // At island scale, neighboring settlement centers can share the same pixel.
      const offsets = district ? [0,-32,32,-64,64] : [0];
      const offset = offsets.find(dy => x >= 58 && x <= width-58 && y+dy >= 42 && y+dy <= height-20 &&
        !placed.some(other=>Math.abs(other.x-x)<115 && Math.abs(other.y-y-dy)<30));
      node.hidden = offset === undefined;
      if (node.hidden) return;
      placed.push({x,y:y+offset}); place(node,x,y+offset);
    }
    for (const {node,at} of districts) {
      if (distant && !trace) show(node,at,-8,true); else node.hidden = true;
    }
    for (const {node,row} of markers) {
      if (trace || (distant && districts.length)) { node.hidden = true; continue; }
      const site = projects.find(p=>p.conversationId===row.conversationId);
      const owner = people.find(p=>p.conversationId===row.conversationId);
      if (row.status === 'completed' && site) {
        // Put the receipt above the roof. The building underneath has its own action.
        const bounds = mapBuildingBounds(projectModel(site));
        show(node,{x:site.x, y:bounds.top},-8);
      } else show(node,owner || site,-15);
    }
    if (!trace) return;
    const points = endpoints(trace.fromId,trace.toId);
    if (!points) { clearTrace(); return; }
    const a = point(points.start), b = point(points.end);
    const dx = b.x-a.x, dy = b.y-a.y;
    line.hidden = false; place(line,a.x,a.y);
    line.style.width = Math.hypot(dx,dy)+'px';
    line.style.transform = 'rotate('+Math.atan2(dy,dx)+'rad)';
    const x = (a.x+b.x)/2, y = (a.y+b.y)/2;
    routeActions.hidden = x < 0 || x > width || y < 0 || y > height;
    place(routeActions,Math.max(72,Math.min(x,width-72)), Math.max(24,Math.min(y,height-24)));
  }
  return {layer,update,position,canTrace:(fromId,toId)=>Boolean(endpoints(fromId,toId)),select,clearTrace};
}
