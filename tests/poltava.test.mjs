import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import poltava from '../scripts/lib/poltava.js';

const root = fileURLToPath(new URL('../', import.meta.url));
// Source response for 14-12-2026, without styles and the duplicate vertical table.
const body = await readFile(new URL('fixtures/poltava-14-12-2026.html', import.meta.url), 'utf8');
// What the source returns while only an announcement is published.
const notice = '<div class="gpvinfodetail">Графік погодинних відключень буде опубліковано пізніше.</div>';
const brokenTable = body.replace(/(<td class="gpv-c[^"]*)gpv-s2/, '$1gpv-s9');
const withoutQueue = body.replace(/(<td class="gpv-q"[^>]*>\s*)6\.2/g, '$1');
const withoutUpdateTime = body.replace(/Оновлено:[^<]*/, '');

const todayEpoch = String(poltava.kyivMidnightEpoch(2026, 12, 14));
const tomorrowEpoch = String(poltava.kyivMidnightEpoch(2026, 12, 15));
const day = (date, body, status = 200) => ({ date, status, body });
const today = (...args) => day('14-12-2026', ...args);
const tomorrow = (...args) => day('15-12-2026', ...args);
const snapshot = (days, unloading = []) => poltava.buildSnapshot({ days, unloading });
const symbols = { yes: '..', no: '##', first: '#.', second: '.#', mfirst: '?.', msecond: '.?', maybe: '??' };
const row = hours => Array.from({ length: 24 }, (_, h) => symbols[hours[String(h + 1)]]).join('');

test('half-hour states map to common hour states', () => {
  const cases = [
    ['on', 'on', 'yes'], ['off', 'off', 'no'], ['maybe', 'maybe', 'maybe'],
    ['off', 'on', 'first'], ['on', 'off', 'second'], ['off', 'maybe', 'first'], ['maybe', 'off', 'second'],
    ['maybe', 'on', 'mfirst'], ['on', 'maybe', 'msecond'],
  ];
  for (const [a, b, state] of cases) assert.equal(poltava.hourState(a, b), state, `${a}+${b}`);
});

test('schedule table becomes a fact and preset in the common format', async () => {
  const { fact, preset, attention } = poltava.parseSnapshot(snapshot([today(body), tomorrow('')]));
  assert.equal(fact.today, Date.parse('2026-12-13T22:00:00Z') / 1000);
  assert.equal(fact.update, '14.12.2026 14:51');
  assert.deepEqual(Object.keys(fact.data), [todayEpoch]); // tomorrow is not published yet
  const groups = fact.data[todayEpoch];
  assert.equal(Object.keys(groups).length, 12);
  // Source cells: ....##?.........#######?....########?...#####?..
  assert.equal(row(groups['GPV1.1']), '....##?.........#######.....########?...#####...');
  assert.equal(row(groups['GPV6.1']), '####?.........######?.....########?...######?...');
  assert.match(attention, /^У зв'язку зі складною ситуацією.*\nз 00:00 по 00:30 застосовується ГПВ в обсязі 1\.5 черги\./);

  // Everything except the schedule itself matches a region published from DisconSchedule.
  const reference = JSON.parse(await readFile(new URL('fixtures/kyiv-midnight.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(fact).sort(), Object.keys(reference.fact).sort());
  assert.deepEqual(Object.keys(preset).sort(), Object.keys(reference.preset).sort());
  for (const key of ['days', 'days_mini', 'time_zone', 'time_type']) assert.deepEqual(preset[key], reference.preset[key], key);
  assert.equal(preset.sch_names['GPV6.2'], 'Черга 6.2');
  assert.equal(preset.updateFact, fact.update);

  // The weekly schedule is unavailable: usual nesting, no invented hours.
  assert.deepEqual(Object.keys(preset.data), Object.keys(preset.sch_names));
  for (const week of Object.values(preset.data)) assert.deepEqual(week, { 1: {}, 2: {}, 3: {}, 4: {}, 5: {}, 6: {}, 7: {} });
});

test('emergency schedule (ГАВ) is reported first in attention', () => {
  const unloading = [today(JSON.stringify([
    { unloaddata: '14-12-2026', beginhour: 7, beginminute: 5, unloadingtypeid: 1 },
    { unloaddata: '14-12-2026', beginhour: 0, beginminute: 0, unloadingtypeid: 5 },
  ]))];
  const { attention } = poltava.parseSnapshot(snapshot([today(body)], unloading));
  assert.equal(attention.split('\n')[0], '14.12.2026 з 07:05 в Полтавській області застосований графік аварійного відключення (ГАВ).');
});

test('missing update time is null rather than the fetch time', () => {
  const { fact, preset } = poltava.parseSnapshot(snapshot([today(withoutUpdateTime)]));
  assert.equal(fact.update, null);
  assert.equal(preset.updateFact, null);
});

// Runs scripts/parse_fact.js repeatedly against one output file, like consecutive pipeline runs.
async function withParser(check) {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-poltava-'));
  const input = path.join(dir, 'poltava.html');
  const output = path.join(dir, 'poltava.json');
  try {
    await check(async html => {
      await writeFile(input, html);
      const result = spawnSync(process.execPath, [path.join(root, 'scripts/parse_fact.js'), '--region', 'poltava', '--in', input, '--out', output], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(await readFile(output, 'utf8'));
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('unusable schedule for today updates only lastUpdateStatus', async t => {
  const cases = {
    'empty response': snapshot([today('')]),
    'notice without a table': snapshot([today(notice)]),
    'notice today, schedule tomorrow': snapshot([today(notice), tomorrow(body)]),
    'empty table': snapshot([today('<table class="gpv-table"></table>')]),
    'unterminated table': snapshot([today(body.slice(0, body.indexOf('</table>')))]),
    'unknown cell state': snapshot([today(brokenTable)]),
    'missing queue': snapshot([today(withoutQueue)]),
    'HTTP error': snapshot([today(body, 503)]),
    'request failure': snapshot([today('', 0)]),
    'no snapshot': '<!-- empty -->',
  };
  for (const [name, html] of Object.entries(cases)) {
    await t.test(name, () => withParser(async parse => {
      const parsed = await parse(snapshot([today(body)]));
      assert.equal(parsed.regionId, 'poltava');
      assert.equal(parsed.regionAffiliation, 'Полтава та обл.');
      assert.equal(parsed.lastUpdateStatus.status, 'parsed');
      assert.match(parsed.meta.contentHash, /^[0-9a-f]{64}$/);

      const { lastUpdateStatus, ...kept } = await parse(html);
      assert.deepEqual({ ...lastUpdateStatus, message: null, at: null }, { status: 'error', ok: false, code: 422, message: null, at: null, attempt: 2 });
      const { lastUpdateStatus: _, ...previous } = parsed;
      assert.deepEqual(kept, previous);
    }));
  }
});

test('broken schedule for tomorrow does not block today', async t => {
  const cases = { 'malformed table': tomorrow(brokenTable), 'HTTP error': tomorrow('', 500), 'request failure': tomorrow('', 0) };
  for (const [name, broken] of Object.entries(cases)) {
    await t.test(name, () => withParser(async parse => {
      const first = await parse(snapshot([today(body), broken]));
      assert.equal(first.lastUpdateStatus.status, 'parsed');
      assert.deepEqual(Object.keys(first.fact.data), [todayEpoch]);

      // Tomorrow's last good schedule survives while today's is refreshed.
      const good = await parse(snapshot([today(body), tomorrow(body)]));
      const refreshed = await parse(snapshot([today(body.replace('14:51', '15:20')), broken]));
      assert.equal(refreshed.lastUpdateStatus.status, 'parsed');
      assert.equal(refreshed.fact.update, '14.12.2026 15:20');
      assert.deepEqual(refreshed.fact.data[tomorrowEpoch], good.fact.data[tomorrowEpoch]);
    }));
  }
});

test('notice for tomorrow is kept in attention without adding a day', () => {
  const { fact, attention, failedDays } = poltava.parseSnapshot(snapshot([today(body), tomorrow(notice)]));
  assert.deepEqual(Object.keys(fact.data), [todayEpoch]);
  assert.deepEqual(failedDays, []);
  assert.match(attention, /буде опубліковано пізніше\.$/);
});

test('request dates follow the Kyiv calendar', () => {
  assert.deepEqual(poltava.requestDates(Date.parse('2026-12-31T22:30:00Z')), ['01-01-2027', '02-01-2027']);
});
