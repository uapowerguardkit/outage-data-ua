import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { createBrowser, startStaticServer } from '../../scripts/lib/renderer.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { preset } = JSON.parse(await readFile(new URL('../fixtures/kyiv-midnight.json', import.meta.url)));
const group = 'GPV2.1';
const today = Date.parse('2026-12-21T00:00:00+02:00') / 1000;
const allOn = () => Object.fromEntries(Array.from({ length: 24 }, (_, i) => [i + 1, 'yes']));
const fact = schedule => ({ today, data: { [today]: { [group]: schedule } } });
let browser, server, baseURL;

before(async () => {
  ({ server, baseURL } = await startStaticServer(root));
  browser = await createBrowser();
});
after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function openCard(t, schedule, day = 'today', key = group) {
  const page = await browser.newPage({ locale: 'en-US', timezoneId: 'America/Los_Angeles' });
  const failures = [];
  page.on('pageerror', e => failures.push(e.message));
  page.on('response', response => { if (!response.ok()) failures.push(response.url()); });
  t.after(async () => {
    await page.close();
    assert.deepEqual(failures, []);
  });
  await page.addInitScript(({ data, key }) => {
    window.__SCHEDULE__ = data;
    window.__GPV_KEY__ = key;
  }, {
    data: {
      regionAffiliation: 'Київська обл. · Стороння назва',
      preset: { ...preset, data: { [group]: {} }, sch_names: { [group]: 'Інший підпис' } },
      fact: schedule,
    },
    key,
  });
  await page.goto(baseURL + '/plugins/renderers/bubbles/template.html?day=' + day);
  await page.waitForSelector('#bubbles[data-schedule-ready="true"]', { timeout: 3000 });
  await page.evaluate(() => document.fonts.ready);
  return page;
}

test('bubbles renders a 6 × 4 card with exact half-hour boundaries, region and daily total', async t => {
  const schedule = allOn();
  for (const hour of [9, 10, 11, 12, 13, 20, 21, 22]) schedule[hour + 1] = 'no';
  schedule[15] = 'first';
  schedule[20] = 'second';
  const page = await openCard(t, fact(schedule));
  assert.equal(await page.innerText('#region'), 'Київська обл.');
  assert.equal(await page.innerText('h1'), 'Черга 2.1');
  assert.equal(await page.innerText('#date'), 'пн, 21 грудня');
  assert.equal(await page.innerText('#duration'), 'без світла 9 год');
  assert.doesNotMatch(await page.innerText('body'), /Стороння|Інший|@/);
  assert.equal(await page.locator('a, img, header svg, .schedule-diff').count(), 0);
  assert.ok(await page.evaluate(() => document.fonts.check('800 26px "Onest Variable"', 'Черга 2.1')));
  const times = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0') + ':00');
  assert.deepEqual(await page.locator('.hour time').allTextContents(), times);

  const png = PNG.sync.read(await page.locator('.container').screenshot());
  assert.deepEqual([png.width, png.height], [960, 476]);
  function pixel(x, y) {
    const i = (y * png.width + x) * 4;
    return png.data.toString('hex', i, i + 3);
  }
  // Sample the fill above the text on each side of every hour.
  const green = '2fb574', red = 'd4626b';
  for (let hour = 0; hour < 24; hour++) {
    const x = 44 + Math.round((hour % 6) * 880 / 6);
    const y = 148 + Math.floor(hour / 6) * 64 + 6;
    const left = (hour >= 9 && hour <= 14) || (hour >= 20 && hour <= 22);
    const right = (hour >= 9 && hour <= 13) || (hour >= 19 && hour <= 22);
    assert.equal(pixel(x + 45, y), left ? red : green, times[hour]);
    assert.equal(pixel(x + 95, y), right ? red : green, times[hour]);
  }
});

test('bubbles resolves tomorrow across the short Kyiv day and sums odd halves', async t => {
  const today = Date.parse('2026-03-29T00:00:00+02:00') / 1000;
  const tomorrow = today + 23 * 3600;
  const page = await openCard(t, {
    today, data: {
      [today]: { [group]: allOn() },
      [tomorrow]: { [group]: { ...allOn(), 1: 'no', 24: 'second' } },
    },
  }, 'tomorrow');
  assert.equal(await page.innerText('#date'), 'пн, 30 березня');
  assert.equal(await page.innerText('#duration'), 'без світла 1 год 30 хв');
});

test('bubbles distinguishes a missing day or group, partial data and confirmed power', async t => {
  const input = fact(allOn());
  const tomorrow = await openCard(t, input, 'tomorrow');
  assert.equal(await tomorrow.innerText('#date'), 'вт, 22 грудня');
  const missing = await openCard(t, input, 'today', 'GPV1001.2');
  assert.equal(await missing.innerText('h1'), 'Черга 1001.2');
  for (const page of [tomorrow, missing]) {
    assert.equal(await page.innerText('#duration'), 'Дані розкладу відсутні');
    assert.equal(await page.locator('.hour.unknown').count(), 24);
    assert.ok(await page.isVisible('footer .unknown'));
  }
  const partial = await openCard(t, fact({ 1: 'no', 2: 'unsupported' }));
  assert.equal(await partial.innerText('#duration'), 'Неповні дані розкладу');
  assert.equal(await partial.locator('.hour.unknown').count(), 23);
  const powered = await openCard(t, input);
  assert.equal(await powered.innerText('#duration'), 'без світла 0 год');
  assert.equal(await powered.locator('.hour.on').count(), 24);
});

test('bubbles keeps possible outages separate from confirmed half-hours', async t => {
  const page = await openCard(t, fact({ ...allOn(), 1: 'maybe', 2: 'mfirst', 3: 'msecond', 4: 'first' }));
  assert.equal(await page.innerText('#duration'), 'без світла від 30 хв');
  assert.ok(await page.isVisible('footer .possible'));
  assert.equal(await page.locator('.hour.possible').count(), 2);
  assert.ok(await page.isHidden('footer .unknown'));
});
