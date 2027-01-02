import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kyivDates, ukMonthNumber } from '../scripts/lib/kyiv-time.js';
import * as schedule from '../scripts/lib/schedule.js';

const today = '2026-12-14';
const on = Array(48).fill('on');

test('the data API maps all half-hour pairs to the public format and sorts group labels numerically', () => {
  const cases = [
    ['on', 'on', 'yes'], ['off', 'off', 'no'], ['maybe', 'maybe', 'maybe'],
    ['off', 'on', 'first'], ['on', 'off', 'second'], ['off', 'maybe', 'first'], ['maybe', 'off', 'second'],
    ['maybe', 'on', 'mfirst'], ['on', 'maybe', 'msecond'],
  ];
  const states = cases.flatMap(([first, second]) => [first, second]);
  const days = { [today]: { '1002.1': on, '2.1': [...states, ...on.slice(states.length)] } };
  const { fact, preset } = schedule.fromHalfHours({ today, days });
  const hours = fact.data[fact.today]['GPV2.1'];
  assert.equal(Object.keys(hours).length, 24);
  for (const [index, [a, b, state]] of cases.entries()) {
    assert.equal(hours[index + 1], state, `${a}+${b}`);
  }
  assert.deepEqual(Object.keys(preset.sch_names), ['GPV2.1', 'GPV1002.1']);
  assert.deepEqual(preset.data['GPV2.1']['1'], {});
  assert.equal(fact.update, null);
});

test('summer and winter schedules use Kyiv midnight independently of the host timezone', () => {
  for (const [date, midnight] of [['2026-07-14', '2026-07-13T21:00:00Z'], [today, '2026-12-13T22:00:00Z']]) {
    const days = { [date]: { '1.1': on } };
    const { fact } = schedule.fromHalfHours({ today: date, days });
    assert.equal(fact.today, Date.parse(midnight) / 1000);
    assert.ok(fact.data[fact.today]);
  }
});

test('regional requests follow Kyiv calendar days across clock changes', () => {
  assert.deepEqual(kyivDates(Date.parse('2026-03-28T22:30:00Z')), ['2026-03-29', '2026-03-30']);
  assert.deepEqual(kyivDates(Date.parse('2026-10-24T21:30:00Z')), ['2026-10-25', '2026-10-26']);
  assert.equal(ukMonthNumber('Січня'), 1);
  assert.equal(ukMonthNumber('грудня'), 12);
  assert.equal(ukMonthNumber('unknown'), null);
});

test('the data API rejects ambiguous or incomplete half-hour rows', () => {
  const row = { '1.1': on };
  const parse = rows => schedule.fromHalfHours({ today, days: { [today]: rows } });
  assert.throws(() => parse({}), /No queues/);
  assert.throws(() => parse({ bad: on }), /Invalid queue/);
  assert.throws(() => parse({ '1.1': on.slice(1) }), /48 half-hour/);
  assert.throws(() => parse({ '1.1': [...on.slice(1), 'unknown'] }), /Invalid half-hour/);
  assert.throws(() => parse({ '1.1': Array(48) }), /Invalid half-hour/);
  assert.throws(() => schedule.fromHalfHours({ today, days: {} }), /Missing schedule/);
  assert.throws(() => schedule.fromHalfHours({ today, days: { [today]: row }, failedDays: [today] }), /Conflicting schedule/);
  assert.throws(() => schedule.fromHalfHours({ today, days: { [today]: row, '2026-02-30': row } }), /Invalid schedule date/);
});

test('outage intervals use exclusive ends and reject unrepresentable times', () => {
  assert.deepEqual(schedule.outageSlots([]), on);
  assert.deepEqual(schedule.outageSlots([['0:00', '00:30'], ['23:30', '24:00']]),
    ['off', ...Array(46).fill('on'), 'off']);
  for (const invalid of [undefined, [['01:00', '01:00']], [['10:15', '12:00']], [['23:00', '24:30']], [['20:00', '08:00']]]) {
    assert.throws(() => schedule.outageSlots(invalid));
  }
});
