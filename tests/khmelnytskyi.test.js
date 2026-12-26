import assert from 'node:assert/strict';
import { test } from 'node:test';
import region from '../plugins/regions/khmelnytskyi/index.js';
import * as schedule from '../scripts/lib/schedule.js';

const now = Date.parse('2026-01-31T22:03:00Z');
const today = String(Date.parse('2026-01-31T22:00:00Z') / 1000);
const tomorrow = String(Number(today) + 86400);
const ranges = '00:00–00:30; 09:30-10:30; 23:30—24:00';
const rows = Array.from({ length: 12 }, (_, i) =>
  `Підчерга ${Math.floor(i / 2) + 1}.${i % 2 + 1} – ${i ? 'без відключень' : ranges}.`);
const notice = (date, lines = rows) => `<p>Розклад на ${date} р.</p><p>${lines.join('<br />')}</p>`;
const parse = body => region.parse(`<div class="post">${body}</div>`, schedule, now);

test('region khmelnytskyi uses Kyiv dates, half hours and explicit uninterrupted service', () => {
  const { fact, failedDays } = parse(notice('02.02.2026') + notice('01.02.2026'));
  assert.equal(String(fact.today), today);
  assert.deepEqual(Object.keys(fact.data), [today, tomorrow]);
  assert.equal(fact.update, null);
  assert.deepEqual(failedDays, []);
  for (const day of Object.values(fact.data)) {
    assert.equal(Object.keys(day).length, 12);
    const hours = day['GPV1.1'];
    assert.equal(hours[1], 'first');
    assert.equal(hours[10], 'second');
    assert.equal(hours[11], 'first');
    assert.equal(hours[24], 'second');
    assert.deepEqual(Object.values(day['GPV6.2']), Array(24).fill('yes'));
  }
});

test('region khmelnytskyi accepts both explicit no-outage phrases without inferring missing queues', () => {
  const mixedRows = rows.map((row, i) => i < 5
    ? row.replace('без відключень', ranges)
    : row.replace('без відключень', i % 2 ? 'вимкнень немає' : 'ВИМКНЕНЬ НЕМАЄ'));
  const current = notice('01.02.2026', mixedRows);
  const { fact, failedDays } = parse(notice('30.01.2026', rows.slice(0, 7)) + current + notice('02.02.2026', mixedRows));
  assert.deepEqual(Object.keys(fact.data), [today, tomorrow]);
  assert.deepEqual(failedDays, []);
  for (const day of Object.values(fact.data)) {
    assert.equal(Object.keys(day).length, 12);
    for (let i = 0; i < 12; i++) {
      const group = `GPV${Math.floor(i / 2) + 1}.${i % 2 + 1}`;
      const expected = Array(24).fill('yes');
      if (i < 5) {
        expected[0] = 'first';
        expected[9] = 'second';
        expected[10] = 'first';
        expected[23] = 'second';
      }
      assert.deepEqual(Object.values(day[group]), expected);
    }
  }

  assert.throws(() => parse(notice('01.02.2026', mixedRows.slice(0, -1))), /complete dated schedule/);
  assert.throws(() => parse(notice('01.02.2026', [...mixedRows.slice(0, -1), mixedRows[5]])), /duplicate queue/);
  const qualifiedRows = mixedRows.map((row, i) =>
    i === 5 ? row.replace('вимкнень немає', 'вимкнень немає до 12:00') : row);
  assert.throws(() => parse(notice('01.02.2026', qualifiedRows)), /Invalid outage interval/);
});

test('region khmelnytskyi keeps yesterday-only notices separate from today across a month boundary', () => {
  const { fact, preset } = parse(notice('31.01.2026', rows.slice(0, 7)));
  assert.equal(String(fact.today), today);
  assert.deepEqual(fact.data, {});
  assert.equal(Object.keys(preset.data).length, 12);
  assert.throws(() => parse(notice('30.01.2026')));
  assert.throws(() => parse(notice('31.01.2026', [rows[0], rows[0]])));
  assert.throws(() => parse(notice('31.01.2026') + notice('01.02.2026', rows.slice(1))));
});

test('region khmelnytskyi separates absent and incomplete next-day data', () => {
  const current = notice('01.02.2026');
  assert.deepEqual(parse(current).failedDays, []);
  const incomplete = parse(current + notice('02.02.2026', rows.slice(1)));
  assert.deepEqual(incomplete.failedDays, [tomorrow]);
  assert.deepEqual(Object.keys(incomplete.fact.data), [today]);
});

test('region khmelnytskyi keeps the effective date separate from a publication timestamp', () => {
  const updated = '<p>Оновлено 01.02.2026 о 09:30</p>';
  const next = notice('02.02.2026').replace('</p>', '</p>' + updated);
  assert.throws(() => parse(next), /complete dated schedule/);
  const current = notice('01.02.2026').replace('Розклад на 01.02.2026 р.', 'З 01.02.2026 р. на Хмельниччині діятимуть ГПВ.');
  const { fact, failedDays } = parse(current + next);
  assert.deepEqual(Object.keys(fact.data), [today, tomorrow]);
  assert.deepEqual(failedDays, []);
  assert.throws(() => parse(notice('01.02.2026 та 02.02.2026')), /Ambiguous/);
});

test('region khmelnytskyi rejects incomplete, stale, duplicate or ambiguous schedules', () => {
  assert.throws(() => region.parse(notice('01.02.2026'), schedule, now));
  assert.throws(() => parse(notice('31.01.2026') + notice('02.02.2026')));
  assert.throws(() => parse(notice('01.02.2026').repeat(2)));
  for (const first of [rows[1], 'Підчерга 8.1 – без відключень.', 'Підчерга 1.1 – .',
    'Підчерга 1.1 – уточнюється.', 'Підчерга 1.1 – 09:05-10:00.', 'Підчерга 1.1 – 12:00-08:00.']) {
    assert.throws(() => parse(notice('01.02.2026', [first, ...rows.slice(1)])));
  }
  assert.throws(() => parse(notice('01.02.2026', rows.slice(1)) + notice('02.02.2026', rows.slice(0, 1))));
  assert.throws(() => parse(notice('01.02.2026', rows.slice(0, 6)) + notice('', rows.slice(6))));
});
