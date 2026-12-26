import assert from 'node:assert/strict';
import { test } from 'node:test';
import region from '../plugins/regions/zaporizhzhia/index.js';
import * as schedule from '../scripts/lib/schedule.js';

const now = Date.parse('2026-12-30T23:00:00Z');
const today = String(Date.parse('2026-12-30T22:00:00Z') / 1000);
const tomorrow = String(Date.parse('2026-12-31T22:00:00Z') / 1000);
const parse = html => region.parse(html, schedule, now);
const rows = '<b>1.1:</b> 00:00 – 01:30, 23:30—24:00<br>6.2: 09:30-10:00';
function announcement(date, list = rows, title = date + ' діятимуть ГПВ') {
  return `<article><h2>${title}</h2><div class="content">
    <p>Розклад на ${date}.<br>Години відсутності електропостачання по чергам (підчергам):</p>
    <p>${list}</p><p>Також з 00:00 до 24:00 діють обмеження (ГОП).</p>
  </div></article>`;
}

const current = announcement('31 грудня');
const next = announcement('1 січня');
const forecast = announcement('1 січня', '00:00–24:00 одна черга', 'Прогноз ГПВ на 1 січня');

test('region zaporizhzhia maps only the listed outages and skips an aggregate forecast', async () => {
  const url = 'https://example.invalid/calendar';
  const result = await region.fetch({
    url, request: async target => {
      assert.equal(target, url);
      return { status: 200, body: forecast + current };
    },
  });
  assert.ok(result.ok);
  const { fact, failedDays } = parse(result.html);
  assert.equal(fact.today, Number(today));
  assert.deepEqual(Object.keys(fact.data), [today]);
  assert.equal(fact.update, null);
  assert.deepEqual(failedDays, []);
  const groups = fact.data[today];
  assert.equal(Object.keys(groups).length, 12);
  assert.equal(groups['GPV1.1'][1], 'no');
  assert.equal(groups['GPV1.1'][2], 'first');
  assert.equal(groups['GPV1.1'][24], 'second');
  assert.equal(groups['GPV6.2'][10], 'second');
  assert.deepEqual(Object.values(groups['GPV1.2']), Array(24).fill('yes'));
});

test('region zaporizhzhia chooses the first bulletin for each Kyiv date, including revisions across midnight', () => {
  const revision = (time, list) => announcement('31 грудня', list, 'Оновлено ГПВ на 31 грудня (оновлено ' + time + ')');
  const { fact } = parse(revision('00:45', '2.1: 03:00-03:30') + next + revision('23:10', rows) + current);
  assert.deepEqual(Object.keys(fact.data), [today, tomorrow]);
  assert.equal(fact.data[today]['GPV2.1'][4], 'first');
  assert.equal(fact.data[today]['GPV1.1'][1], 'yes');
  assert.equal(fact.data[tomorrow]['GPV1.1'][1], 'no');
});

test('region zaporizhzhia rejects broken revisions instead of falling back to older bulletins', () => {
  for (const list of ['', 'невідомо', '9.1: 01:00-03:00', rows + '<br>1.1: 03:00-04:00',
    '1.1: 07:15–08:00', '1.1: 22:00–20:00', '1.1: 23:00–24:30', rows + '<br>2.1: ?']) {
    assert.throws(() => parse(announcement('31 грудня', list) + current));
  }
  assert.throws(() => parse(current.replace('на 31 грудня', 'на 30 грудня')));
  assert.throws(() => parse(current.replace('Години відсутності', 'Без назви')));
  assert.throws(() => parse(current.replace('</article>', '')));
  assert.throws(() => parse(announcement('31 грудня 2025')));
  assert.throws(() => parse(forecast + next));
  const broken = parse(next.replace(rows, '?') + current);
  assert.deepEqual(broken.failedDays, [tomorrow]);
  assert.deepEqual(Object.keys(broken.fact.data), [today]);
});
