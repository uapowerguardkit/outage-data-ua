import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PNG } from 'pngjs';
import region from '../plugins/regions/sumy/index.js';
import * as schedule from '../scripts/lib/schedule.js';

const today = '2026-02-01';
const tomorrow = '2026-02-02';
const now = Date.parse('2026-02-01T13:00:00Z');
const url = 'https://example.invalid/list';

// Synthetic digits with three levels of ink and no actual announcement pixels.
const shapes = {
  0: '06660630369000990009900096303606660',
  1: '03699663690006900069000690006900069',
  2: '36963000660003600360066006300099999',
  3: '66993000660006306993000390003669963',
  4: '00390009900639036090666669999900090',
  5: '69996630006633066696000390006969963',
  6: '03993660006363096366900096303906963',
};

function sample({ tall = false, width = tall ? 782 : 780, first = '00:30-02:00', duration = '1___.30__.', omit = -1,
  second = false, fragment = false, date = '01.02.2026', damaged = false } = {}) {
  const png = new PNG({ width, height: tall ? 1870 : 1862 });
  const rect = (x, y, w, h, color) => {
    for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
      png.data.writeUInt32BE(color, 4 * ((y + i) * width + x + j));
    }
  };
  png.data.fill(Buffer.from([0, 0, 80, 255]));
  function line(x, y, size, text, color) {
    for (const char of text) {
      const width = Math.floor(size * (char === '1' ? 0.42 : 0.65));
      if (shapes[char]) {
        for (let i = 0; i < size; i++) for (let j = 0; j < width; j++) {
          const level = Number(shapes[char][5 * Math.floor(i * 7 / size) + Math.floor(j * 5 / width)]);
          if ((j + i) % 3 < level / 3) rect(x + j, y + i, 1, 1, color);
        }
      } else {
        const [w, h] = { '.': [4, 4], ':': [4, 18], '-': [8, 4], _: [9, 14] }[char];
        rect(x, y, w, h, color);
      }
      x += width + 4;
    }
  }
  line(341, 72, 38, date, 0xffffffff);
  for (let row = 0; row < 12; row++) {
    const y = tall ? 236 + row * 131 : Math.round(235 + row * 130.32);
    const x = tall ? 203 : 201;
    line(73, y + 12, 36, Math.floor(row / 2 + 1) + '.' + (row % 2 + 1), 0xffffffff);
    if (row === omit) continue;
    rect(x, y, 240, 110, row % 2 ? 0xfff9cdff : 0xf1f1f1ff);
    line(x + 20, y + 20, 23, first, 255);
    line(x + 20, y + 65, 19, duration, 255);
    if (second) {
      rect(x + 272, y, 240, 110, row % 2 ? 0xfff9cdff : 0xf1f1f1ff);
      line(x + 292, y + 20, 23, '23:00-00:00', 255);
      line(x + 292, y + 65, 19, '1___.00__.', 255);
    }
    if (fragment && !row) rect(x + 278, y + 5, 2, 2, 0xf1f1f1ff);
    if (damaged && !row) rect(x + 20, y + 20, 14, 23, 255);
  }
  return PNG.sync.write(png).toString('base64');
}

const record = image => ({ published: now, image });
const parse = img => region.parse(JSON.stringify({ [today]: record(img) }), schedule, now);

test('region sumy validates all twelve rows in the single-column layout', () => {
  const { fact } = parse(sample({ width: 652 }));
  assert.deepEqual(fact.data, parse(sample()).fact.data);
  assert.throws(() => parse(sample({ width: 652, omit: 11 })), /Missing queue intervals/);
  assert.throws(() => parse(sample({ width: 652, duration: '2___.30__.' })), /Inconsistent outage duration/);
  assert.throws(() => parse(sample({ width: 652, tall: true })), /Unsupported schedule layout/);
});

test('region sumy validates dates, queue labels and printed durations in both multi-column layouts', () => {
  for (const tall of [false, true]) {
    const { fact, preset } = parse(sample({ tall }));
    assert.equal(Object.keys(fact.data[fact.today]).length, 12);
    assert.equal(fact.data[fact.today]['GPV1.1'][1], 'second');
    assert.equal(fact.data[fact.today]['GPV6.2'][2], 'no');
    assert.equal(fact.data[fact.today]['GPV6.2'][3], 'yes');
    assert.deepEqual(preset.data['GPV6.2'][1], {});
  }
});

test('region sumy rejects missing blocks, unreadable digits, wrong days and inconsistent durations', () => {
  for (const options of [
    { omit: 5 }, { date: '02.02.2026' }, { duration: '2___.30__.' }, { damaged: true }, { fragment: true },
    { first: '00:60-02:00', duration: '1___.00__.' }, { first: '01:00-02:00', duration: '0___.60__.' },
  ]) {
    assert.throws(() => parse(sample(options)));
  }
});

function post(id, hour, filename = 'table.png') {
  return {
    id, categories: [{ name: 'ГПВ' }], title: 'Розклад на 01-02-2026', date: today,
    createdAt: today + 'T' + hour + ':00:00Z',
    content: { content: '<img src="/' + filename + '">' },
  };
}

function page(data, currentPage = 1, totalPages = 1) {
  const frame = JSON.stringify({ newsItems: { data, totalPages }, currentPage, currentYear: '' });
  return '<script>self.__next_f.push(' + JSON.stringify([1, frame]) + ')</script>';
}

test('region sumy selects the latest revision before fetching a single PNG', async () => {
  assert.equal(region.usesProxy, true);
  const image = sample({ second: true });
  const calls = [];
  const { html } = await region.fetch({ url, request: async (target, options) => {
    calls.push(target);
    assert.equal(options.fallback, 'proxy');
    assert.equal(options.route, undefined);
    if (target.startsWith(url)) assert.equal(options.png, undefined);
    if (target === url) return { status: 200, body: page([post(1, '09', 'old.png')], 1, 2) };
    if (target === url + '?page=2') return { status: 200, body: page([post(2, '11')], 2, 2) };
    assert.equal(options.encoding, 'base64');
    assert.deepEqual(options.png, [
      ...[652, 780, 1052, 1324, 1596, 1868].map(width => ({ width, height: 1862 })),
      ...[782, 1054, 1326, 1598, 1870].map(width => ({ width, height: 1870 })),
    ]);
    return { status: 200, body: image };
  } }, now);
  assert.deepEqual(calls, [url, url + '?page=2', new URL('/table.png', url).href]);
  const { fact } = region.parse(html, schedule, now);
  assert.equal(fact.update, '01.02.2026 13:00');
  assert.equal(fact.data[fact.today]['GPV1.1'][24], 'no');
});

test('region sumy never falls back to older news when the latest edition is ambiguous', async () => {
  for (const latest of [
    post(2, '11', 'change.jpg'), post(2, '09'), post(2, '11', '/other.invalid/notice.png'),
    { ...post(2, '11'), createdAt: today + 'T11:00:00' },
    { ...post(2, '11'), content: { content: '<img data-src="/pending.png" src="/old.png">' } },
    { ...post(2, '11'), content: { content: '<img src="/pending.png" src="/old.png">' } },
  ]) {
    let calls = 0;
    await assert.rejects(region.fetch({ url, request: async () => {
      calls++;
      return { status: 200, body: page([post(1, '09'), latest]) };
    } }, now));
    assert.equal(calls, 1);
  }
});

test('region sumy verifies UTF-8 article blocks and links tomorrow to its own date', async () => {
  const current = post(1, '10');
  const next = { ...post(2, '12'), date: tomorrow, title: 'Оновлення', content: { content: '$a1' } };
  const article = '<p>Розклад на 02.02.2026</p><img src="/pending.png">';
  const frame = JSON.stringify({ newsItems: { data: [next, current], totalPages: 1 }, currentPage: 1, currentYear: '' });
  const embedded = length => {
    const stream = 'a1:T' + length.toString(16) + ',' + article + frame;
    return '<script>self.__next_f.push(' + JSON.stringify([1, stream]) + ')</script>';
  };
  const responses = new Map([
    [url, embedded(Buffer.byteLength(article))],
    [new URL('/table.png', url).href, sample()],
    [new URL('/pending.png', url).href, sample({ date: '02.02.2026' })],
  ]);
  const request = async target => ({ status: 200, body: responses.get(target) });
  const { html } = await region.fetch({ url, request }, now);
  const { fact } = region.parse(html, schedule, now);
  assert.equal(Object.keys(fact.data).length, 2);
  assert.equal(fact.update, '01.02.2026 14:00');
  assert.throws(() => region.parse(html, schedule, now + 86_400_000));
  responses.set(url, embedded(article.length));
  const broken = await region.fetch({ url, request }, now);
  const partial = region.parse(broken.html, schedule, now);
  assert.deepEqual(partial.failedDays, [String(fact.today + 86400)]);
  assert.equal(partial.fact.update, '01.02.2026 12:00');
  assert.equal(Object.keys(partial.fact.data).length, 1);
  responses.set(url, embedded(Buffer.byteLength(article)));
  responses.set(new URL('/pending.png', url).href, sample({ omit: 2 }));
  const incomplete = await region.fetch({ url, request }, now);
  assert.deepEqual(region.parse(incomplete.html, schedule, now), partial);
});

test('region sumy searches through the previous publication day before declaring today missing', async () => {
  const archived = { ...post(3, '18'), date: '2026-01-31', createdAt: '2026-01-31T18:00:00+02:00' };
  const other = { ...archived, id: 4, categories: [] };
  const image = sample();
  const responses = new Map([
    [url, page([other], 1, 2)],
    [url + '?page=2', page([archived], 2, 2)],
    [new URL('/table.png', url).href, image],
  ]);
  const request = async target => ({ status: 200, body: responses.get(target) });
  const { html } = await region.fetch({ url, request }, now);
  const { fact, failedDays } = region.parse(html, schedule, now);
  assert.deepEqual(failedDays, []);
  assert.equal(fact.update, '31.01.2026 18:00');
});

test('region sumy scans past an older announcement and compares revisions across pages', async () => {
  const older = { ...post(2, '07'), date: '2026-01-29', createdAt: '2026-01-29T07:00:00Z' };
  const responses = new Map([
    [url, page([post(4, '08', 'early.png'), older, post(5, '10', 'later.png')], 1, 5)],
    [url + '?page=2', page([post(6, '11'), { ...older, id: 3 }], 2, 5)],
    [url + '?page=3', page([{ ...older, id: 1 }], 3, 5)],
    [new URL('/table.png', url).href, sample()],
  ]);
  const calls = [];
  const request = async target => {
    calls.push(target);
    return { status: 200, body: responses.get(target) };
  };
  const { html } = await region.fetch({ url, request }, now);
  assert.deepEqual(calls, [...responses.keys()]);
  assert.equal(region.parse(html, schedule, now).fact.update, '01.02.2026 13:00');

  responses.set(url + '?page=3', page([older], 3, 5));
  await assert.rejects(region.fetch({ url, request }, now), /Invalid or duplicate/);
  responses.set(url + '?page=3', page([post(7, '12')], 3, 7));
  responses.set(url + '?page=4', page([post(8, '13')], 4, 7));
  responses.set(url + '?page=5', page([{ ...older, id: 9 }], 5, 7));
  const extended = await region.fetch({ url, request }, now);
  assert.equal(region.parse(extended.html, schedule, now).fact.update, '01.02.2026 15:00');
  responses.set(url + '?page=5', page([post(9, '12')], 5, 7));
  responses.set(url + '?page=6', page([post(10, '11')], 6, 7));
  await assert.rejects(region.fetch({ url, request }, now), /Incomplete announcement history/);
});
