import assert from 'node:assert/strict';
import { test } from 'node:test';
import region from '../plugins/regions/ternopil/index.js';
import * as schedule from '../scripts/lib/schedule.js';

const now = Date.parse('2026-03-29T18:30:00Z');
const today = String(Date.parse('2026-03-28T22:00:00Z') / 1000);
const tomorrow = String(Date.parse('2026-03-29T21:00:00Z') / 1000);
const groups = '1.1 1.2 2.1 2.2 3.1 3.2 4.1 4.2 5.1 5.2 6.1 6.2'.split(' ');
const parse = rows => region.parse(JSON.stringify(rows), schedule, now);

function record(names = groups, next = false) {
  const cells = Array.from({ length: 48 }, (_, i) =>
    [new Date(i * 1_800_000).toISOString().slice(11, 16), '0']);
  return {
    id: next ? 9 : 8,
    dateGraph: next ? '2026-03-30T00:00:00Z' : '2026-03-29T00:00:00Z',
    dateCreate: next ? '2026-03-29T21:29:00Z' : '2026-03-28T23:05:48Z',
    dataJson: Object.fromEntries(names.map(name => [name, { times: Object.fromEntries(cells) }])),
  };
}

test('region ternopil uses Kyiv calendar days, reads switching intervals and orders overlapping groups', () => {
  const first = record(groups.slice(0, 6));
  const second = record(groups.slice(5));
  Object.assign(first.dataJson['1.1'].times, {
    '00:00': '10', '00:30': '1', '01:00': '1', '01:30': '10',
    '02:00': '10', '03:30': '10', '04:00': '1', '04:30': '1', '23:30': '1',
  });
  const { fact, failedDays } = parse([record(groups, true), second, first]);
  assert.deepEqual(failedDays, []);
  assert.equal(fact.update, '29.03.2026 21:29');
  assert.deepEqual(Object.keys(fact.data), [today, tomorrow]);
  assert.deepEqual(Object.keys(fact.data[today]), groups.map(group => 'GPV' + group));
  const row = fact.data[today]['GPV1.1'];
  assert.deepEqual(Object.values(row).slice(0, 6), ['second', 'first', 'mfirst', 'msecond', 'no', 'yes']);
  assert.equal(row[24], 'second');
});

test('region ternopil rejects stale, incomplete, conflicting or variant rows for today', () => {
  for (const damage of [
    row => { row.id = 9; },
    row => { row.dateCreate = '2026-03-29T20:00:00Z'; },
    row => { row.dateCreate = '2026-03-29T21:31:00Z'; },
    row => { row.dateCreate = '2026-03-27T12:00:00Z'; },
    row => { row.dateGraph = '2026-03-28T00:00:00Z'; },
    row => { delete row.dataJson['6.2']; },
    row => { row.dataJson['4.2#A'] = row.dataJson['4.2']; },
    row => { row.dataJson['3.2'].times['00:00'] = '1'; },
    row => { row.dataJson['6.2'].times['23:30'] = '2'; },
    row => { delete row.dataJson['6.2'].times['23:30']; },
    row => { row.dataJson['6.2'].times['24:00'] = '1'; },
  ]) {
    const second = record(groups.slice(5));
    damage(second);
    assert.throws(() => parse([record(groups.slice(0, 6)), second]));
  }
  assert.throws(() => parse([]));
  assert.throws(() => parse([record(groups, true)]));
});

test('region ternopil distinguishes an unpublished tomorrow from a partial or corrupt one', () => {
  const current = record();
  assert.deepEqual(parse([current]).failedDays, []);
  const damaged = record(groups, true);
  damaged.dataJson['2.1'].times['12:00'] = 'unknown';
  for (const next of [record(groups.slice(1), true), damaged, { ...damaged, dataJson: null }]) {
    const { fact, failedDays } = parse([current, next]);
    assert.deepEqual(failedDays, [tomorrow]);
    assert.deepEqual(Object.keys(fact.data), [today]);
    assert.equal(fact.update, '28.03.2026 23:05');
  }
});

const address = 'https://example.invalid/form';
const selections = [groups.slice(0, 4), groups.slice(4, 9), groups.slice(8)];
const url = address + '#' + new URLSearchParams(selections.map((names, i) =>
  [names.join(','), ['A', 'B|X', 'B|Y'][i]]));

function browser() {
  const calls = [];
  const responses = [];
  function directory(names, street = false) {
    responses.push(['/building-groups' + (street ? '?streetId=2' : '?cityId=1'),
      { buildingGroups: names.map(chergGpv => ({ chergGpv })) }]);
  }
  for (const [i, names] of selections.entries()) {
    if (i === 1) directory(groups);
    directory(names, i !== 0);
    const row = { ...record(names), metadata: 'omit' };
    responses.push(['/calendar?group[]=1', { 'hydra:member': [row], 'hydra:totalItems': 1 }]);
  }
  const page = {
    setDefaultTimeout() {}, route() {},
    goto(path) { calls.push(path); },
    close() { calls.push('closed'); },
    getByRole(role, options) {
      if (role === 'combobox') return { nth: index => ({ click: () => calls.push(index) }) };
      return { click: () => calls.push(options.name) };
    },
    waitForResponse(predicate) {
      const [path, data] = responses.shift();
      const response = { url: () => new URL(path, address).href, ok: () => true, json: () => data };
      assert.ok(predicate(response));
      return response;
    },
  };
  return { context: { newPage: async () => page }, page, responses, calls };
}

test('region ternopil selects public labels only, drops metadata and closes the page', async () => {
  const { context, calls } = browser();
  const { html, ok } = await region.fetch({ context, url });
  assert.equal(ok, true);
  assert.deepEqual(calls, [address, 0, 'A', 'Знайти', 0, 'B', 1, 'X', 'Знайти', 1, 'Y', 'Знайти', 'closed']);
  assert.deepEqual(JSON.parse(html), selections.map(names => record(names)));
  assert.equal(Object.keys(parse(JSON.parse(html)).fact.data[today]).length, 12);
});

test('region ternopil requires zero results for every verified selection before reporting pending', async () => {
  const { context, responses } = browser();
  for (const [, feed] of responses) {
    if (!Object.hasOwn(feed, 'hydra:member')) continue;
    feed['hydra:member'] = null;
    feed['hydra:totalItems'] = 0;
  }
  const { html } = await region.fetch({ context, url });
  const { fact, preset } = parse(JSON.parse(html));
  assert.deepEqual(fact.data, {});
  assert.equal(Object.keys(preset.data).length, 12);
});

test('region ternopil validates selections before navigation and fails closed on empty or mismatched replies', async () => {
  for (const value of [address, url + '&1.1=A', url + '&x=A', url + '%7CZ']) {
    await assert.rejects(region.fetch({ url: value }), /selection/);
  }
  for (const [code, change] of [
    ['LOOKUP_EMPTY', replies => { replies[0][1].buildingGroups = []; }],
    ['LOOKUP_GROUP_MISMATCH', replies => { replies[0][1].buildingGroups[0].chergGpv = '1.1#A'; }],
    ['LOOKUP_EMPTY', replies => { replies[1][1] = { 'hydra:member': [], 'hydra:totalItems': 0 }; }],
    ['LOOKUP_FAILED', replies => { replies[1][1]['hydra:totalItems'] = 2; }],
  ]) {
    const { context, responses, calls } = browser();
    change(responses);
    await assert.rejects(region.fetch({ context, url }), { message: 'Public schedule unavailable', code });
    assert.equal(calls.at(-1), 'closed');
  }
});

test('region ternopil sanitizes browser failures without forwarding arbitrary codes', async () => {
  for (const [method, name, code] of [
    ['goto', 'TimeoutError', 'TIMEOUT'],
    ['goto', 'Error', 'LOOKUP_FAILED'],
    ['newPage', 'Error', 'LOOKUP_FAILED'],
    ['close', 'Error', 'LOOKUP_FAILED'],
  ]) {
    const { context, page, calls } = browser();
    const target = method === 'newPage' ? context : page;
    target[method] = () => { throw Object.assign(new Error(url), { name, code: 'LOOKUP_EMPTY' }); };
    await assert.rejects(region.fetch({ context, url }), error => {
      assert.equal(error.message, 'Public schedule unavailable');
      assert.equal(error.code, code);
      assert.equal(error.cause, undefined);
      assert.ok(!error.stack.includes(url));
      return true;
    });
    if (method === 'goto') assert.deepEqual(calls, ['closed']);
  }
});

test('region ternopil bounds the whole browser session and closes a stuck page', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { context, page, calls } = browser();
  page.goto = () => {
    t.mock.timers.tick(25_000);
    return new Promise(() => {});
  };
  await assert.rejects(region.fetch({ context, url }), { message: 'Public schedule unavailable', code: 'TIMEOUT' });
  assert.deepEqual(calls, ['closed']);
});
