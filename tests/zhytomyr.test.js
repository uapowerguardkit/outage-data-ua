import assert from 'node:assert/strict';
import { test } from 'node:test';
import zhytomyr from '../plugins/regions/zhytomyr/index.js';
import * as schedule from '../scripts/lib/schedule.js';

const now = Date.parse('2026-03-28T22:10:00Z'); // Kyiv date changes before UTC
const today = '29.03.2026';
const tomorrow = '30.03.2026';
const queues = ['1.1', '1.2', '2.1', '2.2', '3.1', '3.2', '4.1', '4.2', '5.1', '5.2', '6.1', '6.2'];
const on = '<td style="background: #FFFFFF">&nbsp;</td>';
const off = '<td style="border: 1px; background: #ff3333;">&nbsp;</td>';
const first = [off, on, on, off, off, off, ...Array(41).fill(on), off];
const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const ticks = [...hours.flatMap(hour => [hour + ':00', hour + ':30']), '24:00'];
const labels = ticks.slice(1).map((end, i) => `<th>${ticks[i]}-${end}</th>`).join('');

function table(date, { groups = queues, slots = first } = {}) {
  const rows = groups.map((group, i) => {
    const major = group.endsWith('.1') ? `<td rowspan="2">${group[0]}</td>` : '';
    const cells = i === 0 ? slots.join('') : on.repeat(48);
    return `<tr>${major}<td><b>${group}</b></td><td></td>${cells}</tr>`;
  });
  return `<table><tbody>
    <tr><th>Черга</th><th>Підчерга</th><td></td><th colspan="48">${date}</th></tr>
    <tr><td></td>${labels}</tr>${rows.join('')}
  </tbody></table>`;
}

const parse = html => zhytomyr.parse(html, schedule, now);

test('region zhytomyr reads half-hour colors in nested tables across a 23-hour Kyiv day', async () => {
  const body = `<h4>Дата оновлення інформації - 00:05 29.03.2026</h4>
    <table><tr><td>${table(today)}${table(tomorrow, { slots: Array(48).fill(off) })}</td></tr></table>`;
  const result = await zhytomyr.fetch({
    url: 'fixture',
    async request(url, options) {
      assert.equal(url, 'fixture');
      assert.equal(options.encoding, 'windows-1251');
      return { status: 200, body };
    },
  });
  assert.equal(result.ok, true);
  const { fact, preset } = parse(result.html);
  assert.equal(fact.today, Date.parse('2026-03-28T22:00:00Z') / 1000);
  assert.equal(fact.update, '29.03.2026 00:05');
  const groups = fact.data[fact.today];
  assert.equal(Object.keys(groups).length, 12);
  assert.equal(groups['GPV1.1'][1], 'first');
  assert.equal(groups['GPV1.1'][2], 'second');
  assert.equal(groups['GPV1.1'][3], 'no');
  assert.equal(groups['GPV1.1'][24], 'second');
  assert.equal(groups['GPV6.2'][1], 'yes');
  assert.equal(fact.data[fact.today + 23 * 3600]['GPV1.1'][1], 'no');
  assert.deepEqual(preset.data['GPV1.1'][1], {});
});

test('region zhytomyr checks every time label and refuses missing or ambiguous cells', () => {
  const valid = table(today);
  assert.throws(() => parse(valid.replace('10:00-10:30', '09:30-10:00')), /labels/);
  assert.throws(() => parse(valid.replace(/<th>23:30-24:00<\/th>/, '')), /labels/);
  for (const slots of [first.slice(1), [...first, on]]) {
    assert.throws(() => parse(table(today, { slots })), /half-hour cells/);
  }
  for (const color of ['#ffee00', '', 'red']) {
    assert.throws(() => parse(valid.replace('#ff3333', color)), /color/);
  }
});

test('region zhytomyr refuses incomplete, duplicate or unknown queues', () => {
  assert.throws(() => parse(table(today, { groups: queues.slice(1) })), /twelve/);
  assert.throws(() => parse(table(today).replace('6.2', '6.1')), /Duplicate queue/);
  assert.throws(() => parse(table(today).replace('1.2', '1.3')), /Missing queue/);
  assert.throws(() => parse(table(today).replace('rowspan="2">1', 'rowspan="2">2')), /Conflicting/);
});

test('region zhytomyr requires today and rejects ambiguous dates', () => {
  const { fact } = parse(table(today));
  assert.deepEqual(Object.keys(fact.data), [String(fact.today)]);
  assert.equal(fact.update, null);
  assert.throws(() => parse(table('29.03.2025') + table(tomorrow)), /Missing schedule/);
  assert.throws(() => parse(table(today).repeat(2)), /Duplicate schedule/);
});
