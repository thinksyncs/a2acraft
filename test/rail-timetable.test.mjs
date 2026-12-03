import assert from 'node:assert/strict';
import test from 'node:test';
import {compileRailSchedule, railWindow} from '../rail-schedule.mjs';
import {createRailTimetable, downloadRailFeed} from '../rail-timetable.mjs';

const timetable = new Map(Object.entries({
  'stops.txt':'stop_id,stop_name\na,富山駅\nb,終点',
  'routes.txt':'route_id,route_long_name\nr,環状線',
  'trips.txt':'trip_id,route_id,service_id,trip_headsign\nnight,r,weekday,終点\nspecial,r,holiday,臨時便',
  'stop_times.txt':'trip_id,stop_id,departure_time,pickup_type\nnight,a,24:05:00,0\nnight,b,24:07:00,1\nspecial,a,00:10:00,0',
  'calendar.txt':'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nweekday,1,1,1,1,1,0,0,20261101,20261231',
  'calendar_dates.txt':'service_id,date,exception_type\nweekday,20261201,2\nholiday,20261201,1',
}));
const schedule = compileRailSchedule(timetable);
const at = time => Date.parse(time + '+09:00');

test('service days combine previous-day 24-hour trips and date exceptions across midnight JST', () => {
  for (const now of ['2026-11-30T23:58', '2026-12-01T00:05']) {
    const {departures} = railWindow(schedule, at(now));
    assert.deepEqual(departures.map(trip => [trip.tripId, trip.departureAt]), [
      ['night', at('2026-12-01T00:05')], ['special', at('2026-12-01T00:10')]
    ]);
    assert(departures.every(row => row.stopId === 'a'));
  }
  assert.deepEqual(railWindow(schedule, at('2026-12-02T00:00')).departures, []);
});


test('onward destinations follow each trip sequence and exclude stops without alighting', () => {
  const fixture = new Map(timetable);
  fixture.set('stops.txt', 'stop_id,stop_name\na,富山駅\nb,途中の電停\nc,通過地点\nd,終点');
  fixture.set('stop_times.txt', [
    'trip_id,stop_id,stop_sequence,departure_time,pickup_type,drop_off_type',
    'night,d,4,24:09:00,1,0', 'night,b,2,24:06:00,0,0',
    'night,a,1,24:05:00,0,1', 'night,c,3,24:08:00,1,1',
  ].join('\n'));
  const {departures} = railWindow(compileRailSchedule(fixture), at('2026-12-01T00:05'));
  assert.deepEqual(departures.map(row => [row.stopId, row.onwardStopIds]), [
    ['a', ['b', 'd']], ['b', ['d']]
  ]);
});

test('valid idle periods are empty and an expired feed is identified', () => {
  assert.equal(railWindow(schedule, at('2026-12-01T12:00')).departures.length, 0);
  assert.throws(() => railWindow(schedule, at('2027-01-03T12:00')), /有効期間外/);
});

test('network requests are fixed, bounded, and reject unknown redirects', async () => {
  const sent = [];
  const bytes = await downloadRailFeed(async (url, options) => {
    sent.push([url.toString(), options]);
    return new Response(Buffer.from('sample'));
  });
  assert.equal(bytes.toString(), 'sample');
  assert.equal(sent.length, 1);
  assert.match(sent[0][0], /^https:\/\/api\.gtfs-data\.jp\//);
  assert.equal(sent[0][1].redirect, 'manual');
  assert.equal(sent[0][1].body, undefined);
  let count = 0;
  await assert.rejects(downloadRailFeed(async () => {
    count++;
    return new Response(null, {status:302,headers:{location:'https://invalid.example/file'}});
  }), /Unexpected/);
  assert.equal(count, 1);
  await assert.rejects(downloadRailFeed(async () => new Response('x',
    {headers:{'content-length':'999999999'}})), /Cannot read/);
});

test('failed concurrent refreshes share one download and a later request can retry', async () => {
  let calls = 0;
  const lookup = createRailTimetable({loadBytes:async () => {
    calls++;
    throw Error('upstream credential in URL');
  }});
  const failed = await Promise.allSettled([lookup(), lookup()]);
  assert.equal(calls, 1);
  for (const result of failed) {
    assert.equal(result.status, 'rejected');
    assert.doesNotMatch(result.reason.message, /credential/);
  }
  await assert.rejects(lookup(), /時刻表/);
  assert.equal(calls, 2);
});
