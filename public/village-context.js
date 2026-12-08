import {worldText, setWorldLabel, getLocale} from './i18n-world.js';
import {latestConversationExchange, repeatsConversationHeading} from './conversation-details.js';
import {mapStorage} from './map-storage.js';
import {createConversationTextSizeControl} from './conversation-text-size.js';
import {createMapConversationCard} from './map-conversation-card.js';
import {conversationTransit} from './conversation-transit.js';

const excerpt = value => {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > 96 ? text.slice(0, 95) + '…' : text;
};

// Display the user's actual request, never a fabricated description or a tool log.
function conversationPreview(entries) {
  const [current] = entries;
  return current ? {label:current.label === worldText('最新の依頼') ? worldText('直近の依頼') : worldText('直近の返答'), text:excerpt(current.text)} :
    {label:worldText('会話'), text:worldText('履歴を開いて内容を確認できます。')};
}

export function villageConversationContext(chat = {}) {
  return conversationPreview(latestConversationExchange(chat));
}

export function nearbyVillageConversations({residents = [], homes, point, limit = 2, overlap = 0}) {
  if (!homes || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return [];
  const ordered = residents.filter(person => homes.has(person.conversationId)).map(person => {
    const home = homes.get(person.conversationId);
    return {...person, distance:Math.hypot(home.x - point.x, home.y - point.y)};
  }).sort((a,b) => a.distance-b.distance || a.conversationId.localeCompare(b.conversationId));
  const near = ordered.slice(0,limit);
  if (overlap <= 0) return near;
  // A keyboard reader opening Nearby can also reach every chat sharing either map target.
  const targets = near.map(person => homes.get(person.conversationId));
  return near.concat(ordered.slice(limit).filter(person => {
    const home = homes.get(person.conversationId);
    return targets.some(target => Math.hypot(home.x-target.x,home.y-target.y) <= overlap);
  }));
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

// Match the map's painted resident and party hit areas at the current zoom.
export function villagePeopleAtPoint({residents, groups, x, y, scale}) {
  const hits = [];
  for (const person of residents) {
    const distance = Math.hypot(person.x - x, person.y - 6 - y);
    if (distance < Math.max(15, 20 / scale)) hits.push({person, distance});
  }
  for (const group of groups) {
    for (const person of group.members) {
      const distance = Math.hypot(person.x - x, person.y - 9 - y);
      if (distance < Math.max(12, 14 / scale)) hits.push({person, group, distance});
    }
  }
  return hits.sort((a,b) => a.distance - b.distance);
}

// Keep a reader's place inside the scrollable panel when another turn grows above it.
function readingAnchor(panel, cards, remaining, focusedCard, focused) {
  if (!panel.open || (!focusedCard && !panel.scrollTop)) return null;
  const viewport = panel.getBoundingClientRect();
  const top = Math.max(0,viewport.top), bottom = Math.min(viewport.bottom,globalThis.innerHeight ?? Infinity);
  if (top >= bottom) return null;
  const visible = rect => rect.bottom > top && rect.top < bottom;
  let card = focusedCard;
  let action = null;
  if (card && remaining.has(card.dataset.conversationId) && visible(focused.getBoundingClientRect())) {
    // An expanded heading sticks to the top while its long body scrolls. Its
    // normal-flow card remembers how far into the conversation we were.
    if (focused !== card.firstElementChild) action = focused;
  } else {
    if (!panel.scrollTop) return null;
    card = cards.find(item => remaining.has(item.dataset.conversationId) && visible(item.getBoundingClientRect()));
  }
  if (!card) return null;
  return {id:card.dataset.conversationId, cardTop:card.getBoundingClientRect().top - viewport.top,
    actionClass:action?.className, actionTop:action && action.getBoundingClientRect().top - viewport.top};
}

export function createVillageContext({demo = false, onTalk, onVisit = onTalk, getTransit = conversationTransit}) {
  const panel = document.createElement('details');
  panel.className = 'village-context'; panel.id = 'village-context';
  // Pick an initial layout only. A resize or a new report must not undo the user's toggle.
  panel.open = !globalThis.matchMedia?.('(max-width: 700px), (max-height: 520px)').matches;
  const summary = document.createElement('summary'); summary.textContent = worldText('この辺りの会話');
  const list = document.createElement('div'); list.className = 'village-context-list';
  panel.append(summary,list,createConversationTextSizeControl({storage:mapStorage,demo}));
  let signature = '', input, picked = [];
  function update(value) {
    input = value;
    const {residents, homes, point, chats = [], roads = [], hidden = false, overlap = 0} = value;
    panel.hidden = hidden || !residents.length;
    if (panel.hidden) return;
    const byId = new Map(chats.map(chat => [chat.id,chat]));
    const byResident = new Map(residents.map(person => [person.conversationId, person]));
    picked = picked.filter(id => byResident.has(id));
    const rows = picked.length ? picked.map(id => byResident.get(id)) : nearbyVillageConversations({residents,homes,point,overlap});
    const label = picked.length ? worldText('この位置の会話（{count}）',{count:rows.length}) : worldText('この辺りの会話');
    const connections = new Map();
    const strongestFirst = [...roads].sort((a,b) => b.similarity - a.similarity);
    const data = rows.map(person => {
      const id = person.conversationId, chat = byId.get(id);
      const transit = getTransit(chat);
      let connection = null;
      for (const road of strongestFirst) {
        const other = road.from === id ? road.to : road.to === id ? road.from : null;
        if (!other || id === other || connections.get(other) === id || !homes?.has(other) || !byResident.has(other)) continue;
        const linkedTransit = getTransit(byId.get(other));
        const sharedRoute = sharedRouteLabel(transit,linkedTransit);
        const title = byResident.get(other).title;
        connection = {id:other, label:sharedRoute ? worldText('{route} → {title}', {route:sharedRoute, title})
          : worldText('話題でつながる道 → {title}', {title})};
        connections.set(id,other);
        break;
      }
      const entries = latestConversationExchange(chat);
      const context = conversationPreview(entries);
      return {id, name:person.name, title:person.title, preview:context.text,
        entries:entries.length ? entries : [context], transit:transitLabel(transit), connection};
    });
    const next = JSON.stringify([getLocale(),label,data]);
    if (signature === next) return;
    signature = next;
    const oldCards = Array.from(list.children);
    const expanded = new Set(oldCards.filter(card => card.dataset.expanded === 'true').map(card => card.dataset.conversationId));
    const focused = document.activeElement;
    const focusedCard = focused && list.contains(focused) && focused.closest('.village-context-stop');
    const anchor = readingAnchor(panel,oldCards,new Set(data.map(row=>row.id)),focusedCard,focused);
    const titles = new Set();
    const cards = data.map(({id,name,title,preview,entries,transit,connection}) => {
      function action(className, label, handler) {
        const button = document.createElement('button');
        button.type = 'button'; button.className = className;
        setWorldLabel(button,label); button.onclick = handler;
        return button;
      }
      const talk = action('village-context-talk','すぐ話す',() => onTalk(id));
      talk.setAttribute('aria-label',worldText('{name}に話しかける',{name}));
      const visit = action('village-context-visit','歩いて訪ねる',() => onVisit(id));
      visit.setAttribute('aria-label',worldText('{name}を歩いて訪ねる',{name}));
      const actions = [talk,visit];
      if (connection) {
        const link = document.createElement('button');
        link.type = 'button'; link.className = 'village-context-road';
        link.dataset.origin = id; link.dataset.destination = connection.id; link.textContent = connection.label;
        link.onclick = () => onVisit(connection.id); actions.push(link);
      }
      const normalized = title?.normalize('NFKC').trim();
      const showTitle = !titles.has(normalized) && !repeatsConversationHeading(title,entries[0].text);
      titles.add(normalized);
      const card = createMapConversationCard({id,name,title,preview,entries,transit,showTitle,actions});
      if (expanded.has(id)) card.setExpanded(true);
      return card;
    });
    summary.textContent = label;
    list.replaceChildren(...cards);
    const byCardId = new Map(cards.map(card => [card.dataset.conversationId,card]));
    const actionIn = (card,className) => card && Array.from(card.querySelectorAll('button')).find(button => button.className === className);
    if (focusedCard) {
      const card = byCardId.get(focusedCard.dataset.conversationId);
      (actionIn(card,focused.className) || card?.firstElementChild || byCardId.get(anchor?.id)?.firstElementChild || summary).focus({preventScroll:true});
    }
    if (anchor) {
      const card = byCardId.get(anchor.id);
      const action = anchor.actionClass && actionIn(card,anchor.actionClass);
      const offset = (action || card).getBoundingClientRect().top - panel.getBoundingClientRect().top;
      panel.scrollTop += offset - (action ? anchor.actionTop : anchor.cardTop);
    }
  }
  function reset() {
    if (!picked.length) return;
    picked = [];
    if (input) update(input);
  }
  panel.ontoggle = () => { if (!panel.open) reset(); };
  return {element:panel, update, reset, select(ids) {
    if (!input || ids.length < 2) return false;
    const available = new Set(input.residents.map(person => person.conversationId));
    const candidates = [...new Set(ids)].filter(id => available.has(id));
    if (candidates.length < 2) return false;
    picked = candidates;
    panel.open = true;
    update({...input,hidden:false});
    panel.scrollTop = 0;
    list.firstElementChild?.firstElementChild?.focus({preventScroll:true});
    return true;
  }};
}
