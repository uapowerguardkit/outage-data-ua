import assert from 'node:assert/strict';
import { sameRendering } from './compare-png.js';
import { test, before, after } from 'node:test';
import { mkdir, mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer, createBrowser, renderPage } from '../../scripts/lib/renderer.js';
import { diff as diffPlugin, prepareDiff } from '../../plugins/renderers/diff/index.js';
import { renderPlan } from '../../scripts/lib/render-plan.js';
import { compareSchedules } from '../../scripts/lib/schedule-diff.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const incident = JSON.parse(await readFile(new URL('../fixtures/kyiv-midnight.json', import.meta.url), 'utf8'));
const gpv = 'GPV45.1';
const today = incident.fact.today;
const allYes = () => Object.fromEntries(Array.from({ length: 24 }, (_, i) => [String(i + 1), 'yes']));
const withSchedule = schedule => ({ ...incident, fact: { ...incident.fact, data: { [today]: { [gpv]: schedule } } } });
let browser, server, baseURL;

before(async () => {
  ({ server, baseURL } = await startStaticServer(root));
  browser = await createBrowser();
});
after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function view(template, data, check, day = 'today', diff) {
  // Date rendering must be independent of the host/browser timezone.
  const context = await browser.newContext({ locale: 'en-US', timezoneId: 'America/Los_Angeles' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.addInitScript(({ data, gpv, diff }) => {
      window.__SCHEDULE__ = data;
      window.__GPV_KEY__ = gpv;
      window.__SCHEDULE_DIFF__ = diff;
    }, { data, gpv, diff });
    if (diff) await page.addInitScript({ path: path.join(root, 'plugins/renderers/diff/draw.js') });
    await page.goto(`${baseURL}/plugins/renderers/${template}/template.html?day=${day}`);
    if (diff) await page.addStyleTag({ path: path.join(root, 'plugins/renderers/diff/draw.css') });
    const selector = template === 'summary' ? '.summary-card' : template === 'groups' || template === 'week' ? '#matrix' : '#today';
    await page.waitForSelector(`${selector}[data-schedule-ready="true"]`, { timeout: 3000 });
    assert.deepEqual(errors, []);
    await check(page);
  } finally {
    await context.close();
  }
}

test('incident snapshot shows missing data and separates source and received timestamps', async () => {
  await view('emergency', incident, async page => {
    assert.equal(await page.locator('#today tbody tr th').first().textContent(), '30 жовтня');
    assert.equal(await page.locator('.schedule-missing').textContent(), 'Дані розкладу відсутні');
    assert.equal(await page.locator('#today tbody td').count(), 0);
    const timestamp = await page.locator('#lastUpdated').textContent();
    assert.match(timestamp, /Оновлення розкладу в джерелі: 28\.10\.2026 23:35/);
    assert.match(timestamp, /Дані отримано: 30\.10\.2026,? 00:01/);
  });
});

test('missing variants never imply uninterrupted power in emergency or summary', async t => {
  const variants = [[], {}, null, { [today]: {} }, { [today]: { [gpv]: {} } }, { [today]: { 'GPV46.1': allYes() } }, { [today - 86400]: { [gpv]: allYes() } }];
  for (const [i, data] of variants.entries()) {
    await t.test(`variant ${i + 1}`, async () => {
      const fixture = { ...incident, fact: { ...incident.fact, data } };
      await view('emergency', fixture, async page => {
        assert.equal(await page.locator('#today tbody tr').count(), 1);
        assert.equal(await page.locator('.schedule-missing').count(), 1);
      });
      await view('summary', fixture, async page => {
        assert.equal(await page.locator('.summary-status').textContent(), 'Дані розкладу відсутні');
        assert.equal(await page.locator('.badge-unknown').textContent(), '?');
        assert.equal(await page.locator('.badge-on, .badge-off').count(), 0);
      });
    });
  }
});

test('partial or invalid slots stay unknown rather than white or ON', async t => {
  for (const value of [undefined, 'invalid']) {
    await t.test(String(value), async () => {
      const schedule = allYes();
      if (value === undefined) delete schedule['12']; else schedule['12'] = value;
      await view('emergency', withSchedule(schedule), async page => {
        assert.equal(await page.locator('td.state-unknown').textContent(), '?');
        assert.equal(await page.locator('td.state-yes').count(), 23);
        assert.equal(await page.locator('.legend-unknown').count(), 1);
      });
      await view('summary', withSchedule(schedule), async page => {
        assert.equal(await page.locator('.summary-status').textContent(), 'Дані розкладу неповні');
        assert.equal(await page.locator('.badge-unknown').textContent(), '?');
      });
    });
  }
});

test('a missing or duplicate time column cannot hide an outage in the summary', async () => {
  for (const duplicate of [false, true]) {
    const fixture = withSchedule({ ...allYes(), 24: 'no' });
    const time_zone = { ...incident.preset.time_zone };
    if (duplicate) time_zone[24] = time_zone[23];
    else delete time_zone[24];
    fixture.preset = { ...incident.preset, time_zone };
    await view('summary', fixture, async page => {
      assert.equal(await page.textContent('.summary-status'), 'Дані розкладу неповні');
      assert.equal(await page.locator('.badge-on').count(), 0);
    });
  }
});

test('24 explicit yes slots still produce ON all day', async () => {
  await view('summary', withSchedule(allYes()), async page => {
    assert.equal(await page.locator('.badge-on').textContent(), 'ON');
    assert.equal(await page.locator('.summary-status').textContent(), 'світло буде весь день');
    assert.equal(await page.locator('.summary-intervals > div').count(), 0);
  });
});

test('all-groups matrix includes missing groups from a partially published day', async () => {
  const fixture = withSchedule(allYes());
  fixture.preset = { ...incident.preset, data: { ...incident.preset.data, 'GPV46.1': incident.preset.data[gpv] } };
  await view('groups', fixture, async page => {
    assert.equal(await page.locator('#matrix tbody tr').count(), 2);
    assert.equal(await page.locator('td.state-yes').count(), 24);
    assert.match(await page.locator('tr[data-schedule-status="missing"]').textContent(), /46\.1.*Дані розкладу відсутні/);
  });
});

test('known outage slots preserve icons and half-hour intervals', async () => {
  const schedule = { ...allYes(), '12': 'no', '13': 'first', '19': 'second', '22': 'mfirst', '24': 'msecond' };
  const fixture = withSchedule(schedule);
  await view('emergency', fixture, async page => {
    assert.equal(await page.locator('#today tbody td').count(), 24);
    assert.equal(await page.locator('#today tbody img').count(), 5);
    assert.equal(await page.locator('td.state-unknown').count(), 0);
  });
  await view('summary', fixture, async page => {
    assert.equal(await page.locator('.badge-off').textContent(), 'OFF');
    assert.deepEqual(await page.locator('.summary-intervals > div').allTextContents(), [
      'з 11:00 до 12:30', 'з 18:30 до 19:00', 'з 21:00 до 21:30', 'з 23:30 до 24:00',
    ]);
  });
});

test('confirmed outages alone keep one OFF section', async () => {
  await view('summary', withSchedule({ ...allYes(), 1: 'second', 2: 'no', 3: 'first' }), async page => {
    assert.deepEqual(await page.locator('.summary-status').allTextContents(), ['світло буде відсутнє']);
    assert.equal(await page.locator('.status-badge').textContent(), 'OFF');
    assert.deepEqual(await page.locator('.summary-intervals > div').allTextContents(), ['з 00:30 до 02:30']);
  });
});

test('summary keeps possible windows separate from adjacent confirmed outages', async () => {
  const schedule = { ...allYes(), 1: 'msecond', 2: 'maybe', 3: 'no', 4: 'mfirst', 23: 'second', 24: 'maybe' };
  await view('summary', withSchedule(schedule), async page => {
    assert.deepEqual(await page.locator('.summary-status').allTextContents(), ['світло буде відсутнє', 'можливі відключення']);
    assert.deepEqual(await page.locator('.badge-off + .summary-intervals > div').allTextContents(), [
      'з 02:00 до 03:00', 'з 22:30 до 23:00',
    ]);
    assert.deepEqual(await page.locator('.badge-possible + .summary-intervals > div').allTextContents(), [
      'з 00:30 до 02:00', 'з 03:00 до 03:30', 'з 23:00 до 24:00',
    ]);
  });
});

test('summary with only possible outages never claims confirmed power or an outage', async () => {
  const schedule = { ...allYes(), 1: 'maybe', 2: 'mfirst', 24: 'msecond' };
  await view('summary', withSchedule(schedule), async page => {
    assert.equal(await page.locator('.summary-status').textContent(), 'можливі відключення');
    assert.equal(await page.locator('.badge-on, .badge-off, .badge-unknown').count(), 0);
    assert.deepEqual(await page.locator('.badge-possible + .summary-intervals > div').allTextContents(), [
      'з 00:00 до 01:30', 'з 23:30 до 24:00',
    ]);
  });
});

test('tomorrow never falls back to today, yesterday, or a later available day', async () => {
  const fixture = withSchedule(allYes());
  fixture.fact.data[today - 86400] = { [gpv]: allYes() };
  fixture.fact.data[today + 2 * 86400] = { [gpv]: allYes() };
  await view('groups', fixture, async page => {
    assert.match(await page.locator('h1').textContent(), /31 жовтня/);
    assert.match(await page.locator('.schedule-missing').textContent(), /31 жовтня/);
    assert.equal(await page.locator('tbody td').count(), 0);
  }, 'tomorrow');
  await view('emergency', fixture, async page => {
    assert.equal(await page.locator('#today tbody tr').count(), 1);
    assert.equal(await page.locator('#today tbody tr th').first().textContent(), '30 жовтня');
  });
});

test('tomorrow follows Kyiv calendar across DST and year boundaries', async t => {
  for (const [from, to, label] of [
    ['2026-03-29T00:00:00+02:00', '2026-03-30T00:00:00+03:00', '30 березня'],
    ['2026-10-25T00:00:00+03:00', '2026-10-26T00:00:00+02:00', '26 жовтня'],
    ['2026-12-31T00:00:00+02:00', '2027-01-01T00:00:00+02:00', '1 січня'],
  ]) {
    await t.test(from, async () => {
      const epoch = Date.parse(from) / 1000;
      const next = Date.parse(to) / 1000;
      const fixture = { ...incident, fact: { ...incident.fact, today: epoch, data: { [next]: { [gpv]: allYes() } } } };
      await view('groups', fixture, async page => {
        assert.match(await page.locator('h1').textContent(), new RegExp(label));
        assert.equal(await page.locator('td.state-yes').count(), 24);
      }, 'tomorrow');
      await view('emergency', fixture, async page => {
        assert.equal(await page.locator('#today tbody tr').count(), 2);
        assert.equal(await page.locator('#today tbody tr:last-child th').textContent(), label);
      });
    });
  }
});

test('full and week templates report completed rendering', async () => {
  for (const template of ['full', 'week']) {
    await view(template, incident, async page => {
      assert.equal(await page.locator('#matrix[data-schedule-ready="true"]').count(), 1);
    });
  }
});

test('unavailable weekly schedule is reported instead of looking like power on', async () => {
  const week = Object.fromEntries(Object.keys(incident.preset.days).map(d => [d, {}]));
  const fixture = { ...incident, preset: { ...incident.preset, data: { [gpv]: week } } };
  for (const template of ['full', 'week']) {
    await view(template, fixture, async page => {
      assert.equal(await page.locator('#matrix tbody tr').count(), 7);
      assert.equal(await page.locator('#matrix .schedule-missing').count(), 7);
      assert.equal(await page.locator('#matrix tbody td').count(), 0);
    });
  }
});

test('original daily templates mark the correct halves and keep dates separate', async () => {
  const tomorrow = today + 86400;
  const data = (firstDay, nextDay) => ({ ...incident, lastUpdateStatus: { ok: true }, fact: {
    ...incident.fact, data: { [today]: { [gpv]: firstDay }, [tomorrow]: { [gpv]: nextDay } },
  } });
  const previous = data({ ...allYes(), 1: 'first' }, { ...allYes(), 2: 'no' });
  const current = data({ ...allYes(), 1: 'second' }, allYes());
  const diff = compareSchedules(previous, current);
  const assertLegend = async page => assert.deepEqual(await page.locator('.legend-schedule-change').allTextContents(), [
    '+Додано відключення', '−Відключення скасовано',
  ]);

  for (const template of ['full', 'emergency']) {
    await view(template, current, async page => {
      const [firstDay, nextDay] = await page.locator('#today tbody tr').all();
      const cell = firstDay.locator('td').first();
      const first = cell.locator('.change-removed[data-half="first"]');
      const second = cell.locator('.change-added[data-half="second"]');
      assert.equal(await first.textContent(), '−');
      assert.equal(await second.textContent(), '+');
      const left = await first.boundingBox();
      const right = await second.boundingBox();
      assert.equal(right.x, left.x + left.width);
      assert.equal(right.width, left.width);
      const cancelled = nextDay.locator('td').nth(1).locator('.change-removed[data-half="whole"]');
      assert.equal(await cancelled.textContent(), '−');
      assert.equal(await page.locator('#matrix .schedule-change').count(), 0);
      await assertLegend(page);
    }, 'today', diff);
  }

  await view('groups', current, async page => {
    assert.equal(await page.locator('.schedule-change').count(), 2);
    await assertLegend(page);
  }, 'today', diff);
  await view('groups', current, async page => {
    assert.equal(await page.locator('.schedule-change.change-removed[data-half="whole"]').count(), 1);
    assert.equal(await page.locator('.schedule-change.change-added').count(), 0);
  }, 'tomorrow', diff);
});

test('daily PNG pairs keep highlights in the diff file and reuse the plain PNG when empty', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-render-diff-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const jsonPath = path.join(dir, 'kyiv.json');
  await writeFile(jsonPath, JSON.stringify(withSchedule({ ...allYes(), 1: 'first' })));
  await mkdir(path.join(dir, 'schedule-diffs'));
  const diffFile = path.join(dir, 'schedule-diffs', 'kyiv.json');
  await writeFile(diffFile, JSON.stringify({ '2026-10-30': { [gpv]: { 0: 'added' } } }));
  async function render(template, name, { pair = false, ...options } = {}) {
    const outPath = path.join(dir, `${name}.png`);
    const diffOutPath = pair ? path.join(dir, `${name}-diff.png`) : undefined;
    await renderPage({ browser, baseURL, projectRoot: root, htmlPath: path.join(root, 'plugins/renderers', template, 'template.html'),
      jsonPath, outPath, variants: pair ? [{ file: path.basename(diffOutPath), prepare: prepareDiff }] : [], theme: 'light', deviceScaleFactor: 1, ...options });
    return pair ? Promise.all([readFile(outPath), readFile(diffOutPath)]) : readFile(outPath);
  }
  const [dailyPlain, dailyDiff] = await render('emergency', 'daily', { pair: true, gpvKey: gpv });
  assert.ok(!sameRendering(dailyDiff, dailyPlain), 'daily highlights should be visible');
  const explicit = await render('emergency', 'daily-explicit', { prepare: prepareDiff, gpvKey: gpv });
  assert.ok(sameRendering(explicit, dailyDiff), 'explicit highlights should match the diff PNG');
  const [groupsPlain, groupsDiff] = await render('groups', 'groups-today', { pair: true });
  assert.ok(!sameRendering(groupsDiff, groupsPlain), 'group highlights should be visible');
  const [tomorrowPlain, tomorrowDiff] = await render('groups', 'groups-tomorrow', { pair: true, dayArg: 'tomorrow' });
  assert.deepEqual(tomorrowDiff, tomorrowPlain);
  const summaryWith = await render('summary', 'summary-with', { prepare: prepareDiff, gpvKey: gpv });
  await rm(diffFile);
  const [emptyPlain, emptyDiff] = await render('emergency', 'daily-empty', { pair: true, gpvKey: gpv });
  assert.ok(sameRendering(emptyPlain, dailyPlain), 'plain PNG should ignore the diff file');
  assert.deepEqual(emptyDiff, emptyPlain);
  const summaryWithout = await render('summary', 'summary-without', { gpvKey: gpv });
  assert.ok(sameRendering(summaryWithout, summaryWith), 'summary should ignore the diff file');
});

test('PNG renderer accepts explicit empty states and rejects uninitialized summary markup', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-render-'));
  try {
    for (const template of ['emergency', 'full', 'groups', 'summary']) {
      const outPath = path.join(dir, template + '.png');
      const size = await renderPage({ browser, baseURL, projectRoot: root, htmlPath: path.join(root, 'plugins/renderers', template, 'template.html'),
        jsonPath: path.join(root, 'tests/fixtures/kyiv-midnight.json'), gpvKey: gpv, outPath, theme: 'light', deviceScaleFactor: 1 });
      assert.ok(size.width > 0 && size.height > 0);
      assert.ok((await stat(outPath)).size > 0);
    }
    const invalidPath = path.join(dir, 'invalid.json');
    await writeFile(invalidPath, JSON.stringify({ ...incident, preset: null }));
    await assert.rejects(renderPage({ browser, baseURL, projectRoot: root,
      htmlPath: path.join(root, 'plugins/renderers/summary/template.html'), jsonPath: invalidPath,
      gpvKey: gpv, outPath: path.join(dir, 'invalid.png'), theme: 'light', deviceScaleFactor: 1, timeoutMs: 200 }), /Timeout/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('renderer plugins can use their own markup and a diff without a known template name', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-render-card-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const jsonPath = path.join(dir, 'kyiv.json');
  await writeFile(jsonPath, JSON.stringify(incident));
  await mkdir(path.join(dir, 'schedule-diffs'));
  await writeFile(path.join(dir, 'schedule-diffs/kyiv.json'), JSON.stringify({ '2026-10-30': { [gpv]: { 0: 'added' } } }));

  const card = { id: 'card', plan: () => [{
    htmlPath: path.join(root, 'tests/fixtures/render-card.html'), file: 'card.png',
    gpvKey: gpv, readySelectors: ['#card'], containerSelector: 'main',
  }] };
  const [{ file, ...options }] = renderPlan(incident, [card], [diffPlugin({ targets: ['card'] })]).jobs;
  const outPath = path.join(dir, file);
  const diffOutPath = path.join(dir, options.variants[0].file);
  const size = await renderPage({
    ...options, browser, baseURL, projectRoot: root, jsonPath, outPath, theme: 'light', deviceScaleFactor: 1,
  });
  assert.deepEqual(size, { width: 80, height: 40 });
  assert.ok(!sameRendering(await readFile(outPath), await readFile(diffOutPath)));
});
