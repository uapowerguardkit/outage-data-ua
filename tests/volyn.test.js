import assert from 'node:assert/strict';
import { test } from 'node:test';
import region from '../plugins/regions/volyn/index.js';
import { readGrid } from '../plugins/regions/volyn/grid.js';
import { makeParser } from '../plugins/regions/volyn/parse.js';
import * as schedule from '../scripts/lib/schedule.js';

const today = '2026-12-31';
const tomorrow = '2027-01-01';
const now = Date.parse(today + 'T19:00:00Z');
const epoch = Date.parse('2026-12-30T22:00:00Z') / 1000;
const archive = new URL('archive?lang=uk', import.meta.url).href;

function edition(id, date, timestamp) {
  return {
    id, dateGraph: date + 'T00:00:00+00:00',
    imageUrl: { contentUrl: '/' + id + '.png', uploadTimestamp: timestamp },
  };
}
const first = edition(1, today, '2026-12-30T18:30:00+00:00');
const current = edition(2, today, '2026-12-31T10:12:00+00:00');
const next = edition(3, tomorrow, '2026-12-31T18:43:00+00:00');

function fetchArchive(pages, images, total = pages.flat().length) {
  return region.fetch({
    url: archive,
    async request(path, options) {
      if (options?.encoding === 'base64') {
        assert.deepEqual(options, { encoding: 'base64', png: { width: 1750, height: 2250 } });
        const body = images(path);
        return { status: body ? 200 : 503, body };
      }
      assert.equal(options, undefined);
      const target = new URL(path);
      assert.equal(target.pathname, new URL(archive).pathname);
      assert.equal(target.searchParams.get('lang'), 'uk');
      assert.equal(target.searchParams.get('dateGraph[after]'), today);
      assert.equal(target.searchParams.get('dateGraph[before]'), tomorrow);
      const page = Number(target.searchParams.get('page'));
      const body = JSON.stringify({ 'hydra:member': pages[page - 1], 'hydra:totalItems': total });
      return { status: 200, body };
    },
  });
}

// Build colored test cells in memory. The production label reader is tested separately.
const light = Buffer.from('b9c8d7ff', 'hex');
const dark = Buffer.from('446e9bff', 'hex');
function table(outages = []) {
  const width = 1750;
  const height = 2250;
  const data = Buffer.alloc(width * height * 4, 255);
  function fill(x, y, w, h, color) {
    for (let i = 0; i < h; i++) {
      const start = ((y + i) * width + x) * 4;
      data.fill(color, start, start + w * 4);
    }
  }
  fill(539, 2091, 60, 60, light);
  fill(893, 2091, 60, 60, dark);
  for (let row = 0; row < 12; row++) {
    for (let slot = 0; slot < 48; slot++) {
      const x = 176 + 65 * (slot % 24);
      const y = (slot < 24 ? 420 : 1311) + 60 * row;
      fill(x, y, 62, 57, outages[row]?.includes(slot) ? dark : light);
    }
  }
  return { width, height, data };
}

test('region volyn selects the latest complete revisions across pages and the Kyiv year boundary', async t => {
  t.mock.method(Date, 'now', () => now);
  const paths = [];
  const { ok, html } = await fetchArchive([[next, first], [current]], path => {
    paths.push(path);
    return path === '/2.png' ? 'A' : 'B';
  });
  assert.equal(ok, true);
  assert.deepEqual(paths.sort(), ['/2.png', '/3.png']);
  assert.deepEqual(JSON.parse(html), {
    [today]: { uploaded: Date.parse(current.imageUrl.uploadTimestamp), png: 'A' },
    [tomorrow]: { uploaded: Date.parse(next.imageUrl.uploadTimestamp), png: 'B' },
  });
  const dates = [];
  const rows = [];
  rows[0] = [0, 3, 23, 24];
  rows[11] = [46, 47];
  const parse = makeParser((image, date) => dates.push(date));
  const { fact, failedDays } = parse(html, { ...schedule, decodePng: key => table(key === 'A' ? rows : []) }, now);
  assert.deepEqual(dates, [today, tomorrow]);
  assert.deepEqual(failedDays, []);
  assert.equal(fact.today, epoch);
  assert.equal(fact.update, '31.12.2026 20:43');
  const groups = fact.data[epoch];
  assert.equal(Object.keys(groups).length, 12);
  assert.equal(groups['GPV1.1'][1], 'first');
  assert.equal(groups['GPV1.1'][2], 'second');
  assert.equal(groups['GPV1.1'][12], 'second');
  assert.equal(groups['GPV1.1'][13], 'first');
  assert.equal(groups['GPV6.2'][24], 'no');
  assert.deepEqual(Object.values(fact.data[epoch + 86400]['GPV1.1']), Array(24).fill('yes'));
});

test('region volyn accepts equivalent UTC timestamps with or without zero milliseconds', async t => {
  t.mock.method(Date, 'now', () => now);
  const image = () => 'A';
  const baseline = await fetchArchive([[current]], image);
  for (const suffix of ['Z', '.000Z', '.000+00:00']) {
    const row = edition(2, today, today + 'T10:12:00' + suffix);
    row.dateGraph = today + 'T00:00:00' + suffix;
    assert.deepEqual(await fetchArchive([[row]], image), baseline);
  }
  await assert.rejects(fetchArchive([[{ ...current, dateGraph: today + 'T00:00:00.001Z' }]], image), /date/);
  await assert.rejects(fetchArchive([[edition(2, today, '2026-12-30T24:00:00.000Z')]], image), /revision/);
});

test('region volyn rejects incomplete archives, stale dates, mixed revisions and unsafe paths', async t => {
  t.mock.method(Date, 'now', () => now);
  let downloads = 0;
  const image = () => { downloads++; return 'image'; };
  for (const rows of [
    [], [next], [first, first], [first, { ...current, id: 1 }], [current, { ...first, id: 4 }],
    [first, { ...current, dateGraph: '2026-12-30T00:00:00Z' }],
    [first, edition(2, today, '2026-12-28T20:00:00Z')], [first, edition(2, today, 'invalid')],
    [first, { ...current, imageUrl: null }],
    ...['//elsewhere/file.png', '/file.jpeg', '/file.png?raw', '/\\elsewhere/file.png'].map(contentUrl =>
      [{ ...current, imageUrl: { ...current.imageUrl, contentUrl } }]),
  ]) {
    await assert.rejects(fetchArchive([rows], image));
  }
  await assert.rejects(fetchArchive([[first], [current]], image, 3), /Incomplete/);
  await assert.rejects(region.fetch({ url: archive, request: async () => ({ status: 503 }) }), /request failed/);
  await assert.rejects(region.fetch({ url: archive, request: async () => ({ status: 200, body: '<html>' }) }), /Invalid/);
  assert.equal(downloads, 0);
  await assert.rejects(fetchArchive([[first, current]], () => null), /image request failed/);
  const failure = new Error('No more image attempts');
  await assert.rejects(fetchArchive([[current]], () => { throw failure; }), error => error === failure);
});

test('region volyn distinguishes unpublished tomorrow from an unsuccessful request or unreadable revision', async t => {
  t.mock.method(Date, 'now', () => now);
  const valid = table();
  const parser = makeParser((image, date) => {
    if (date !== today) throw new Error('Unexpected printed date');
  });
  const parse = html => parser(html, { ...schedule, decodePng: () => valid }, now);
  const unavailable = await fetchArchive([[current]], () => 'A');
  const baseline = parse(unavailable.html);
  assert.deepEqual(baseline.failedDays, []);
  assert.equal(baseline.fact.update, '31.12.2026 12:12');
  const broken = await fetchArchive([[current, next]], path => path === '/2.png' ? 'A' : null);
  const ambiguous = await fetchArchive([[current, next, next]], () => 'A');
  const outOfOrder = await fetchArchive([[current, { ...next, id: 1 }]], () => 'A');
  const misdated = await fetchArchive([[current, next]], () => 'A');
  assert.equal(JSON.parse(outOfOrder.html)[tomorrow], null);
  for (const { html } of [broken, ambiguous, outOfOrder, misdated]) {
    const parsed = parse(html);
    assert.deepEqual(parsed.failedDays, [String(epoch + 86400)]);
    assert.deepEqual(parsed.fact, baseline.fact);
  }
  assert.throws(() => parser(unavailable.html, schedule, now), /image/);
  assert.throws(() => parser(unavailable.html, schedule, now + 86400000), /snapshot date/);
  assert.throws(() => parse(JSON.stringify({ [today]: { uploaded: now + 1, png: 'A' } })), /revision/);
});

test('region volyn checks legend, white borders, dimensions and every pixel in a cell', () => {
  const image = table();
  assert.throws(() => readGrid({ ...image, height: image.height - 1 }), /size/);
  for (const [x, y] of [[540, 2115], [900, 2120], [174, 420], [200, 478], [176, 420], [1729, 2026]]) {
    const offset = 4 * (y * image.width + x);
    image.data[offset] ^= 255;
    assert.throws(() => readGrid(image), /color|grid/);
    image.data[offset] ^= 255;
  }
  assert.throws(() => region.parse(JSON.stringify({ [today]: { uploaded: now, png: 'A' } }),
    { ...schedule, decodePng: () => image }, now));
});
