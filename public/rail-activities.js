import {mapTranscriptText} from './world-dialogue.js';

const MINUTE = 60_000;
const activeStatuses = new Set(['starting', 'running', 'stopping']);
const commonStops = new Set(['丸の内', '県庁前', '大町', '大学前', '西町', '荒町', '桜橋', '上本町', '東新町']);
const railContext = /(?:駅|電停|停留場|電車|市電|路面電車|列車|鉄道|乗車|下車|乗り換え|乗換|時刻表|富山港線|\b(?:station|tram|railway)\b)/u;
const toyamaContext = /(?:富山|とやま|\btoyama\b)/u;
const otherServices = /(?:新幹線|あいの風とやま鉄道|高山本線|氷見線|城端線|大阪環状線|地下鉄)/u;

const normalize = value => typeof value === 'string' ? value.normalize('NFKC').toLowerCase().trim() : '';
const escapeRegExp = text => text.replace(/[.*+?^$\x7B\x7D()|[\]\\]/g, '\\$&');

function addName(index, value, id) {
  const name = normalize(value);
  if (!name || /^\d+$/u.test(name)) return;
  if (!index.has(name)) index.set(name, new Set());
  index.get(name).add(id);
}

// Longest first prevents 南富山駅前 and 富山駅 from matching the same mention.
function makeMatcher(index) {
  const names = [...index.keys()].sort((a, b) => b.length - a.length);
  return names.length ? new RegExp(names.map(escapeRegExp).join('|'), 'gu') : null;
}

function matchingNames(text, matcher) {
  return matcher ? text.matchAll(matcher) : [];
}

function hasNameBoundaries(text, name, start) {
  const before = text[start - 1] || '';
  const after = text[start + name.length] || '';
  if (/^[a-z0-9]/u.test(name) && /[a-z0-9]/u.test(before)) return false;
  if (/[a-z0-9]$/u.test(name) && /[a-z0-9]/u.test(after)) return false;
  // A directional prefix often makes a distinct station, e.g. 西富山駅.
  return !/^[\p{Script=Han}]/u.test(name) || !/^[新旧東西南北上下中元]$/u.test(before);
}

function chatText(chat) {
  const messages = Array.isArray(chat.messages) ? chat.messages : [];
  const text = [mapTranscriptText(chat.title).slice(0, 240)];
  const recent = messages.slice(-32);
  if (messages.length > recent.length) {
    const first = messages.find(message => message?.role === 'user');
    if (first && !recent.includes(first)) recent.unshift(first);
  }
  for (const message of recent) {
    if (message?.role === 'user' || message?.role === 'assistant') {
      text.push(mapTranscriptText(message.text).slice(0, 2400));
    }
  }
  return normalize(text.join('\n'));
}

// Read stop particles within one sentence. Each set can contain several platforms
// at the same named stop. Later sentences may update a previously stated trip.
function directedJourney(text, mentions) {
  let latest = null, stationIndex = 0;
  for (const match of text.matchAll(/[^。！？!?\n]+/gu)) {
    const sentence = match[0];
    const end = match.index + sentence.length;
    const stations = [];
    while (stationIndex < mentions.length && mentions[stationIndex].start < end) {
      const station = mentions[stationIndex++];
      const tail = text.slice(station.end, end).replace(/^\s*(?:駅|電停|停留場)?\s*[」』）)]?\s*/u, '');
      stations.push({ids:station.ids, tail, start:station.start - match.index, position:station.end - match.index});
    }
    const origins = stations.filter(station => station.tail.startsWith('から'));
    const origin = origins.at(-1);
    const from = origin?.position ?? sentence.indexOf('から');
    if (from < 0 || !stations.length) continue;
    const destinations = stations.filter(station => station.position > from && /^(?:まで|へ|に(?!寄))/u.test(station.tail));
    const via = stations.filter((station, i) => {
      if (origins.length > 1 && station.position <= from) return false;
      // Stops sharing one 経由 marker can be listed as A・B or AとB.
      let last = i;
      while (last + 1 < stations.length && /^(?:駅|電停|停留場)?\s*[、,・と]\s*$/u.test(
        sentence.slice(stations[last].position, stations[last+1].start))) last += 1;
      return /^(?:を?経由|を通って|に寄って)/u.test(stations[last].tail);
    });
    const destination = destinations.at(-1);
    const afterFrom = sentence.slice(from + 2);
    // If the named destination or a via stop is unknown, no listed train
    // establishes this trip. Do not reinterpret its other endpoint as a boarding stop.
    const unknownDestination = !destination && /(?:まで|へ|(?:駅|停留場|電停)に)/u.test(afterFrom);
    const unknownVia = (sentence.match(/経由/gu) || []).length > via.filter(station => /経由/u.test(station.tail.slice(0, 3))).length;
    if (!origin && !destination) continue;
    latest = {origin:origin?.ids, calls:[...via.map(stop => stop.ids), ...(destination ? [destination.ids] : [])],
      unresolved:!origin || unknownDestination || unknownVia};
  }
  return latest;
}

function followsJourney(departure, journey) {
  if (!journey) return true;
  if (journey.unresolved || !journey.origin.has(departure.stopId)) return false;
  if (!journey.calls.length) return true;
  if (!Array.isArray(departure.onwardStopIds)) return false;
  let index = 0;
  for (const stopId of departure.onwardStopIds) {
    if (journey.calls[index].has(stopId)) {
      index += 1;
      if (index === journey.calls.length) return true;
    }
  }
  return false;
}

function railMentions(text, catalog) {
  const local = toyamaContext.test(text);
  const routes = new Set();
  const routeSpans = [];
  for (const match of matchingNames(text, catalog.routeMatcher)) {
    const name = match[0];
    if (!hasNameBoundaries(text, name, match.index)) continue;
    if (name === '環状線' && text.slice(0, match.index).endsWith('大阪')) continue;
    if ((name === '環状線' || name === '市内軌道線' || /^\d+系統$/u.test(name)) && !local) continue;
    for (const route of catalog.routes.get(name)) routes.add(route);
    routeSpans.push([match.index, match.index + name.length]);
  }
  const stops = new Set(), mentions = [];
  for (const match of matchingNames(text, catalog.stopMatcher)) {
    const name = match[0];
    if (!hasNameBoundaries(text, name, match.index)) continue;
    // A station used as a branch label in a route name is not a separate stop mention.
    if (routeSpans.some(([start, end]) => start <= match.index && match.index + name.length <= end)) continue;
    const tail = text.slice(match.index + name.length);
    const stationMention = /(?:駅|電停|停留場|\bstation\b)/u.test(name) || /^(?:駅|電停|停留場|\s+station\b)/u.test(tail);
    const lineStart = text.lastIndexOf('\n', match.index - 1) + 1;
    const lineEnd = text.indexOf('\n', match.index);
    const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd);
    if (!stationMention && !railContext.test(line) && !routes.size && !/から[^。！？]*(?:まで|へ|に)/u.test(line)) continue;
    const ids = new Set();
    for (const stopId of catalog.stops.get(name)) {
      const canonical = normalize(catalog.stopById.get(stopId).name).replace(/(?:駅|電停|停留場)$/u, '');
      if (!local && commonStops.has(canonical)) continue;
      stops.add(stopId);
      ids.add(stopId);
    }
    if (ids.size) mentions.push({start:match.index, end:match.index + name.length, ids});
  }
  return {stops, routes, journey:directedJourney(text, mentions)};
}

function timetableCatalog(schedule) {
  const stopById = new Map();
  const stops = new Map();
  for (const stop of schedule.stops) {
    if (!stop?.id || !normalize(stop.name)) continue;
    stopById.set(stop.id, stop);
    const stationName = normalize(stop.name);
    addName(stops, stationName, stop.id);
    const shortName = stationName.replace(/\s*\([^()]+\)\s*$/u, '');
    if (shortName !== stationName) addName(stops, shortName, stop.id);
    if (Array.isArray(stop.aliases)) {
      for (const alias of stop.aliases) addName(stops, alias, stop.id);
    }
  }
  const departures = schedule.departures.filter(departure => departure && stopById.has(departure.stopId)
    && Number.isFinite(departure.departureAt) && normalize(departure.route));
  const routes = new Map();
  for (const route of new Set(departures.map(departure => departure.route))) {
    const name = normalize(route);
    addName(routes, /^\d+$/u.test(name) ? name + '系統' : name, route);
    // The Toyama Port Line timetable distinguishes destinations in parentheses.
    const base = name.replace(/\s*\([^()]+\)\s*$/u, '');
    if (base !== name) addName(routes, base, route);
  }
  return {stopById, stops, routes, departures, stopMatcher:makeMatcher(stops), routeMatcher:makeMatcher(routes)};
}

function phaseAt(departureAt, nowMs) {
  const remaining = departureAt - nowMs;
  if (remaining <= -2 * MINUTE || remaining > 15 * MINUTE) return null;
  if (remaining <= 0) return 'riding';
  return remaining <= 3 * MINUTE ? 'waiting' : 'approaching';
}

function nextActivity(mentions, catalog, nowMs) {
  const {stops, routes} = mentions;
  if (!stops.size && !routes.size) return null;
  let eligible = catalog.departures.filter(departure => (!routes.size || routes.has(departure.route))
    && (!stops.size || stops.has(departure.stopId)) && followsJourney(departure, mentions.journey));
  if (!stops.size) {
    // For a line-only mention, follow one stop rather than switching stops
    // every time another tram on that line departs somewhere in the city.
    const served = new Set(eligible.map(departure => catalog.stopById.get(departure.stopId).name));
    const anchorStation = served.has('富山駅') ? '富山駅' : [...served].sort()[0];
    eligible = eligible.filter(departure => catalog.stopById.get(departure.stopId).name === anchorStation);
  }
  let aboard = null, upcoming = null;
  for (const departure of eligible) {
    const time = departure.departureAt;
    if (!phaseAt(time, nowMs)) continue;
    if (time <= nowMs) {
      if (!aboard || time > aboard.departureAt) aboard = departure;
    } else if (!upcoming || time < upcoming.departureAt) {
      upcoming = departure;
    }
  }
  // Keep the resident aboard through the riding window, including at busy stops.
  const selected = aboard || upcoming;
  if (!selected) return null;
  return {
    stopId:selected.stopId, station:catalog.stopById.get(selected.stopId).name,
    route:selected.route, routeId:selected.routeId, tripId:selected.tripId,
    headsign:selected.headsign, departureAt:selected.departureAt, phase:phaseAt(selected.departureAt, nowMs),
  };
}

// This projection only reads local chat text. Only timetable data crosses the network.
export function buildRailActivities(chats, schedule, nowMs) {
  if (!Number.isFinite(nowMs) || !Array.isArray(chats) || !Array.isArray(schedule?.stops)
    || !Array.isArray(schedule.departures) || !schedule.departures.length) return [];
  const catalog = timetableCatalog(schedule);
  const activities = [];
  const seen = new Set();
  for (const chat of chats) {
    if (typeof chat?.id !== 'string' || !chat.id || seen.has(chat.id) || activeStatuses.has(chat.status)) continue;
    seen.add(chat.id);
    const text = chatText(chat);
    const mentions = railMentions(text, catalog);
    if (!mentions.routes.size && otherServices.test(text) && !/(?:市電|路面電車|市内電車|富山地鉄)/u.test(text)) continue;
    const activity = nextActivity(mentions, catalog, nowMs);
    if (activity) activities.push({conversationId:chat.id, ...activity});
  }
  return activities;
}
