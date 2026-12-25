import assert from 'node:assert/strict';
import { test } from 'node:test';
import region from '../plugins/regions/ivano-frankivsk/index.js';
import * as schedule from '../scripts/lib/schedule.js';

const now = Date.parse('2026-12-31T18:00:00Z');
const today = String(Date.parse('2026-12-30T22:00:00Z') / 1000);
const tomorrow = String(Date.parse('2026-12-31T22:00:00Z') / 1000);
const url = 'https://example.invalid/calendar?lang=uk&queue=1.1';
const groups = ['1.1', '1.2', '2.1', '2.2', '3.1', '3.2', '4.1', '4.2', '5.1', '5.2', '6.1', '6.2'];
const parse = rows => region.parse(JSON.stringify(rows), schedule, now);
const interval = (from, to) => ({ from, to, status: 1, shutdownHours: from + '-' + to });
function snapshot(next = false) {
  return Object.fromEntries(groups.map(group => {
    const outages = group === '1.1' ? [interval('00:00', '00:30'), interval('22:30', '00:00')] : [];
    const days = [{
      eventDate: '31.12.2026', createdAt: '30.12.2026 19:30', scheduleApprovedSince: '31.12.2026 09:45',
      queues: { [group]: outages },
    }];
    if (next) days.push({
      eventDate: '01.01.2027', createdAt: '31.12.2026 19:30', scheduleApprovedSince: '31.12.2026 19:30',
      queues: { [group]: [interval('09:30', '10:00')] },
    });
    return [group, days];
  }));
}

test('region ivano-frankivsk makes 12 same-origin requests, at most three at a time, preserving query options', async () => {
  const source = snapshot(true);
  const requested = [];
  let active = 0;
  let peak = 0;
  const response = await region.fetch({
    url, request: async target => {
      const endpoint = new URL(target);
      assert.equal(endpoint.origin + endpoint.pathname, 'https://example.invalid/calendar');
      assert.equal(endpoint.searchParams.get('lang'), 'uk');
      assert.equal(endpoint.searchParams.getAll('queue').length, 1);
      const group = endpoint.searchParams.get('queue');
      requested.push(group);
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      return { status: 200, body: JSON.stringify(source[group]) };
    },
  });
  assert.equal(region.maxFetchAttempts, 1);
  assert.equal(peak, 3);
  assert.deepEqual(requested.sort(), groups);
  assert.equal(response.ok, true);
  assert.deepEqual(JSON.parse(response.html), source);
  const { fact, failedDays } = region.parse(response.html, schedule, now);
  assert.deepEqual(failedDays, []);
  assert.deepEqual(Object.keys(fact.data), [today, tomorrow]);
  assert.equal(fact.update, '31.12.2026 19:30');
  assert.equal(Object.keys(fact.data[today]).length, 12);
  assert.equal(fact.data[today]['GPV1.1'][1], 'first');
  assert.equal(fact.data[today]['GPV1.1'][23], 'second');
  assert.equal(fact.data[today]['GPV1.1'][24], 'no');
  assert.deepEqual(Object.values(fact.data[today]['GPV1.2']), Array(24).fill('yes'));
  assert.equal(fact.data[tomorrow]['GPV6.2'][10], 'second');
});

test('region ivano-frankivsk requires all twelve empty lists before reporting no publication', async () => {
  const { html } = await region.fetch({ url, request: async () => ({ status: 200, body: '[]' }) });
  const { fact, preset } = region.parse(html, schedule, now);
  assert.deepEqual(fact.data, {});
  assert.equal(Object.keys(preset.data).length, 12);
  await assert.rejects(region.fetch({ url, request: async target => ({
    status: 200, body: new URL(target).searchParams.get('queue') === '6.2' ? '[]' : '[{}]',
  }) }), /Missing queue/);
});

test('region ivano-frankivsk fails the batch on HTTP errors and invalid responses', async () => {
  for (const [status, body] of [[503, '[]'], [200, '{}'], [200, '<html>']]) {
    let calls = 0;
    await assert.rejects(region.fetch({ url, request: async () => {
      calls++;
      return { status, body };
    } }), /[Qq]ueue/);
    assert.equal(calls, 3);
  }
});

test('region ivano-frankivsk requires explicit arrays, consistent revisions and one record per queue and day', () => {
  const single = snapshot();
  single['1.1'][0].queues['1.1'] = [];
  const { fact, failedDays } = parse(single);
  assert.deepEqual(failedDays, []);
  assert.deepEqual(Object.keys(fact.data), [today]);
  assert.equal(fact.update, '31.12.2026 09:45');
  assert.deepEqual(Object.values(fact.data[today]['GPV1.1']), Array(24).fill('yes'));
  for (const patch of [{ queues: {} }, { queues: { '1.2': [] } }, { queues: { '1.1': null } },
    { eventDate: '30.12.2026' }, { eventDate: null }, { createdAt: '31.12.2026 10:00' },
    { scheduleApprovedSince: '31.12.2026 09:46' }, { scheduleApprovedSince: '31.12.2026 24:01' },
    { scheduleApprovedSince: '29.12.2026 07:00' }]) {
    const rows = snapshot();
    Object.assign(rows['1.1'][0], patch);
    assert.throws(() => parse(rows));
  }
  const rows = snapshot();
  rows['6.2'].push(rows['6.2'][0]);
  assert.throws(() => parse(rows));
  delete rows['6.2'];
  assert.throws(() => parse(rows));
});

test('region ivano-frankivsk rejects ambiguous status or range and keeps a broken tomorrow separate', () => {
  for (const invalid of [interval('10:15', '11:00'), interval('00:00', '00:00'), interval('0:00', '00:00'), interval('14:00', '12:00'),
    { ...interval('10:00', '11:00'), status: 2 }, { ...interval('10:00', '11:00'), to: '12:00' }]) {
    const rows = snapshot();
    rows['1.1'][0].queues['1.1'] = [invalid];
    assert.throws(() => parse(rows));
  }
  const rows = snapshot(true);
  rows['3.2'].pop();
  const partial = parse(rows);
  assert.deepEqual(partial.failedDays, [tomorrow]);
  assert.deepEqual(partial.fact, parse(snapshot()).fact);
});
