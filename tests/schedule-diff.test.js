import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareSchedules } from '../scripts/lib/schedule-diff.js';

const today = Date.parse('2026-03-29T00:00:00+02:00') / 1000;
const tomorrow = Date.parse('2026-03-30T00:00:00+03:00') / 1000;
const group = 'GPV1.2';
const timeZone = { 1: ['00-01', '00:00', '01:00'], 2: ['01-02', '01:00', '02:00'] };

function data(days, day = today, time_zone = timeZone) {
  return { fact: { today: day, data: days }, preset: { time_zone } };
}

test('a shifted outage marks its cancelled and added half-hours by clock time', () => {
  const previous = data({ [today]: { [group]: { 1: 'no', 2: 'yes' } } });
  const current = data({ [today]: { [group]: { 7: 'second', 8: 'first' } } }, today, {
    7: timeZone[1], 8: timeZone[2],
  });
  assert.deepEqual(compareSchedules(previous, current), {
    '2026-03-29': { [group]: { 0: 'removed', 60: 'added' } },
  });
});

test('first publication and uncertain or missing slots produce no false changes', () => {
  const previous = data({ [today]: { [group]: { 1: 'maybe', 2: 'mfirst' } } });
  const current = data({
    [today]: { [group]: { 1: 'no', 2: 'first' }, 'GPV2.1': { 1: 'no' } },
    [tomorrow]: { [group]: { 1: 'no' } },
  });
  assert.deepEqual(compareSchedules(previous, current), {});
  assert.deepEqual(compareSchedules(null, current), {});
  assert.deepEqual(compareSchedules(current, data({ [today]: { [group]: {} } })), {});
});

test('the last changes survive metadata updates and the 23-hour day rollover', () => {
  const previous = data({ [tomorrow]: { [group]: { 1: 'no', 2: 'no' } } });
  const current = data({ [tomorrow]: { [group]: { 1: 'first', 2: 'no' } } });
  const changes = { '2026-03-30': { [group]: { 30: 'removed' } } };
  assert.deepEqual(compareSchedules(previous, current), changes);
  assert.deepEqual(compareSchedules(current, { ...current, lastUpdated: 'later' }, changes), changes);
  assert.deepEqual(compareSchedules(current, { ...current, lastUpdateStatus: { ok: false } }, changes), changes);

  const nextDay = data(current.fact.data, tomorrow);
  assert.deepEqual(compareSchedules(current, nextDay, changes), changes);
  const revised = data({ [tomorrow]: { [group]: { 1: 'first', 2: 'first' } } }, tomorrow);
  assert.deepEqual(compareSchedules(nextDay, revised, changes), {
    '2026-03-30': { [group]: { 90: 'removed' } },
  });
  assert.deepEqual(compareSchedules(nextDay, data({}, tomorrow), changes), {});
});

test('integer queue labels keep their own half-hour changes', () => {
  const before = data({ [today]: { GPV12: { 1: 'yes' } } });
  const after = data({ [today]: { GPV12: { 1: 'second' } } });
  assert.deepEqual(compareSchedules(before, after), { '2026-03-29': { GPV12: { 30: 'added' } } });
});
