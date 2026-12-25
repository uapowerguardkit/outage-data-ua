import assert from 'node:assert/strict';
import { test } from 'node:test';
import rivne from '../plugins/regions/rivne/index.js';
import * as schedule from '../scripts/lib/schedule.js';

const now = Date.parse('2026-12-31T22:15:00Z'); // 1 January in Kyiv
const today = '01.01.2027';
const tomorrow = '02.01.2027';
const queues = ['6.2', '1.2', '2.1', '2.2', '3.1', '3.2', '4.1', '4.2', '5.1', '5.2', '6.1', '1.1'];
const values = ['00:30 – 01:30<br>23:00&nbsp;— 24:00', ...Array(11).fill('07:00 - 08:00')];

function row(date, cells) {
  return `<tr><td>${date}</td>${cells.map(cell => `<td>${cell}</td>`).join('')}</tr>`;
}

function page(rows, groups = queues) {
  const header = `<tr><th>Підчерга</th>${groups.map(group => `<th>${group}</th>`).join('')}</tr>`;
  return `<table><thead>${header}</thead><tbody>${rows}</tbody></table>`;
}

const parse = html => rivne.parse(html, schedule, now);

test('region rivne maps reordered columns, multiple intervals and both Kyiv dates', async () => {
  const body = page(row(today, values) + row(tomorrow, Array(12).fill('9:00-10:30'))) +
    '<p>Оновлено: 01.01.2027 00:10</p>';
  const response = await rivne.fetch({
    url: 'fixture',
    async request(url, options) {
      assert.equal(url, 'fixture');
      assert.deepEqual(options, { encoding: 'utf-8', fallback: 'proxy' });
      return { status: 200, body };
    },
  });
  assert.equal(response.ok, true);
  const { fact, preset } = parse(response.html);
  assert.equal(fact.today, Date.parse('2026-12-31T22:00:00Z') / 1000);
  assert.equal(fact.update, '01.01.2027 00:10');
  const groups = fact.data[fact.today];
  assert.equal(Object.keys(groups).length, 12);
  assert.equal(groups['GPV6.2'][1], 'second');
  assert.equal(groups['GPV6.2'][2], 'first');
  assert.equal(groups['GPV6.2'][24], 'no');
  assert.equal(groups['GPV1.1'][1], 'yes');
  assert.equal(groups['GPV1.1'][8], 'no');
  assert.equal(fact.data[fact.today + 86400]['GPV1.1'][11], 'first');
  assert.deepEqual(preset.data['GPV1.1'][1], {});
});

test('region rivne omits a wholly pending tomorrow and never fills it with power-on states', () => {
  const pending = Array(12).fill('Очікується');
  const { fact, failedDays } = parse(page(row(today, values) + row(tomorrow, pending)));
  assert.deepEqual(Object.keys(fact.data), [String(fact.today)]);
  assert.equal(fact.update, null);
  assert.deepEqual(failedDays, []);
  const result = parse(page(row(today, pending) + row(tomorrow, values)));
  assert.equal(result.fact.data[result.fact.today], undefined);
  assert.equal(Object.keys(result.preset.data).length, 12);
  assert.equal(result.fact.data[result.fact.today + 86400]['GPV6.2'][1], 'second');
  assert.throws(() => parse(page(row(today, ['05:00-06:00', ...pending.slice(1)]))));
  assert.throws(() => parse(page(row(today, values) + row(tomorrow, ['05:00-06:00', ...pending.slice(1)]))));
});

test('region rivne rejects missing, duplicate or invalid queue columns and incomplete rows', () => {
  const data = row(today, values);
  for (const groups of [queues.slice(1), ['1.1', ...queues.slice(1)], ['7.2', ...queues.slice(1)]]) {
    assert.throws(() => parse(page(data, groups)), /queue columns/);
  }
  const duplicate = page(data).replace(/<thead>.*?<\/thead>/, '$&$&');
  assert.throws(() => parse(duplicate), /Ambiguous/);
  assert.throws(() => parse(page(row(today, values.slice(1)))), /Incomplete/);
  assert.throws(() => parse(page(data.replace('<td>00:30', '<td colspan="2">00:30'))));
  assert.throws(() => parse(page(data).replace('<th>6.2', '<th colspan="2">6.2')));
  assert.throws(() => parse(page(data.replace('<td>00:30', '<td rowspan="2">00:30') + row(tomorrow, values))));
  for (const invalid of ['', '—', '12:15-13:00', '09:30-07:00', '00:00-00:30 невідомо']) {
    assert.throws(() => parse(page(row(today, [invalid, ...values.slice(1)]))));
  }
});

test('region rivne rejects stale, future-only and duplicate schedules', () => {
  assert.throws(() => parse(page(row('01.01.2026', values) + row(tomorrow, values))), /Missing schedule/);
  assert.throws(() => parse(page(row(today, values).repeat(2))), /Duplicate schedule/);
});
