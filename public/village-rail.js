import {getLocale, setWorldLabel, worldText} from './i18n-world.js';
import {buildRailActivities} from './rail-activities.js';

const REFRESH_MS = 10 * 60_000;
const phases = {approaching:'停留場へ歩く',waiting:'電車を待つ',riding:'電車で移動中'};
const dateOptions = {timeZone:'Asia/Tokyo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'};
function time(value, withDate=false) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat(getLocale(), withDate ? {...dateOptions,month:'numeric',day:'numeric'} : dateOptions).format(date);
}

export function railActivityLabel(activity) {
  return worldText('{phase} · {station} {time}発 · {route}', {
    phase:worldText(phases[activity.phase]), station:activity.station, time:time(activity.departureAt),
    route:[activity.route,activity.headsign].filter(Boolean).join(' · ')
  });
}

// Both points belong to the first verified leg of this resident's own patrol.
// Stations are represented at walking distance within the village.
export function railResidentPose(patrol,activity,now,motion) {
  const leg = patrol?.legs.find(item=>item.walking);
  if (!leg) return patrol?.home?{...patrol.home,direction:'down',walking:false}:null;
  const minutes = (now-activity.departureAt)/60_000;
  let progress = 1;
  if (motion && activity.phase==='approaching') progress = Math.max(0,Math.min(1,(minutes+15)/12));
  if (motion && activity.phase==='riding') progress = Math.max(0,Math.min(1,1-minutes/2));
  const reverse = {up:'down',down:'up',left:'right',right:'left'};
  return {x:leg.from.x+(leg.to.x-leg.from.x)*progress, y:leg.from.y+(leg.to.y-leg.from.y)*progress,
    direction:activity.phase==='riding'?reverse[leg.direction]:leg.direction, walking:motion&&activity.phase==='approaching'};
}

export function drawRailMarkers(context,residents,scale) {
  for (const resident of residents) {
    if (!resident.railPhase) continue;
    const x=resident.x, y=resident.y-24, size=Math.max(5,Math.min(10,5/scale));
    context.save(); context.translate(x,y); context.scale(size/6,size/6);
    // A tram pictogram with two windows and rails stays legible at map zoom.
    context.fillStyle=resident.railPhase==='waiting'?'#f3d28a':'#c6e1d2';
    context.strokeStyle='#243c35'; context.lineWidth=1.4;
    context.fillRect(-5,-6,10,10); context.strokeRect(-5,-6,10,10);
    context.fillStyle='#33534b'; context.fillRect(-3.5,-4,2.8,3); context.fillRect(.7,-4,2.8,3);
    context.beginPath(); context.moveTo(-2.5,4); context.lineTo(-4.5,7);
    context.moveTo(2.5,4); context.lineTo(4.5,7); context.stroke(); context.restore();
  }
}

export function createVillageRail({api,demo,onChange,saveEnabled,now=Date.now}) {
  const panel=document.createElement('details'); panel.className='village-rail'; panel.id='village-rail';
  const summary=document.createElement('summary'); setWorldLabel(summary,'市内電車の時刻表');
  const hint=document.createElement('p'); setWorldLabel(hint,'富山市内電車の時刻表を取得し、会話に登場する停留場の発車時刻に合わせて村人が動きます。会話と停留場の照合はこの端末で行います。');
  const label=document.createElement('label'), toggle=document.createElement('input'), labelText=document.createElement('span');
  toggle.id='village-rail-enabled'; toggle.type='checkbox'; toggle.disabled=demo; setWorldLabel(labelText,'時刻表と村人の活動を連動'); label.append(toggle,labelText);
  const status=document.createElement('p'), next=document.createElement('p'); status.id='village-rail-status'; status.setAttribute('role','status');
  const source=document.createElement('p'), details=document.createElement('span'), link=document.createElement('a');
  link.target='_blank'; link.rel='noopener noreferrer'; source.append(details,link);
  const retry=document.createElement('button'); retry.id='village-rail-retry'; retry.type='button'; setWorldLabel(retry,'もう一度取得');
  panel.append(summary,hint,label,status,next,source,retry);
  let enabled=false,active=false,timer,request=null,failed=false,schedule=null,nextFetch=0;
  let context={hasToyama:false,availableChats:[]};
  let matches=new Map(),signature='[]';

  function paint() {
    panel.hidden=!context.hasToyama;
    toggle.checked=enabled; retry.hidden=!enabled||!failed||Boolean(request);
    source.hidden=!enabled||!schedule;
    if (!source.hidden) {
      details.textContent=worldText('取得 {time}（日本時間） · 出典 ',{time:time(schedule.fetchedAt,true)});
      link.textContent=schedule.sourceName;
      try { const url=new URL(schedule.sourceUrl); if (url.protocol==='https:') link.href=url.href; else link.removeAttribute('href'); }
      catch { link.removeAttribute('href'); }
    }
    const nearest=[...matches.values()].sort((a,b)=>a.departureAt-b.departureAt)[0];
    next.hidden=!nearest;
    next.textContent=nearest?railActivityLabel(nearest):'';
    const message=demo?'実際の時刻表は自分の村で利用できます。':
      !enabled?'':failed?(schedule?'更新できませんでした。前回取得した時刻表を表示しています。':'時刻表を取得できませんでした。'):
      !schedule&&request?'時刻表を取得中…':
      schedule?(matches.size?'時刻表上の活動 · {count}人（日本時間）':'今は発車時刻に連動する村人はいません。'):'';
    status.hidden=!message; status.textContent=message?worldText(message,{count:matches.size}):'';
  }

  function update() {
    const rows=enabled&&active&&schedule?buildRailActivities(context.availableChats,schedule,now()):[];
    const key=JSON.stringify(rows);
    if (key!==signature) {
      signature=key; matches=new Map(rows.map(item=>[item.conversationId,item]));
      onChange();
    }
    paint();
  }
  async function fetchSchedule() {
    if (!enabled||!active||!context.hasToyama||request) return;
    const current=new AbortController();
    request=current; failed=false; nextFetch=now()+REFRESH_MS; paint();
    try {
      const result=await api('rail/timetable',{},current.signal);
      if (request!==current) return;
      if (!Array.isArray(result?.stops)||!Array.isArray(result?.departures)) throw Error('timetable');
      schedule=result;
    } catch {
      if (request===current) failed=true;
    } finally {
      if (request===current) { request=null; update(); }
    }
  }
  function tick() {
    clearTimeout(timer);
    if (!active||!enabled||!context.hasToyama) {
      if (request) { request.abort(); request=null; nextFetch=0; }
      if (!enabled||!context.hasToyama) { schedule=null; failed=false; nextFetch=0; }
      update();
      return;
    }
    update();
    if (now()>=nextFetch) void fetchSchedule();
    timer=setTimeout(tick,60_000-(now()%60_000)+20);
  }
  toggle.onchange=()=>{
    if (!context.hasToyama||demo) { paint(); return; }
    enabled=toggle.checked;
    saveEnabled(enabled); tick();
  };
  retry.onclick=()=>void fetchSchedule();
  paint();
  return {
    element:panel, get:id=>matches.get(id),
    restore(value) { enabled=!demo&&value===true; tick(); },
    update,
    setContext(value) {
      context=value;
      if (!context.hasToyama) panel.open=false;
      tick();
    },
    setActive(value) {
      if (active===value) return;
      active=value;
      tick();
    },
    dispose() { active=false; clearTimeout(timer); request?.abort(); request=null; }
  };
}
