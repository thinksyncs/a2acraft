import {worldText, setWorldLabel, getLocale} from './i18n-world.js';
import {latestConversationExchange} from './conversation-details.js';
import {conversationTransit} from './conversation-transit.js';

const excerpt = value => {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > 96 ? text.slice(0, 95) + '…' : text;
};

// Display the user's actual request, never a fabricated description or a tool log.
export function villageConversationContext(chat = {}) {
  const [current] = latestConversationExchange(chat);
  return current ? {label:current.label === worldText('最新の依頼') ? worldText('直近の依頼') : worldText('直近の返答'), text:excerpt(current.text)} :
    {label:worldText('会話'), text:worldText('履歴を開いて内容を確認できます。')};
}

export function nearbyVillageConversations({residents = [], homes, point, limit = 2}) {
  if (!homes || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return [];
  return residents.filter(person => homes.has(person.conversationId)).map(person => {
    const home = homes.get(person.conversationId);
    return {...person, distance:Math.hypot(home.x - point.x, home.y - point.y)};
  }).sort((a,b) => a.distance-b.distance || a.conversationId.localeCompare(b.conversationId)).slice(0,limit);
}

const transitKinds = {rail:'鉄道', bus:'バス路線', ferry:'航路', trail:'登山道', cycle:'自転車道'};
function transitLabel(transit) {
  if (!transit) return '';
  const mode = worldText(transitKinds[transit.kind]);
  return transit.name ? worldText('{mode} · {name}', {mode, name:transit.name}) : mode;
}

function sharedRouteLabel(a, b) {
  if (!a || a.kind !== b?.kind || a.name.toLowerCase() !== b.name.toLowerCase()) return '';
  return a.name || worldText(transitKinds[a.kind]);
}

// Both views label the same existing village road from its endpoint conversations.
export function conversationRoadSigns(roads, transitFor) {
  const signs = [];
  for (const {from,to,points} of roads) {
    const label = sharedRouteLabel(transitFor(from),transitFor(to));
    if (!label || points.length < 2) continue;
    const middle = (points.length - 1) / 2;
    const a = points[Math.floor(middle)], b = points[Math.ceil(middle)];
    signs.push({label, x:(a.x+b.x)/2, y:(a.y+b.y)/2});
  }
  return signs;
}

export function drawConversationRoadSigns(context, signs, scale, viewport) {
  if (!signs.length || scale < .3) return;
  context.save();
  context.scale(1/scale,1/scale);
  context.font = '600 12px system-ui, sans-serif';
  context.textAlign = 'center'; context.textBaseline = 'middle';
  const placed = [];
  for (const sign of signs) {
    if (sign.x < viewport.left || sign.x > viewport.right || sign.y < viewport.top || sign.y > viewport.bottom) continue;
    const x = sign.x*scale, y = sign.y*scale - 9;
    const width = context.measureText(sign.label).width + 12;
    if (placed.some(box => Math.abs(box.x-x) < (box.width+width)/2+4 && Math.abs(box.y-y) < 21)) continue;
    context.fillStyle = '#253b32'; context.fillRect(x-width/2,y-9,width,18);
    context.fillStyle = '#fff0c9'; context.fillText(sign.label,x,y);
    placed.push({x,y,width});
  }
  context.restore();
}

export function createVillageContext({onTalk, onVisit = onTalk, getTransit = conversationTransit}) {
  const panel = document.createElement('details');
  panel.className = 'village-context'; panel.id = 'village-context';
  // Pick an initial layout only. A resize or a new report must not undo the user's toggle.
  panel.open = !globalThis.matchMedia?.('(max-width: 700px), (max-height: 520px)').matches;
  const summary = document.createElement('summary'); setWorldLabel(summary,'この辺りの会話');
  const list = document.createElement('div'); list.className = 'village-context-list';
  panel.append(summary,list);
  let signature = '';
  return {element:panel, update({residents, homes, point, chats = [], roads = [], hidden = false, revision = ''}) {
    panel.hidden = hidden || !residents.length;
    if (panel.hidden) return;
    const rows = nearbyVillageConversations({residents,homes,point});
    const byId = new Map(chats.map(chat => [chat.id,chat]));
    const byResident = new Map(residents.map(person => [person.conversationId, person]));
    const connections = new Map();
    const strongestFirst = [...roads].sort((a,b) => b.similarity - a.similarity);
    const data = rows.map(person => {
      const id = person.conversationId, chat = byId.get(id);
      const transit = getTransit(chat);
      let connection = null;
      for (const road of strongestFirst) {
        const other = road.from === id ? road.to : road.to === id ? road.from : null;
        if (!other || id === other || connections.get(other) === id || !homes.has(other) || !byResident.has(other)) continue;
        const linkedTransit = getTransit(byId.get(other));
        const sharedRoute = sharedRouteLabel(transit,linkedTransit);
        const title = byResident.get(other).title;
        connection = {id:other, label:sharedRoute ? worldText('{route} → {title}', {route:sharedRoute, title})
          : worldText('話題でつながる道 → {title}', {title})};
        connections.set(id,other);
        break;
      }
      return {id, name:person.name, title:person.title, context:villageConversationContext(chat), transit:transitLabel(transit), connection};
    });
    const next = JSON.stringify([revision,getLocale(),data]);
    if (signature === next) return;
    signature = next; list.replaceChildren();
    for (const {id,name:residentName,title:chatTitle,context,transit,connection} of data) {
      const stop = document.createElement('div'); stop.className = 'village-context-stop';
      const row = document.createElement('button'); row.type = 'button'; row.className = 'village-context-row';
      row.setAttribute('aria-label',worldText("{name}に話しかける · {title}", {name:residentName,title:chatTitle}) + (transit ? ' · ' + transit : ''));
      const title = document.createElement('strong'); title.textContent = chatTitle;
      const name = document.createElement('small'); name.textContent = residentName;
      const text = document.createElement('span'); text.textContent = context.label+(getLocale()==='en'?': ':'：')+context.text;
      const talk = document.createElement('small'); talk.className = 'village-context-talk'; setWorldLabel(talk,'すぐ話す');
      row.append(title,name,talk,text);
      if (transit) {
        const route = document.createElement('small'); route.className = 'village-context-transit'; route.textContent = transit;
        row.append(route);
      }
      row.onclick = () => onTalk(id); stop.append(row);
      const visit = document.createElement('button'); visit.type = 'button'; visit.className = 'village-context-visit';
      setWorldLabel(visit,'歩いて訪ねる');
      visit.setAttribute('aria-label',worldText('{name}を歩いて訪ねる',{name:residentName}));
      visit.onclick = () => onVisit(id); stop.append(visit);
      if (connection) {
        const link = document.createElement('button'); link.type = 'button'; link.className = 'village-context-road';
        link.dataset.origin = id; link.dataset.destination = connection.id; link.textContent = connection.label;
        link.onclick = () => onVisit(connection.id); stop.append(link);
      }
      list.append(stop);
    }
  }};
}
