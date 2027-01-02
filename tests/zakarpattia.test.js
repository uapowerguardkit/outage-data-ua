import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PNG } from 'pngjs';
import region from '../plugins/regions/zakarpattia/index.js';
import { labelFingerprint } from '../plugins/regions/zakarpattia/labels.js';
import { makeParser } from '../plugins/regions/zakarpattia/parse.js';
import * as schedule from '../scripts/lib/schedule.js';

const now = Date.parse('2026-04-12T14:00:00Z');
const today = Date.parse('2026-04-11T21:00:00Z') / 1000;
const tomorrow = String(today + 86400);
const black = 0x000000ff;
const white = 0xffffffff;

function paint(image, x, y, width, height, color) {
  for (let i = y; i < y + height; i++) {
    for (let j = x; j < x + width; j++) image.data.writeUInt32BE(color, 4 * (image.width * i + j));
  }
}

// Synthetic symbols use the row of a single stroke as the digit's value.
function table(date = '12042026') {
  const image = { width: 2020, height: 530, data: Buffer.alloc(2020 * 530 * 4, 255) };
  const grid = Array.from({ length: 25 }, (_, i) => 202 + Math.round(i * 1806 / 24));
  for (let d = 0; d < 10; d++) paint(image, grid[d] + 11 + d, 92, 1, 7, black);
  [1316, 1325, 1338, 1347, 1360, 1369, 1378, 1387].forEach((x, i) =>
    paint(image, x + 1, 24 + Number(date[i]), 7, 1, black));
  for (let row = 0; row < 12; row++) {
    const group = Math.floor(row / 2);
    const top = 127 + 66 * group + (row % 2) * 30;
    const color = 0x10ff00ff + 0x18000000 * group;
    paint(image, 12, top, 183, 28, color);
    paint(image, 145 + row, top + 5, 2, 10, black);
    paint(image, 202, top - 2, 1808, 2, black);
    paint(image, 202, top + 28, 1808, 2, black);
    for (const x of grid) paint(image, x, top, 2, 28, black);
    if (row === 0) paint(image, 204, top, 36, 28, color);
    if (row === 11) paint(image, 1971, top, 37, 28, color);
  }
  return image;
}

const fixtureLabels = labelFingerprint(table());
const parse = makeParser(image => assert.equal(labelFingerprint(image), fixtureLabels));
const encoded = image => PNG.sync.write(image).toString('base64');
const entry = png => ({ revised: '2026-04-12', png });

test('region zakarpattia checks the printed date before mapping both halves of all twelve queues', () => {
  const snapshot = JSON.stringify({ today: entry(encoded(table())), tomorrow: entry(encoded(table('13042026'))) });
  assert.throws(() => region.parse(snapshot, schedule, now), /labels/);
  const { fact, failedDays } = parse(snapshot, schedule, now);
  assert.deepEqual(failedDays, []);
  assert.deepEqual(Object.keys(fact.data), [String(today), tomorrow]);
  for (const day of Object.values(fact.data)) {
    assert.equal(Object.keys(day).length, 12);
    assert.equal(day['GPV1.1'][1], 'first');
    assert.equal(day['GPV6.2'][24], 'second');
    assert.deepEqual(Object.values(day['GPV3.1']), Array(24).fill('yes'));
  }
});

test('region zakarpattia rejects changed labels, unreadable dates, bad borders, unknown colors and partial cells', () => {
  const snapshot = JSON.stringify({ today: entry('synthetic') });
  for (const [x, y, fill] of [
    [145, 132, white], [236, 77, black], [1319, 25, white], [204, 126, white],
    [277, 130, white], [110, 130, white], [236, 134, white], [206, 200, 0x551122ff],
  ]) {
    const image = table();
    paint(image, x, y, 1, 1, fill);
    assert.throws(() => parse(snapshot, { ...schedule, decodePng: () => image }, now));
  }
  const blank = table();
  paint(blank, 204, 127, 36, 28, white);
  paint(blank, 1971, 487, 37, 28, white);
  assert.throws(() => parse(snapshot, { ...schedule, decodePng: () => blank }, now), /Unconfirmed/);
});

test('region zakarpattia distinguishes stale, missing and unreadable schedules', () => {
  const todayImage = entry(encoded(table()));
  const read = feed => parse(JSON.stringify(feed), schedule, now);
  assert.throws(() => read({ today: { ...todayImage, revised: '2026-04-10' } }), /revision/);
  assert.throws(() => read({ today: entry(encoded(table('11042026'))) }), /image date/);
  assert.deepEqual(read({ today: todayImage }).failedDays, []);
  for (const pending of [null, todayImage, entry('broken')]) {
    const result = read({ today: todayImage, tomorrow: pending });
    assert.deepEqual(result.failedDays, [tomorrow]);
    assert.deepEqual(Object.keys(result.fact.data), [String(today)]);
  }
});

test('region zakarpattia requests only the selected image paths and omits metadata from the snapshot', async () => {
  const url = 'https://example.invalid/index';
  const current = { option_key: 'pw_gpv_image_today', value: '/media/2026/04/day.png', date: '2026-04-12T08:00:00Z' };
  const next = { ...current, option_key: 'pw_gpv_image_tomorrow', value: '/media/2026/04/next.png' };
  const calls = [];
  async function fetch(entries) {
    const request = async (path, options) => {
      if (!options) {
        assert.deepEqual(new URL(path).searchParams.getAll('option_key[]'), [current.option_key, next.option_key]);
        return { status: 200, body: JSON.stringify({ 'hydra:member': entries }) };
      }
      calls.push([path, options]);
      return { status: 200, body: 'synthetic' };
    };
    const { html } = await region.fetch({ url, request });
    return JSON.parse(html);
  }
  assert.deepEqual(await fetch([next, current]), { today: entry('synthetic'), tomorrow: entry('synthetic') });
  const options = { encoding: 'base64', png: { width: 2020, height: 530 } };
  assert.deepEqual(calls, [[current.value, options], [next.value, options]]);
  calls.length = 0;
  const pending = await fetch([{ ...current, value: '' }, { ...next, value: '' }]);
  const { fact, preset } = parse(JSON.stringify(pending), schedule, now);
  assert.deepEqual(fact.data, {});
  assert.equal(Object.keys(preset.data).length, 12);
  assert.equal(calls.length, 0);
  await assert.rejects(fetch([]), /Missing/);
  assert.deepEqual(await fetch([current, { ...next, value: '' }]), { today: entry('synthetic') });
  assert.deepEqual(await fetch([current, { ...next, value: '//example.invalid/x.png' }]), {
    today: entry('synthetic'), tomorrow: null,
  });
  assert.equal(calls.length, 2);
  await assert.rejects(fetch([current, current]), /duplicate/);
  await assert.rejects(fetch([{ ...current, value: '/media/2026/04/../x.png' }]), /path/);
});
