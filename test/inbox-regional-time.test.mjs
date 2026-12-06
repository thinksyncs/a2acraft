import assert from 'node:assert/strict';
import test from 'node:test';
import {inboxDateFormatter} from '../public/activity.js';

const birth = Date.UTC(2026, 11, 6);
const parts = (formatter, instant = birth) =>
  Object.fromEntries(formatter.formatToParts(instant).map(({type, value}) => [type, value]));

test('the same birth has an unambiguous local date and offset in British and US English', () => {
  const gb = inboxDateFormatter('en', ['en-GB'], 'Europe/London');
  const us = inboxDateFormatter('en', ['en-US'], 'America/Los_Angeles');
  assert.match(gb.format(birth), /6 December 2026/);
  assert.match(us.format(birth), /December 5, 2026/);
  assert.equal(parts(gb).hour, '00');
  assert.equal(parts(us).hour, '4');
  assert.equal(parts(us).dayPeriod, 'PM');
  assert.match(parts(gb).timeZoneName, /^GMT(\+0)?$/);
  assert.equal(parts(us).timeZoneName, 'GMT-8');
});

test('a Japanese interface can show London time and an English interface can show Tokyo time', () => {
  const jaLondon = inboxDateFormatter('ja', ['en-GB'], 'Europe/London');
  assert.match(jaLondon.format(birth), /2026年12月6日/);
  assert.equal(parts(jaLondon).hour, '0');
  const enTokyo = inboxDateFormatter('en', ['ja-JP','en-GB'], 'Asia/Tokyo');
  assert.equal(enTokyo.resolvedOptions().locale, 'en-GB');
  assert.equal(parts(enTokyo).hour, '09');
  assert.equal(parts(enTokyo).timeZoneName, 'GMT+9');
});

test('inbox reports display the offset of the event, including DST and fractional time zones', () => {
  const london = inboxDateFormatter('en', ['en-GB'], 'Europe/London');
  assert.equal(parts(london, Date.UTC(2026, 5, 6)).timeZoneName, 'GMT+1');
  const kolkata = parts(inboxDateFormatter('en', ['en-IN'], 'Asia/Kolkata'));
  assert.equal(kolkata.minute, '30');
  assert.equal(kolkata.timeZoneName, 'GMT+5:30');
});
