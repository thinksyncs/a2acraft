import {csvRecords} from './rail-gtfs.mjs';

const MINUTE = 60000;
const DAY = 24 * 60 * MINUTE;
const JST = 9 * 60 * MINUTE;
const WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function records(tables, name, optional = false) {
  const data = tables.get(name + '.txt');
  if (data !== undefined) return csvRecords(data);
  if (optional) return [];
  throw Error('Incomplete rail timetable');
}

function timeOffset(value) {
  const match = /^(\d{1,2}):([0-5]\d):([0-5]\d)$/.exec(value);
  if (!match || Number(match[1]) >= 48) return NaN;
  return ((Number(match[1]) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000;
}

export function compileRailSchedule(tables) {
  const stops = new Map(), routes = new Map(), trips = new Map();
  const calendars = [...records(tables, 'calendar', true)];
  const exceptions = new Map();
  const bounds = [];
  for (const row of calendars) bounds.push(row.start_date, row.end_date);
  for (const row of records(tables, 'calendar_dates', true)) {
    if (!exceptions.has(row.date)) exceptions.set(row.date, new Map());
    exceptions.get(row.date).set(row.service_id, row.exception_type);
    bounds.push(row.date);
  }
  const info = [...records(tables, 'feed_info', true)][0];
  const dates = bounds.filter(date => /^\d{8}$/.test(date)).sort();
  const start = info?.feed_start_date || dates[0], end = info?.feed_end_date || dates.at(-1);
  if (!dates.length || !start || !end) throw Error('Missing rail service dates');
  for (const row of records(tables, 'stops')) {
    if (row.stop_id && row.stop_name) stops.set(row.stop_id, {id:row.stop_id, name:row.stop_name});
  }
  for (const row of records(tables, 'routes')) {
    routes.set(row.route_id, row.route_long_name || row.route_short_name || row.route_id);
  }
  for (const row of records(tables, 'trips')) {
    if (routes.has(row.route_id) && row.service_id) trips.set(row.trip_id, row);
  }
  const stopsByTrip = new Map();
  for (const row of records(tables, 'stop_times')) {
    if (!trips.has(row.trip_id) || !stops.has(row.stop_id)) continue;
    if (!stopsByTrip.has(row.trip_id)) stopsByTrip.set(row.trip_id, []);
    stopsByTrip.get(row.trip_id).push(row);
  }
  const events = [];
  for (const [tripId, rows] of stopsByTrip) {
    const trip = trips.get(tripId);
    if (rows.length > 256) throw Error('Too many stops in one tram trip');
    rows.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence));
    // The same line can run both ways or loop back through a stop.
    // Keep only alighting stops that this particular departure still serves.
    let onwardStopIds = [];
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i], offset = timeOffset(row.departure_time);
      if ((!row.pickup_type || row.pickup_type === '0') && Number.isFinite(offset)) {
        events.push({service:trip.service_id, offset, stopId:row.stop_id, routeId:trip.route_id,
          route:routes.get(trip.route_id), tripId, headsign:row.stop_headsign || trip.trip_headsign || '',
          onwardStopIds});
      }
      if (!row.drop_off_type || row.drop_off_type === '0') onwardStopIds = [row.stop_id, ...onwardStopIds];
    }
  }
  if (!events.length) throw Error('No rail departures in timetable');
  events.sort((a,b) => a.offset - b.offset);
  return {stops:[...stops.values()], events, calendars, exceptions, start, end};
}

function dateKey(day) {
  return new Date(day + JST).toISOString().slice(0, 10).replaceAll('-', '');
}

function activeServices(schedule, day, date) {
  const weekday = WEEK[new Date(day + JST).getUTCDay()];
  const active = new Set(schedule.calendars
    .filter(row => row.start_date <= date && date <= row.end_date && row[weekday] === '1')
    .map(row => row.service_id));
  for (const [service, type] of schedule.exceptions.get(date) || []) {
    if (type === '1') active.add(service);
    else if (type === '2') active.delete(service);
  }
  return active;
}

export function railWindow(schedule, now) {
  const midnight = Math.floor((now + JST) / DAY) * DAY - JST;
  const from = now - 6 * MINUTE, until = now + 65 * MINUTE;
  const departures = [];
  for (const day of [midnight - DAY, midnight, midnight + DAY]) {
    const date = dateKey(day);
    if (date < schedule.start || date > schedule.end) continue;
    const active = activeServices(schedule, day, date);
    if (!active.size) continue;
    for (const event of schedule.events) {
      const departureAt = day + event.offset;
      if (departureAt > until) break;
      if (departureAt < from || !active.has(event.service)) continue;
      const {service, offset, ...departure} = event;
      departures.push({...departure, departureAt});
    }
  }
  const today = dateKey(midnight);
  if (!departures.length && (today < schedule.start || today > schedule.end)) {
    throw Error('鉄道事業者の公開時刻表の有効期間外です。');
  }
  departures.sort((a,b) => a.departureAt - b.departureAt);
  return {stops:schedule.stops, departures, generatedAt:now, timeZone:'Asia/Tokyo'};
}
