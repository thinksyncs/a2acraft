import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRailActivities} from '../public/rail-activities.js';

const at = Date.parse('2026-12-01T09:00:00+09:00');
const minute = 60_000;
const stops = [
  {id:'toyama', name:'富山駅', aliases:['Toyama Station']},
  {id:'south', name:'南富山駅前'},
  {id:'beach', name:'岩瀬浜', aliases:['いわせはま']},
  {id:'centre', name:'丸の内'},
];
const train = (stopId, route, departureAt = at, tripId = 'a') => ({
  stopId, route, routeId:'r-' + route, tripId, headsign:'富山駅', departureAt,
});
const city = train('toyama', '市内軌道線');
const loop = train('centre', '環状線');
const port = train('beach', '富山港線（南富山）');
const chat = (id, text, other = {}) => ({id, title:'', messages:[{role:'user', text}], ...other});
const project = (chats, departures = [city, loop, port], nowMs = at) =>
  buildRailActivities(chats, {stops, departures, timeZone:'Asia/Tokyo'}, nowMs);

test('every phase starts on the exact clock boundary and an old timetable yields no activity', () => {
  const resident = chat('resident', '富山駅で待ち合わせしよう');
  for (const [nowMs, phase] of [
    [at - 15 * minute - 1, undefined], [at - 15 * minute, 'approaching'],
    [at - 3 * minute - 1, 'approaching'], [at - 3 * minute, 'waiting'],
    [at - 1, 'waiting'], [at, 'riding'], [at + 2 * minute - 1, 'riding'],
    [at + 2 * minute, undefined], [at + 24 * 60 * minute, undefined],
  ]) {
    assert.equal(project([resident], [city], nowMs)[0]?.phase, phase);
  }
});

test('only the resident linked to an explicit local station gets a timetable activity', () => {
  const result = project([
    chat('train', '岩瀬浜電停から市電で移動しよう'),
    chat('other', '夕飯のレシピを考えて'), chat('coast', '岩瀬浜の海で泳ぎたい'),
    chat('system', '', {messages:[{role:'tool', text:'富山駅で待つ'}]}),
    chat('attachments', '# Files mentioned by the user:\n## 富山駅.png\n\n## My request:\n花を描いて'),
    chat('working', '富山駅の時刻表', {status:'running'}),
  ]);
  assert.deepEqual(result, [{
    conversationId:'train', stopId:'beach', station:'岩瀬浜', route:port.route, routeId:port.routeId,
    tripId:'a', headsign:'富山駅', departureAt:at, phase:'riding',
  }]);
});

test('uses the full station name; an unrelated suffix, similarly-named station or different line is ignored', () => {
  const departures = [city, loop, train('south', '市内軌道線')];
  assert.deepEqual(project([chat('longer', '南富山駅前で降りよう')], departures).map(a => a.stopId), ['south']);
  assert.deepEqual(project([
    chat('other-station', '西富山駅の時刻表'), chat('underground', '名古屋市の丸の内駅へ行きたい'),
    chat('other-line', '富山のあと、大阪環状線のダイヤを調べたい'), chat('shinkansen', '富山駅で北陸新幹線に乗る'),
    chat('latin', 'eastoyama stationmaster'),
  ], departures), []);
  assert.equal(project([chat('central', '富山市の丸の内電停の時刻表')])[0].stopId, 'centre');
  assert.equal(project([chat('latin', 'TOYAMA STATION')])[0].stopId, 'toyama');
});

test('an explicit line restricts which train at a station drives the resident', () => {
  const departures = [train('toyama', '環状線', at + minute), train('toyama', '市内軌道線', at + 2 * minute)];
  assert.equal(project([chat('both', '富山駅の市内軌道線')], departures)[0].route, '市内軌道線');
  assert.deepEqual(project([chat('unserved', '富山市の丸の内電停の市内軌道線')], [city,loop]), []);
});

test('line-only mentions follow a shared stop across departures, including parenthesized route variants', () => {
  const stopsOnLine = [train('beach', port.route, at - minute), train('toyama', port.route, at + 4 * minute)];
  const [a] = project([chat('line', '富山港線の時刻表を見たい')], stopsOnLine);
  assert.equal(a.station, '富山駅');
  assert.equal(a.phase, 'approaching');
  assert.deepEqual(project([chat('unrelated', '数字の１と２を比較したい')], [train('toyama','1')]), []);
  assert.equal(project([chat('number', '富山の１系統を調べる')], [train('toyama','1')])[0].station, '富山駅');
});

test('ignores invalid inputs, respects boarding time and returns fresh results without changing inputs', () => {
  const chats = [chat('a', 'いわせはま電停'), chat('a', '岩瀬浜駅')];
  const departures = [train('beach', port.route, at + minute, 'next'), train('beach', port.route, at - minute, 'current')];
  const original = structuredClone({chats,departures});
  assert.deepEqual(project(chats, departures).map(a => a.tripId), ['current']);
  assert.deepEqual(project(chats, departures, at + minute).map(a => a.tripId), ['next']);
  assert.deepEqual({chats,departures}, original);
  assert.deepEqual(buildRailActivities(chats, {stops, departures:[null, {...city, departureAt:'9:00'}]}, at), []);
  assert.deepEqual(buildRailActivities(chats, null, at), []);
});

test('a branch label is not a station choice and all platforms of the line anchor are eligible', () => {
  const branch = '富山港線（富山大学前）';
  const schedule = {
    stops:[...stops, {id:'university',name:'富山大学前'}, {id:'platform2',name:'富山駅'}],
    departures:[train('university',branch,at - minute),train('toyama',branch,at + 8 * minute),train('platform2',branch,at + minute)],
  };
  const [activity] = buildRailActivities([chat('line', branch + 'の時刻表')], schedule, at);
  assert.equal(activity.stopId, 'platform2');
  assert.equal(activity.phase, 'waiting');
});

test('keeps the original request in a long conversation whose recent messages have moved on', () => {
  const messages = [{role:'user',text:'岩瀬浜電停の時刻表を調べて'}];
  for (let i=0; i<50; i++) messages.push({role:'assistant',text:'作業を続けています'});
  assert.equal(project([chat('long','',{messages})])[0].station, '岩瀬浜');
});

test('an explicit departure and destination require alighting downstream on the same trip', () => {
  const dep = (from, onward, id, offset) => ({...train(from, port.route, at + offset * minute, id), onwardStopIds:onward});
  const options = [
    dep('beach', ['centre','toyama'], 'reverse', 0),
    dep('toyama', ['south'], 'wrong-way', 1),
    dep('toyama', ['centre','beach','south'], 'correct', 4),
  ];
  for (const text of ['富山駅から岩瀬浜へ市電で行く','富山駅から岩瀬浜電停まで','富山駅から岩瀬浜に行く']) {
    assert.deepEqual(project([chat('a',text)], options).map(a => [a.stopId,a.tripId]), [['toyama','correct']]);
  }
  assert.equal(project([chat('b','岩瀬浜電停から富山駅へ市電で戻る')], options)[0].tripId, 'reverse');
  assert.equal(project([chat('c','富山駅から丸の内電停まで')], options)[0].tripId, 'correct');
  assert.deepEqual(project([chat('d','富山駅から岩瀬浜へ市電で行く')], [city,port]), []);
  assert.deepEqual(project([chat('e','富山駅から西富山駅まで市電で行く')], options), []);
  assert.deepEqual(project([chat('f','西富山駅から富山駅へ市電で行く')], options), []);
});

test('matches the stated via stops in order before the alighting stop', () => {
  const route = [ ['beach','centre','south'], ['centre','south'], ['centre','beach','south'] ];
  const options = route.map((onwardStopIds,i) => ({
    ...train('toyama', port.route, at + i * minute, String(i)), onwardStopIds,
  }));
  for (const text of ['富山駅から丸の内電停を経由して岩瀬浜へ', '丸の内経由で富山駅から岩瀬浜まで', '富山駅から岩瀬浜へ、丸の内経由で']) {
    assert.equal(project([chat('x',text)], options)[0]?.tripId, '2');
  }
  assert.deepEqual(project([chat('y','富山駅から未知駅を経由して岩瀬浜へ')], options), []);
});

test('recognizes a stop by its everyday name when the feed includes a parenthetic landmark', () => {
  const schedule = {
    stops:[...stops,{id:'hasu',name:'蓮町（馬場記念公園前）'}],
    departures:[{...city,onwardStopIds:['hasu','beach']}],
  };
  assert.equal(buildRailActivities([chat('a','富山駅から蓮町を経由して岩瀬浜まで市電で行きたい')],schedule,at)[0]?.stopId,'toyama');
});

test('a list sharing one via marker must be served in the stated order', () => {
  const options = [
    {...city,tripId:'skips-first',onwardStopIds:['hasu','beach']},
    {...city,tripId:'opposite-order',onwardStopIds:['hasu','centre','beach']},
    {...city,tripId:'same-order',onwardStopIds:['centre','hasu','beach']},
  ];
  const schedule = {stops:[...stops,{id:'hasu',name:'蓮町'}],departures:options};
  assert.equal(buildRailActivities([chat('x','富山駅から丸の内・蓮町を経由して岩瀬浜まで')],schedule,at)[0]?.tripId,'same-order');
});
