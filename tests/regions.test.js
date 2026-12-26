import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import cherkasy from '../plugins/regions/cherkasy/index.js';
import kyiv from '../plugins/regions/kyiv/index.js';
import kyivRegion from '../plugins/regions/kyiv-region/index.js';
import dnipro from '../plugins/regions/dnipro/index.js';
import odesa from '../plugins/regions/odesa/index.js';
import poltava from '../plugins/regions/poltava/index.js';
import { createRegionalHttp } from '../scripts/lib/regional-http.js';
import { getRegion, plugins } from '../scripts/lib/regions.js';
import * as schedule from '../scripts/lib/schedule.js';
import { expectedImages } from '../scripts/lib/render-state.js';

const today = Date.parse('2026-12-13T22:00:00Z') / 1000;

function registered(id, plugin) {
  const region = getRegion(id);
  // A missing registration can otherwise pass through the compatibility fallback.
  assert.equal(region, plugin);
  assert.equal(region.id, id);
  return region;
}

test('all regional entry points resolve to their registered plugins', async () => {
  for (const { id } of plugins) {
    const entry = await import('../plugins/regions/' + id + '/index.js');
    registered(id, entry.default);
  }
});

const browserCases = [
  ['kyiv', kyiv, 'GPV45.1', 'gpv-45-1.png'],
  ['kyiv-region', kyivRegion, 'GPV1.2', 'gpv-1-2.png'],
  ['dnipro', dnipro, 'GPV1002.1', 'gpv-1002-1.png'],
  ['odesa', odesa, 'GPV6.2', 'gpv-6-2.png'],
];

for (const [id, plugin, group, image] of browserCases) {
  test(`region ${id} reads its browser snapshot and preserves ${group} through image planning`, async () => {
    const region = registered(id, plugin);
    assert.equal(region.browser, true);
    const url = `https://example.invalid/${id}`;
    const fact = { today, data: { [today]: { [group]: { 1: 'first' } } } };
    const preset = { data: { [group]: { 1: { 1: 'yes' } } } };
    const html = `<script>DisconSchedule.fact = ${JSON.stringify(fact)};
      DisconSchedule.preset = ${JSON.stringify(preset)};</script>`;
    const events = [];
    const context = {
      async newPage() {
        return {
          async goto(target) { events.push(target); },
          async waitForTimeout() {},
          async content() { return html; },
          async close() { events.push('closed'); },
        };
      },
    };

    const result = await region.fetch({ region: id, url, context, minBytes: 1 });
    assert.deepEqual(events, [url, 'closed']);
    assert.equal(result.ok, true);
    const parsed = region.parse(result.html, schedule);
    assert.deepEqual(parsed.fact, fact);
    assert.deepEqual(parsed.preset, preset);
    assert.ok(expectedImages({ regionId: id, ...parsed }).includes(image));
  });
}

test('region poltava fetches two dates without a browser and plans groups without a weekly schedule', async t => {
  const region = registered('poltava', poltava);
  assert.ok(!region.browser);
  assert.equal(region.usesProxy, true);
  const body = await readFile(new URL('fixtures/poltava-14-12-2026.html', import.meta.url), 'utf8');
  t.mock.method(Date, 'now', () => Date.parse('2026-12-14T12:00:00Z'));
  const dates = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { date_in: date } = JSON.parse(options.body.get('seldate'));
    dates.push(date);
    const text = url.pathname.endsWith('/unloading-info.php') ? '[]' : date === '14-12-2026' ? body : '';
    return { status: 200, text: async () => text };
  });

  const url = 'https://example.invalid/';
  const http = createRegionalHttp({ source: url });
  t.after(() => http.close());
  const request = t.mock.fn(http.request);
  const result = await region.fetch({ region: 'poltava', url, request });
  assert.equal(result.ok, true);
  assert.equal(request.mock.callCount(), 4);
  assert.deepEqual(dates.sort(), ['14-12-2026', '14-12-2026', '15-12-2026', '15-12-2026']);
  for (const { arguments: [, options] } of request.mock.calls) {
    assert.equal(options.method, 'POST');
    assert.equal(options.route, 'proxy');
    assert.equal(options.timeoutMs, 12_000);
  }
  const parsed = region.parse(result.html, schedule);
  assert.deepEqual(Object.keys(parsed.fact.data), [String(today)]);
  assert.equal(Object.keys(parsed.fact.data[today]).length, 12);
  assert.deepEqual(parsed.preset.data['GPV1.1'][1], {});
  const files = expectedImages({ regionId: 'poltava', ...parsed });
  assert.ok(files.includes('gpv-1-1-week.png'));
  assert.ok(files.includes('gpv-6-2-emergency-diff.png'));
});

test('region cherkasy maps 12 interval rows to the public PNG plan', () => {
  const plugin = registered('cherkasy', cherkasy);
  assert.ok(!plugin.browser);
  assert.ok(!plugin.usesProxy);
  const dates = ['2026-12-21', '2026-12-22'];
  const groups = Array.from({ length: 12 }, (_, n) => `${1 + Math.floor(n / 2)}.${1 + n % 2}`);
  const rows = groups.map(group => `${group} 09:30 - 12:00`);
  const articles = [{ title: 'Розклад (ГПВ) на 21 грудня', date: dates[0], updated: '20.12.2026 20:16', rows }];
  const parsed = plugin.parse(JSON.stringify({ dates, articles }), schedule);
  assert.equal(parsed.fact.data[parsed.fact.today]['GPV1.1'][10], 'second');
  const files = expectedImages({ regionId: plugin.id, ...parsed });
  assert.deepEqual(files.filter(name => /^gpv-\d+-\d+\.png$/.test(name)),
    groups.map(group => `gpv-${group.replace('.', '-')}.png`));
});
