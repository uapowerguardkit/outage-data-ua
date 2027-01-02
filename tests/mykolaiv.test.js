import assert from 'node:assert/strict';
import { test } from 'node:test';
import region from '../plugins/regions/mykolaiv/index.js';
import * as schedule from '../scripts/lib/schedule.js';

const now = Date.parse('2026-03-29T12:00:00Z');
const today = Date.parse('2026-03-28T22:00:00Z') / 1000;
const tomorrow = Date.parse('2026-03-29T21:00:00Z') / 1000;

function example() {
  const queues = Array.from({ length: 12 }, (_, i) => ({
    id: 3 * i + 1, name: `${Math.floor(i / 2) + 1}.${i % 2 + 1}`, type_id: 3, deleted: 0,
  }));
  const time = i => new Date((i % 48) * 1_800_000).toISOString().slice(11, 19);
  const slots = Array.from({ length: 48 }, (_, i) => ({ id: i + 70, start: time(i), end: time(i + 1) }));
  function day(id, start, end) {
    const series = slots.map((slot, i) => ({
      outage_schedule_id: id, outage_queue_id: queues[Math.floor(i / 4)].id,
      time_series_id: slot.id, type: 'POSSIBLE_OUTAGE',
    }));
    return { id, from: new Date(start * 1000).toISOString(), to: new Date(end * 1000 - 60_000).toISOString(), series };
  }
  return { days: [day(7, today, tomorrow), day(8, tomorrow, tomorrow + 86400)], queues, slots };
}

const parse = feed => region.parse(JSON.stringify(feed), schedule, now);

test('region mykolaiv fetches only the schedule and two same-origin directories', async () => {
  const url = 'https://example.invalid/current';
  const { queues, slots, days } = example();
  const requests = new Map([[url, days], ['/api/outage-queue/by-type/3', queues], ['/api/schedule/time-series', slots]]);
  const request = async path => {
    assert.ok(requests.has(path));
    const body = JSON.stringify(requests.get(path));
    requests.delete(path);
    return { status: 200, body };
  };
  const { ok, html } = await region.fetch({ url, request });
  assert.equal(requests.size, 0);
  assert.equal(ok, true);
  assert.deepEqual(JSON.parse(html), { days, queues, slots });
  for (const response of [{ status: 503, body: '[]' }, { status: 200, body: '<html>' }]) {
    await assert.rejects(region.fetch({ url, request: async () => response }));
  }
});

test('region mykolaiv orders dates and slots by Kyiv wall time and distinguishes switching from possible outages', () => {
  const feed = example();
  const { series } = feed.days[0];
  ['PROBABLY_OFF', 'OFF', 'SURE_OFF', 'PROBABLY_OFF'].forEach((type, i) => { series[i].type = type; });
  series.push({ ...series[1], type: 'POSSIBLE_OUTAGE' }, { ...series[2], type: 'ENABLE' });
  series[4].type = 'ENABLE';
  series.push({ ...series[4], type: 'POSSIBLE_OUTAGE' });
  feed.days.reverse();
  feed.queues.reverse();
  feed.slots.reverse();
  const { fact, failedDays } = parse(feed);
  assert.deepEqual(failedDays, []);
  assert.deepEqual(Object.keys(fact.data), [String(today), String(tomorrow)]);
  assert.equal(Object.keys(fact.data[today]).length, 12);
  assert.equal(fact.data[today]['GPV1.1'][1], 'second');
  assert.equal(fact.data[today]['GPV1.1'][2], 'first');
  assert.equal(fact.data[today]['GPV1.1'][3], 'yes');
  assert.equal(fact.data[today]['GPV1.2'][3], 'msecond');
  assert.equal(fact.data[tomorrow]['GPV1.1'][1], 'maybe');
  assert.equal(fact.data[tomorrow]['GPV6.2'][24], 'maybe');
});

test('region mykolaiv rejects stale or partial schedules, unknown states and invalid directories', () => {
  for (const breakFeed of [
    ({ days }) => days.shift(),
    ({ days }) => days[0].from = '2026-03-28T22:00:00',
    ({ days }) => days[0].to = days[1].to,
    ({ days }) => days.push(days[0]),
    ({ queues }) => queues.pop(),
    ({ queues }) => queues[0].name = queues[1].name,
    ({ queues }) => queues[0].id = queues[1].id,
    ({ slots }) => slots[0].end = slots[1].end,
    ({ slots }) => slots[0] = { ...slots[1], id: slots[0].id },
    ({ days }) => days[0].series = [],
    ({ days }) => days[0].series.pop(),
    ({ days }) => days[0].series.forEach(x => { x.outage_queue_id = 1; }),
    ({ days }) => days[0].series[0].outage_schedule_id = 8,
    ({ days }) => days[0].series[0].time_series_id = 55,
    ({ days }) => days[0].series[0].outage_queue_id = 68,
    ({ days }) => days[0].series[0].type = 'UNKNOWN',
    ({ days }) => days[0].series[0].type = 'OFF',
    ({ days }) => days[0].series[1].type = 'SURE_OFF',
  ]) {
    const feed = example();
    breakFeed(feed);
    assert.throws(() => parse(feed), String(breakFeed));
  }
});

test('region mykolaiv skips absent tomorrow and flags a malformed next-day series', () => {
  const feed = example();
  feed.days[1].series.length = 0;
  const partial = parse(feed);
  assert.deepEqual(partial.failedDays, [String(tomorrow)]);
  assert.deepEqual(Object.keys(partial.fact.data), [String(today)]);
  feed.days.pop();
  assert.deepEqual(parse(feed).failedDays, []);
});
