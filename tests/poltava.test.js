import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import * as poltava from '../plugins/regions/poltava/source.js';
import parse from '../plugins/regions/poltava/parse.js';
import { createRegionalHttp } from '../scripts/lib/regional-http.js';
import * as schedule from '../scripts/lib/schedule.js';

const parseSnapshot = html => parse(html, schedule);

const root = fileURLToPath(new URL('../', import.meta.url));
// Source response for 14-12-2026, without styles and the duplicate vertical table.
const body = await readFile(new URL('fixtures/poltava-14-12-2026.html', import.meta.url), 'utf8');
const nextBody = body.replace('14 грудня 2026 року', '15 грудня 2026 року');
const firstRow = body.match(/<tr[^>]*>\s*<td class="gpv-q"[^>]*>1\.1<\/td>[\s\S]*?<\/tr>/)[0];
const duplicate = body.replace(firstRow, firstRow + firstRow.replace(/gpv-s[123]\b/g, 'gpv-s2'));
// What the source returns while only an announcement is published.
const notice = '<div class="gpvinfodetail">Графік погодинних відключень буде опубліковано пізніше.</div>';
const brokenTable = body.replace(/(<td class="gpv-c[^"]*)gpv-s2/, '$1gpv-s9');
const withoutQueue = body.replace(/(<td class="gpv-q"[^>]*>\s*)6\.2/g, '$1');
const withoutUpdateTime = body.replace(/Оновлено:[^<]*/, '');

const todayEpoch = String(Date.parse('2026-12-13T22:00:00Z') / 1000);
const tomorrowEpoch = String(Date.parse('2026-12-14T22:00:00Z') / 1000);
const day = (date, body, status = 200) => ({ date, status, body });
const today = (...args) => day('14-12-2026', ...args);
const tomorrow = (...args) => day('15-12-2026', ...args);
const snapshot = (days, unloading = []) => poltava.buildSnapshot({ days, unloading });
const symbols = { yes: '..', no: '##', first: '#.', second: '.#', mfirst: '?.', msecond: '.?', maybe: '??' };
const row = hours => Array.from({ length: 24 }, (_, h) => symbols[hours[String(h + 1)]]).join('');

test('schedule table becomes a fact and preset in the common format', async () => {
  const { fact, preset, attention } = parseSnapshot(snapshot([today(body), tomorrow('')]));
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
  const { attention } = parseSnapshot(snapshot([today(body)], unloading));
  assert.equal(attention.split('\n')[0], '14.12.2026 з 07:05 в Полтавській області застосований графік аварійного відключення (ГАВ).');
});

test('missing update time is null rather than the fetch time', () => {
  const { fact, preset } = parseSnapshot(snapshot([today(withoutUpdateTime)]));
  assert.equal(fact.update, null);
  assert.equal(preset.updateFact, null);
});

// Runs scripts/parse-fact.js repeatedly against one output file, like consecutive pipeline runs.
async function withParser(check) {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-poltava-'));
  const input = path.join(dir, 'poltava.html');
  const output = path.join(dir, 'poltava.json');
  try {
    await check(async html => {
      await writeFile(input, html);
      const result = spawnSync(process.execPath, [path.join(root, 'scripts/parse-fact.js'), '--region', 'poltava', '--in', input, '--out', output], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(await readFile(output, 'utf8'));
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('a failed first fetch does not publish an empty region', () => withParser(async parse => {
  await assert.rejects(parse(snapshot([today('', 0)])), { code: 'ENOENT' });
}));

test('unusable schedule for today updates only lastUpdateStatus', async t => {
  const cases = {
    'empty response': snapshot([today('')]),
    'notice without a table': snapshot([today(notice)]),
    'notice today, schedule tomorrow': snapshot([today(notice), tomorrow(nextBody)]),
    'empty table': snapshot([today('<table class="gpv-table"></table>')]),
    'unterminated table': snapshot([today(body.slice(0, body.indexOf('</table>')))]),
    'unknown cell state': snapshot([today(brokenTable)]),
    'missing queue': snapshot([today(withoutQueue)]),
    'duplicate queue': snapshot([today(duplicate)]),
    'extra queue': snapshot([today(body.replace(firstRow, firstRow + firstRow.replace('>1.1<', '>7.1<')))]),
    'different effective date': snapshot([today(nextBody)]),
    'missing effective date': snapshot([today(body.replace('14 грудня 2026 року', ''))]),
    'ambiguous effective date': snapshot([today(body.replace('14 грудня 2026 року', '14 грудня 2026 року і 15 грудня 2026 року'))]),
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
  const cases = {
    'malformed table': tomorrow(brokenTable.replace('14 грудня 2026 року', '15 грудня 2026 року')),
    'HTTP error': tomorrow('', 500),
    'request failure': tomorrow('', 0),
    'wrong schedule date': tomorrow(body),
    'duplicate request date': today(body),
    'invalid request date': day('bad date', body),
    'duplicate queue': tomorrow(duplicate.replace('14 грудня 2026 року', '15 грудня 2026 року')),
  };
  for (const [name, broken] of Object.entries(cases)) {
    await t.test(name, () => withParser(async parse => {
      const first = await parse(snapshot([today(body), broken]));
      assert.equal(first.lastUpdateStatus.status, 'parsed');
      assert.deepEqual(Object.keys(first.fact.data), [todayEpoch]);

      // Tomorrow's last good schedule survives while today's is refreshed.
      const good = await parse(snapshot([today(body), tomorrow(nextBody)]));
      assert.ok(good.fact.data[tomorrowEpoch]);
      const refreshed = await parse(snapshot([today(body.replace('14:51', '15:20')), broken]));
      assert.equal(refreshed.lastUpdateStatus.status, 'parsed');
      assert.equal(refreshed.fact.update, '14.12.2026 15:20');
      assert.deepEqual(refreshed.fact.data[tomorrowEpoch], good.fact.data[tomorrowEpoch]);
    }));
  }
});

test('a failed next day never logs text from the response', t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const malformed = nextBody.replace(/(<td class="gpv-c[^"]*)gpv-s2/, '$1private-source-marker');
  for (const broken of [tomorrow(malformed), tomorrow('', 'private-source-marker')]) {
    const result = parseSnapshot(snapshot([today(body), broken]));
    assert.deepEqual(result.failedDays, [tomorrowEpoch]);
  }
  assert.equal(warn.mock.callCount(), 2);
  assert.doesNotMatch(JSON.stringify(warn.mock.calls.map(call => call.arguments)), /private-source-marker/);
});

test('notice for tomorrow is kept in attention without adding a day', () => {
  const { fact, attention, failedDays } = parseSnapshot(snapshot([today(body), tomorrow(notice)]));
  assert.deepEqual(Object.keys(fact.data), [todayEpoch]);
  assert.deepEqual(failedDays, []);
  assert.match(attention, /буде опубліковано пізніше\.$/);
});

test('notices and update times use text nodes, ignoring hidden markup', () => {
  const hidden = `<script>Оновлено: 14 грудня 2026 23:59</script>
    <style>Приховано</style><!-- 15 грудня 2026 року -->
    <template><div>Інший текст</div></template>`;
  const fragment = `<div data-time="2 > 1">Час&nbsp;&amp; дата<br/>Зміни</div>
    <ul><li>Черга &#49;</li><li>Черга &#x32;</li></ul>`;
  const before = parseSnapshot(snapshot([today(body)]));
  const after = parseSnapshot(snapshot([today(hidden + body), tomorrow(hidden + fragment)]));
  assert.equal(after.attention, before.attention + '\nЧас & дата\nЗміни\nЧерга 1\nЧерга 2');
  assert.deepEqual(after.fact, before.fact);
  assert.deepEqual(after.preset, before.preset);
});

test('request dates follow the Kyiv calendar', () => {
  assert.deepEqual(poltava.requestDates(Date.parse('2026-12-31T22:30:00Z')), ['01-01-2027', '02-01-2027']);
});

test('a schedule published the day before uses the effective date', () => {
  const { fact } = parseSnapshot(snapshot([tomorrow(nextBody)]));
  assert.equal(String(fact.today), tomorrowEpoch);
  assert.equal(fact.update, '14.12.2026 14:51');
  assert.equal(Object.keys(fact.data[tomorrowEpoch]).length, 12);
});

const baseUrl = 'https://example.invalid/';

async function fetchDays({ proxyUrl, proxyEnabled, ...options }) {
  const http = createRegionalHttp({ source: baseUrl, proxyUrl, proxyEnabled });
  try {
    return await poltava.fetchDays({ ...options, baseUrl, request: http.request });
  } finally {
    await http.close();
  }
}

test('stalled requests and body reads are aborted independently', { timeout: 2000 }, async t => {
  const dates = ['14-12-2026', '15-12-2026'];
  const signals = new Set();
  t.mock.method(globalThis, 'fetch', async (endpoint, options) => {
    const { signal } = options;
    signals.add(signal);
    const { date_in: date } = JSON.parse(options.body.get('seldate'));
    const stall = () => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    if (endpoint.pathname === poltava.ENDPOINTS.emergency) return stall();
    return { status: 200, text: date === dates[0] ? async () => body : stall };
  });
  const result = await fetchDays({ dates, timeoutMs: 30 });
  assert.equal(signals.size, 4);
  assert.deepEqual(result.days, [today(body), tomorrow('', 0)]);
  assert.deepEqual(result.unloading, [today('', 0), tomorrow('', 0)]);
  const { fact, failedDays } = parseSnapshot(poltava.buildSnapshot(result));
  assert.equal(Object.keys(fact.data[todayEpoch]).length, 12);
  assert.deepEqual(failedDays, [tomorrowEpoch]);
});

test('Poltava uses direct requests by default even with a configured proxy URL', async t => {
  const { request } = await import('playwright');
  const create = t.mock.method(request, 'newContext', async () => { throw new Error('unexpected proxy'); });
  const direct = t.mock.method(globalThis, 'fetch', async url => new Response(
    url.pathname === poltava.ENDPOINTS.schedule ? body : '[]',
  ));
  const result = await fetchDays({ dates: ['14-12-2026'], proxyUrl: 'http://proxy.invalid:8080/' });
  assert.equal(create.mock.callCount(), 0);
  assert.equal(direct.mock.callCount(), 2);
  assert.deepEqual(result.days, [today(body)]);
  assert.deepEqual(result.unloading, [today('[]')]);
});

test('regional proxy uses a separate client and preserves the schedule on partial failure', async t => {
  const { request } = await import('playwright');
  const dates = ['14-12-2026', '15-12-2026'];
  const proxyUrl = 'http://user:p%40ss@proxy.invalid:8080/';
  const direct = t.mock.method(globalThis, 'fetch', async () => { throw new Error('direct request'); });
  const dispose = t.mock.fn();
  const post = t.mock.fn(async (url, { form }) => {
    if (new URL(url).pathname === poltava.ENDPOINTS.emergency) throw new Error(proxyUrl);
    return { status: () => 200, text: async () => JSON.parse(form.seldate).date_in === dates[0] ? body : notice };
  });
  const create = t.mock.method(request, 'newContext', async () => ({ post, dispose }));
  const warn = t.mock.method(console, 'warn', () => {});
  const result = await fetchDays({ dates, proxyUrl, proxyEnabled: true, timeoutMs: 1500 });
  assert.equal(create.mock.callCount(), 1);
  assert.deepEqual(create.mock.calls[0].arguments[0].proxy, {
    server: 'http://proxy.invalid:8080', username: 'user', password: 'p@ss',
  });
  assert.equal(post.mock.callCount(), 4);
  for (const { arguments: [url, options] } of post.mock.calls) {
    assert.equal(new URL(url).origin, new URL(baseUrl).origin);
    assert.equal(options.headers.Referer, baseUrl);
    assert.equal(options.headers['X-Requested-With'], 'XMLHttpRequest');
    assert.equal(options.timeout, 1500);
    assert.equal(options.maxRedirects, 0);
  }
  assert.equal(dispose.mock.callCount(), 1);
  assert.equal(direct.mock.callCount(), 0);
  assert.deepEqual(result.days, [today(body), tomorrow(notice)]);
  assert.deepEqual(result.unloading, [today('', 0), tomorrow('', 0)]);
  assert.doesNotMatch(JSON.stringify(warn.mock.calls.map(call => call.arguments)), /proxy\.invalid|p%40ss|p@ss/);
});

test('malformed proxy configuration fails safely without logging credentials', async t => {
  const direct = t.mock.method(globalThis, 'fetch', async () => { throw new Error('direct request'); });
  const warn = t.mock.method(console, 'warn', () => {});
  const result = await fetchDays({ dates: ['14-12-2026'], proxyUrl: 'invalid-credential', proxyEnabled: true });
  assert.deepEqual(result.days, [today('', 0)]);
  assert.equal(direct.mock.callCount(), 0);
  assert.ok(warn.mock.callCount() > 0);
  assert.doesNotMatch(JSON.stringify(warn.mock.calls.map(call => call.arguments)), /invalid-credential/);
});
