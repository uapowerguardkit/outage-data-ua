import assert from 'node:assert/strict';
import { test } from 'node:test';
import kharkiv from '../plugins/regions/kharkiv/index.js';
import kirovohrad from '../plugins/regions/kirovohrad/index.js';
import * as schedule from '../scripts/lib/schedule.js';

const now = Date.parse('2026-12-31T17:10:00Z');

function post(heading, rows, time = '16:00') {
  return '<article data-post="1"><div class="text js-message_text"><b>ГПВ ' + heading +
    '</b><br>' + rows.join('<br>') + '</div><time datetime="2026-12-31T' + time + ':00Z"></time></article>';
}

for (const { plugin, today, tomorrow, row } of [
  {
    plugin: kharkiv, today: '31 грудня', tomorrow: '1 січня',
    row: group => group + ' 07:30-09:00; 23:00–24:00',
  },
  {
    plugin: kirovohrad, today: '31.12.2026', tomorrow: '01.01.2027 станом на 16:15 31.12.2026',
    row: group => 'Черга ' + group + ': 07:30-09, 23–24',
  },
]) {
  const rows = Array.from({ length: 12 }, (_, i) => row(Math.floor(i / 2 + 1) + '.' + (i % 2 + 1)));
  const parse = html => plugin.parse(html, schedule, now);

  test('region ' + plugin.id + ' uses the latest edition per date across New Year', () => {
    const html = post(tomorrow, rows) + post(today, rows, '17:00') + post(today, rows.slice(1));
    const { fact, preset } = parse(html);
    assert.equal(fact.update, '31.12.2026 19:00');
    assert.equal(Object.keys(fact.data).length, 2);
    for (const date of [fact.today, fact.today + 86400]) {
      const groups = fact.data[date];
      assert.equal(Object.keys(groups).length, 12);
      assert.equal(groups['GPV1.1'][8], 'second');
      assert.equal(groups['GPV6.2'][9], 'no');
      assert.equal(groups['GPV1.2'][10], 'yes');
      assert.equal(groups['GPV1.2'][24], 'no');
    }
    assert.deepEqual(preset.data['GPV1.1'][1], {});
    assert.throws(() => plugin.parse(html, schedule, now + 2 * 86400000), /Missing schedule/);
  });

  test('region ' + plugin.id + ' keeps a time-prefixed correction even when it is incomplete', () => {
    const earlier = post(today, rows);
    const correction = entries => post(today, entries, '17:00').replace('ГПВ ', '17:00 ГПВ ');
    assert.deepEqual(parse(earlier + correction(rows)), parse(post(today, rows, '17:00')));
    const short = correction(rows.slice(4));
    if (plugin === kharkiv) {
      assert.throws(() => parse(earlier + short), /Incomplete bulletin/);
    } else {
      for (const html of [short, earlier + short]) {
        const { fact, omittedGroups } = parse(html);
        assert.equal(omittedGroups, 4);
        assert.equal(Object.keys(fact.data[fact.today]).length, 12);
        assert.ok(Object.values(fact.data[fact.today]['GPV1.1']).every(state => state === 'yes'));
        assert.equal(fact.data[fact.today]['GPV3.1'][8], 'second');
      }
    }
    assert.throws(() => parse(earlier + correction(['08:00–10:00', ...rows])), /Unexpected bulletin line/);
  });

  test('region ' + plugin.id + ' rejects a bad correction instead of silently using previous rows', () => {
    const valid = post(today, rows);
    for (const bad of [[], [...rows, rows[1]], [rows[1], ...rows.slice(1)]]) {
      assert.throws(() => parse(valid + post(today, bad, '16:59')));
    }
    assert.throws(() => parse(valid.replace('2026-12-31T', '2025-12-31T')));
    assert.throws(() => parse(valid.replace('07:30', '07:15')));
    assert.throws(() => parse(valid + valid.replace('07:30', '08:30')));
    assert.throws(() => parse(post(today, [rows[0], '11:00-13:00', ...rows.slice(1)])));
    assert.doesNotThrow(() => parse(valid + valid));
    assert.throws(() => parse(valid.replace('07:30', '10:00')));
    assert.throws(() => parse(valid.replace('datetime', 'unknown')));
    const { fact, failedDays } = parse(valid + post(tomorrow, [rows[0], rows[0]]));
    assert.deepEqual(failedDays, [String(fact.today + 86400)]);
    const clear = parse(valid.replace(/07:30[^<]+/, '—'));
    assert.ok(Object.values(clear.fact.data[clear.fact.today]['GPV1.1']).every(state => state === 'yes'));
  });
}

test('region kirovohrad restores earlier outages only for a matching shortened edition', () => {
  const rows = schedule.standardGroups.map(group => `Черга ${group}: 16-18`);
  const short = schedule.standardGroups.slice(4).map(group => `Черга ${group}: 18-20`);
  const previous = post('31.12.2026', rows.map((line, i) => i < 4 ? line : line + ', 18-20'));
  const current = post('31.12.2026', short, '17:00');
  const { fact, mergedEditions } = kirovohrad.parse(current + previous, schedule, now);
  assert.equal(mergedEditions, 2);
  assert.equal(fact.data[fact.today]['GPV1.1'][18], 'no');
  assert.equal(fact.data[fact.today]['GPV1.1'][19], 'yes');
  assert.equal(fact.data[fact.today]['GPV3.1'][19], 'no');
  const changed = kirovohrad.parse(current.replace('18-20', '18-21') + previous, schedule, now);
  assert.equal(changed.fact.data[fact.today]['GPV1.1'][18], 'yes');
});

test('region kharkiv respects an explicit year in the announcement', () => {
  const rows = Array.from({ length: 12 }, (_, i) => Math.floor(i / 2 + 1) + '.' + (i % 2 + 1) + ' 02:30-10:00');
  assert.throws(() => kharkiv.parse(post('31 грудня 2025', rows), schedule, now));
  assert.doesNotThrow(() => kharkiv.parse(post('31 грудня 2026', rows), schedule, now));
});

test('region kirovohrad accepts a leading date on either heading line and rejects a date among queues', () => {
  const rows = Array.from({ length: 12 }, (_, i) => 'Черга ' + (1 + Math.floor(i / 2)) + '.' + (1 + i % 2) + ': 04-05:30');
  const parse = html => kirovohrad.parse(html, schedule, now);
  const current = post('31.12.2026', rows);
  for (const invalid of ['131.12.2026', '31.12.20260']) {
    assert.throws(() => parse(post(invalid, rows)));
  }
  const next = post('01.01.2027', rows, '17:00');
  const expected = parse(current + next);
  assert.equal(expected.failedDays.length, 0);
  assert.equal(expected.fact.data[expected.fact.today + 86400]['GPV6.2'][6], 'first');
  const dated = next.replace('ГПВ 01.01.2027', '01.01.2027 діятимуть ГПВ');
  assert.deepEqual(parse(current + dated), expected);
  const previous = post('01.01.2027', rows);
  assert.deepEqual(parse(current + previous + dated.replace('2027 ', '2027, ')), expected);
  assert.deepEqual(parse(current + next.replace('ГПВ ', 'ГПВ<br>')), expected);
  assert.deepEqual(parse(dated.replace('01.01.2027', '31.12.2026')), parse(post('31.12.2026', rows, '17:00')));
  assert.throws(() => parse(post('31.12.2026', ['Черга 1,1: 06-08', ...rows.slice(1)])));
  for (const invalid of ['31.12.2026 ГПВ', '07:00-09:00', '1.1: 06-08']) {
    assert.throws(() => parse(post('31.12.2026', [rows[0], invalid, ...rows.slice(1)])));
  }
});
