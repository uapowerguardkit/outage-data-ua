import assert from 'node:assert/strict';
import { test } from 'node:test';
import region from '../plugins/regions/lviv/index.js';
import * as schedule from '../scripts/lib/schedule.js';

const now = Date.parse('2026-03-29T15:00:00Z');
const today = String(Date.parse('2026-03-28T22:00:00Z') / 1000);
const tomorrow = String(Date.parse('2026-03-29T21:00:00Z') / 1000);
const on = 'Електроенергія є.';
const off = 'Електроенергії немає з 00:00 до 00:30, з 09:00 до 12:00, з 23:30 до 24:00.';
function edition(status, stamp, date = '29.03.2026') {
  const rows = Array.from({ length: 12 }, (_, i) =>
    `<p>Група ${Math.floor(i / 2) + 1}.${i % 2 + 1}. ${i ? on : status}</p>`);
  return `<p><b>Розклад погодинних відключень на ${date}</b></p>
    <p>Інформація станом на ${stamp}</p>${rows.join('')}`;
}

const first = edition(off, '20:10 28.03.2026');
const later = edition(on, '09:19 29.03.2026');
const next = edition(off, '16:00 29.03.2026', '30.03.2026');
const previous = edition(off, '10:00 28.03.2026', '28.03.2026');
function parse(current, pending = '', history = []) {
  const menuItems = [
    { name: 'Tomorrow', rawHtml: pending },
    { name: 'History', children: history.map(rawHtml => ({ rawHtml })) },
    { name: 'Today', rawHtml: current },
  ];
  return region.parse(JSON.stringify({ 'hydra:member': [{ menuItems }] }), schedule, now);
}

test('region lviv uses the actual Kyiv calendar date across DST and independent day slots', () => {
  const { fact, failedDays } = parse(first, next);
  assert.equal(fact.update, '29.03.2026 16:00');
  assert.deepEqual(failedDays, []);
  assert.deepEqual(Object.keys(fact.data), [today, tomorrow]);
  for (const day of Object.values(fact.data)) {
    assert.equal(Object.keys(day).length, 12);
    assert.equal(day['GPV1.1'][1], 'first');
    assert.equal(day['GPV1.1'][10], 'no');
    assert.equal(day['GPV1.1'][24], 'second');
    assert.deepEqual(Object.values(day['GPV6.2']), Array(24).fill('yes'));
  }
});

test('region lviv keeps elapsed half hours when an update removes remaining outages', () => {
  const { fact } = parse(later, '', [later, first.replace(' 29.03.2026', '&nbsp;<b>29.03.2026</b>'), next]);
  assert.equal(fact.update, '29.03.2026 09:19');
  const hours = fact.data[today]['GPV1.1'];
  assert.equal(hours[1], 'first');
  assert.equal(hours[10], 'first');
  assert.equal(hours[11], 'yes');
  assert.equal(hours[24], 'yes');
  const atBoundary = parse(edition(on, '09:00 29.03.2026'), '', [first]);
  assert.equal(atBoundary.fact.data[today]['GPV1.1'][10], 'yes');
});

test('region lviv matches the visible effective date even when HTML splits its digits', () => {
  const archived = first.replace('29.03.2026', '29.<b>03</b>.2026');
  assert.deepEqual(parse(later, '', [archived]), parse(later, '', [first]));
});

test('region lviv distinguishes an explicit all-day on state, missing data and a broken tomorrow', () => {
  const day = parse(later);
  assert.deepEqual(Object.keys(day.fact.data), [today]);
  assert.deepEqual(day.failedDays, []);
  assert.deepEqual(Object.values(day.fact.data[today]['GPV1.1']), Array(24).fill('yes'));
  const broken = parse(later, next.replace(off, ''));
  assert.deepEqual(broken.failedDays, [tomorrow]);
  assert.deepEqual(Object.keys(broken.fact.data), [today]);
  assert.throws(() => parse('', next, [first]));
});

test('region lviv keeps today pending only with a recognized past archive', () => {
  const pending = parse('', '', ['', previous.replace('Розклад', 'Графік')]);
  assert.deepEqual(pending.fact, { today: Number(today), data: {}, update: null });
  assert.deepEqual(pending.failedDays, []);
  assert.deepEqual(pending.preset.data, parse(first).preset.data);
  const withTomorrow = parse('', next, [previous]);
  assert.deepEqual(Object.keys(withTomorrow.fact.data), [tomorrow]);
  assert.equal(withTomorrow.fact.update, '29.03.2026 16:00');
});

test('region lviv rejects ambiguous empty tabs and unverified or conflicting archives', () => {
  for (const current of [null, undefined, ' ', '<p></p>']) assert.throws(() => parse(current, '', [previous]));
  for (const history of [[], [''], ['unrecognized'], [previous.replace(off, '')], [previous, next],
    [previous, first.replace('29.03.2026', '29.<b>03</b>.2026')], [previous, previous.replace(off, on)]]) {
    assert.throws(() => parse('', '', history));
  }
  assert.throws(() => parse('', first, [previous]));
  const tab = { name: 'Today', rawHtml: '' };
  for (const tabs of [[], [tab, tab]]) {
    const menuItems = [...tabs, { name: 'History', children: [{ rawHtml: previous }] }];
    assert.throws(() => region.parse(JSON.stringify({ 'hydra:member': [{ menuItems }] }), schedule, now));
  }
});

test('region lviv rejects expired, conflicting, malformed or incomplete schedules', () => {
  for (const value of [next, first.replace('28.03.', '25.03.'), first.replace('20:10', '24:10'),
    first.replace('Група 1.1', 'Група 2.2'), first.replace('Група 1.1', 'Група 1.3'),
    first.replace(off, 'Уточнюється.'), first.replace('09:00', '09:15'),
    first.replace('12:00', '08:00'), first.replace(/<p>Група 6\.2\.[^<]+<\/p>/, '')]) {
    assert.throws(() => parse(value));
  }
  assert.throws(() => parse(first, '', [later]));
  assert.throws(() => parse(later, '', [edition(off, '09:19 29.03.2026')]));
  assert.throws(() => region.parse('{}', schedule, now));
});

test('region lviv accepts original and updated headings across archived and current editions', () => {
  const original = html => html.replace('Розклад', 'Графік');
  assert.deepEqual(parse(original(first), original(next)), parse(first, next));
  assert.deepEqual(parse(later, '', [original(first)]), parse(later, '', [first]));
  assert.throws(() => parse(first.replace('Розклад', 'Прогноз')));
});
