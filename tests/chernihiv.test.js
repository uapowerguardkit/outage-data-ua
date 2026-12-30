import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { test } from 'node:test';
import region from '../plugins/regions/chernihiv/index.js';
import * as schedule from '../scripts/lib/schedule.js';

const today = '2026-12-21';
const tomorrow = '2026-12-22';
const now = Date.parse(today + 'T20:00:00Z');
const url = 'https://example.invalid/posts';
const photo = 'https://images.invalid/file/sample.jpg';

// Hand-drawn digits using three shades, independent of the measured glyph profiles.
const shapes = [
  '12221 22122 22022 22022 22022 22022 22022 22122 12221',
  '00122 22222 11222 01222 01222 01222 01222 01222 01222',
  '12221 22122 22022 01022 00121 01210 12100 22111 22222',
  '12221 22122 21022 00122 01221 00122 21022 22122 12221',
  '00121 01121 01221 12221 12121 22121 22222 12222 00121',
  '22222 22111 22100 22221 22122 10022 21022 22122 12221',
  '12221 22122 22011 22221 22122 22022 22022 22122 12221',
  '22222 11122 00122 00121 00121 01210 01210 02100 12000',
  '12221 22122 22022 22122 12221 22122 22022 22122 12221',
  '12221 22122 22022 22022 12222 11222 11022 22122 12221',
].map(shape => shape.replaceAll(' ', ''));

function sample({ date = '21.12.2026', label = '1.1', times = ['08:00-09:30', '23:30-00:00'],
  erased = false, damaged = false, missing = false, uncertain = false, notice = false } = {}) {
  const pixels = Buffer.alloc(471 * 800, 200);
  const dot = (x, y, color) => {
    for (let i = 0; i < 3; i++) pixels.fill(color, (y + i) * 471 + x, (y + i) * 471 + x + 3);
  };
  function line(x, y, height, text) {
    const colors = height === 18 ? [190, 220, 250] : height === 24 ? [200, 130, 60] : [200, 100, 0];
    for (const ch of text) {
      const w = height === 24 ? (ch === '4' ? 15 : 10) : 5;
      if (ch === '.' || ch === ':' || ch === '-') {
        if (ch === ':') dot(x, y + 5, colors[2]);
        dot(x, y + (ch === '-' ? 6 : height - 3), colors[2]);
        x += 5;
        continue;
      }
      for (let i = 0; i < height; i++) for (let j = 0; j < w; j++) {
        const index = Math.floor((i + 0.5) * 9 / height) * 5 + Math.floor(j * 5 / w);
        pixels[(y + i) * 471 + x + j] = colors[shapes[ch][index]];
      }
      x += w + 2;
    }
  }
  line(170, 48, 24, date);
  for (let i = 0; i < 12; i++) {
    const x = [19, 170, 321][i % 3];
    const y = [195, 343, 492, 640][Math.floor(i / 3)];
    line(x + 45, y + 9, 18, i ? Math.floor(i / 2 + 1) + '.' + (i % 2 + 1) : label);
    if (missing && i === 11) continue;
    if (notice && i >= 8) {
      for (const [top, left, size] of [[42, 23, 84], [65, 58, 14], [89, 12, 105]]) {
        for (let j = 0; j < 15; j++) {
          const start = (y + top + j) * 471 + x + left;
          pixels.fill(0, start, start + size);
        }
      }
      continue;
    }
    const rows = i ? ['06:00-14:30'] : times;
    for (const [j, range] of rows.entries()) {
      const center = rows.length === 4 ? 42 + Math.floor(j * 23.5) : 73 + (j - (rows.length - 1) / 2) * 28;
      dot(x + 11, y + center, 0);
      if (erased && !i && !j) continue;
      line(x + 25, y + center - 7, 15, range);
      if (uncertain && !i && !j) {
        // Partially erase the lower-left stroke of the 8 without breaking the digit.
        for (let dy = 8; dy < 13; dy++) pixels[(y + center - 7 + dy) * 471 + x + 32] = 130;
      }
      if (damaged && !i && !j) {
        for (let dy = 0; dy < 15; dy++) {
          const pos = (y + center - 7 + dy) * 471 + x + 32;
          pixels.fill(0, pos, pos + 5);
        }
      }
    }
  }
  return pixels.toString('base64');
}

const record = pixels => ({ pixels, published: now });
const parse = options => region.parse(JSON.stringify({ [today]: record(sample(options)) }), schedule, now);

test('region chernihiv requires a recognized notice on each text card and preserves the other intervals', t => {
  const recognize = t.mock.method(childProcess, 'spawnSync', () => ({
    status: 0, stdout: 'Відключень\nне\nпрогнозується\n',
  }));
  const { fact } = parse({ notice: true });
  assert.equal(recognize.mock.callCount(), 4);
  assert.equal(fact.data[fact.today]['GPV4.2'][7], 'no');
  for (const group of ['5.1', '5.2', '6.1', '6.2']) {
    assert.deepEqual(Object.values(fact.data[fact.today]['GPV' + group]), Array(24).fill('yes'));
  }
  for (const stdout of ['Відключень прогнозується', 'Відключень не прогнозується до 14:00', '']) {
    recognize.mock.mockImplementation(() => ({ status: 0, stdout }));
    assert.throws(() => parse({ notice: true }), /Unconfirmed/);
  }
  recognize.mock.mockImplementation(() => ({ status: null }));
  assert.throws(() => parse({ notice: true }), /unavailable/);
});

test('region chernihiv distinguishes 08:00 and 09:30, checks all queues and handles midnight', () => {
  const { fact, preset, failedDays } = parse();
  const groups = fact.data[fact.today];
  assert.equal(Object.keys(groups).length, 12);
  assert.equal(groups['GPV1.1'][8], 'yes');
  assert.equal(groups['GPV1.1'][9], 'no');
  assert.equal(groups['GPV1.1'][10], 'first');
  assert.equal(groups['GPV1.1'][24], 'second');
  assert.equal(groups['GPV6.2'][15], 'first');
  assert.deepEqual(preset.data['GPV6.2'][1], {});
  assert.deepEqual(failedDays, []);
  const times = ['00:00-02:00', '04:00-05:00', '07:00-10:30', '12:30-15:00'];
  for (const count of [3, 4]) {
    const { fact } = parse({ times: times.slice(0, count) });
    assert.equal(fact.data[fact.today]['GPV1.1'][13], count === 4 ? 'second' : 'yes');
  }
});

test('region chernihiv counts only complete readings when a dash fades on darker passes', () => {
  const pixels = Buffer.from(sample({ times: ['07:00-10:30'] }), 'base64');
  const x = 19 + 25;
  const y = 195 + 73 - 7;
  // A halo bridges the first two digits at the default threshold.
  pixels.fill(50, (y + 1) * 471 + x + 5, (y + 1) * 471 + x + 7);
  const read = () => region.parse(JSON.stringify({ [today]: record(pixels.toString('base64')) }), schedule, now);
  for (const shade of [30, 40]) {
    for (const dy of [6, 8]) {
      const dash = (y + dy) * 471 + x + 33;
      pixels.fill(shade, dash, dash + 3);
    }
    if (shade === 30) assert.deepEqual(read(), parse({ times: ['07:00-10:30'] }));
    else assert.throws(read); // Only one complete reading.
  }
});

test('region chernihiv rejects incomplete cards, damaged digits, wrong dates, queues and intervals', () => {
  for (const options of [
    { label: '1.2' }, { date: '22.12.2026' }, { missing: true }, { erased: true }, { damaged: true },
    { times: ['09:20-12:00'] }, { times: ['12:00-09:00'] }, { times: ['00:00-00:00'] },
    { times: ['08:00-10:30', '10:00-13:00'] },
  ]) assert.throws(() => parse(options));
});

test('region chernihiv accepts a wide 4 in the date without relaxing time digit widths', () => {
  const published = Date.parse('2026-12-13T21:30:00Z');
  const snapshot = JSON.stringify({ '2026-12-14': { pixels: sample({ date: '14.12.2026' }), published } });
  const { fact } = region.parse(snapshot, schedule, published + 3600_000);
  assert.equal(fact.update, '13.12.2026 23:30');
});

test('region chernihiv refuses a damaged lower loop instead of guessing 8 or 9', () => {
  assert.throws(() => parse({ uncertain: true }), /Ambiguous/);
});

test('region chernihiv validates each day separately and uses the latest accepted timestamp', () => {
  const snapshot = JSON.stringify({
    [today]: { pixels: sample(), published: now - 86400_000 },
    [tomorrow]: record(sample({ date: '22.12.2026', times: ['03:00-05:00'] })),
  });
  const { fact, failedDays } = region.parse(snapshot, schedule, now);
  assert.equal(fact.data[fact.today]['GPV1.1'][4], 'yes');
  assert.equal(fact.data[fact.today + 86400]['GPV1.1'][4], 'no');
  assert.equal(fact.update, '21.12.2026 22:00');
  assert.deepEqual(failedDays, []);
});

test('region chernihiv marks an unreadable tomorrow as failed without changing today', () => {
  const snapshot = JSON.stringify({ [today]: record(sample()), [tomorrow]: record(sample()) });
  const { fact, failedDays } = region.parse(snapshot, schedule, now);
  assert.deepEqual(failedDays, [String(fact.today + 86400)]);
  assert.deepEqual(Object.keys(fact.data), [String(fact.today)]);
  assert.throws(() => region.parse(snapshot, schedule, now + 86400_000));
});

function post(hour, text = '21 грудня діятиме ГПВ', image = photo) {
  const time = today + 'T' + hour + ':30:00+00:00';
  const style = "width:471px;background-image:url('" + image + "')";
  return '<div data-post="item/' + hour + '">' +
    '<div class="js-message_text">' + text + '</div>' +
    '<a class="sample_message_photo_wrap" style="' + style + '"></a>' +
    '<time datetime="' + time + '"></time></div>';
}

// The browser is stubbed in the offline suite. Only a frame header is needed.
const frame = Buffer.from('ffd8ffc0001108032001d703012200021101031101ffd9', 'hex').toString('base64');

function feed(posts, { body = frame } = {}) {
  const calls = [];
  let closed = false;
  const request = async (target, options) => {
    calls.push([target, options]);
    return { status: 200, body: target === url ? posts.join('') : body };
  };
  const context = {
    async newPage() {
      return {
        async evaluate(_fn, args) {
          assert.equal(args.body, frame);
          return sample();
        },
        async close() { closed = true; },
      };
    },
  };
  return { fetch: () => region.fetch({ url, request, context }, now), calls, closed: () => closed };
}

test('region chernihiv chooses the latest complete edition and never requests an older image', async () => {
  const archive = feed([
    post('14', 'Зміни ГПВ на 21 грудня. Перевірте свій розклад.'),
    post('15', 'Оголошення без розкладу'),
    post('12', 'На 21 грудня ГПВ. Чергу 3/1 буде відключено з 09:20.'),
    post('09', undefined, photo.replace('sample', 'old')),
  ]);
  const { html } = await archive.fetch();
  assert.deepEqual(archive.calls, [[url, undefined], [photo, { encoding: 'base64' }]]);
  assert.equal(archive.closed(), true);
  assert.ok(!html.includes(photo));
  assert.equal(region.parse(html, schedule, now).fact.update, '21.12.2026 16:30');
});

test('region chernihiv stops on conflicting, partial or unsafe editions before downloading any image', async () => {
  for (const invalid of [
    post('09'), post('21'), post('11', 'ГПВ на 21 та 22 грудня'),
    post('11', 'ГПВ на 21 грудня. З 09:20 зміни для черги 3/1.'),
    post('11', 'ГПВ на 21 грудня. Перевірте свій розклад з 09:30.'),
    post('11', undefined, photo.replace('https:', 'http:')),
    post('11', undefined, photo + '?unexpected'),
    post('11', undefined, photo.replace('/file/', '/other/')),
    post('11', undefined, photo.replace('images', 'user@images')),
  ]) {
    const archive = feed([post('09'), invalid]);
    await assert.rejects(archive.fetch());
    assert.deepEqual(archive.calls, [[url, undefined]]);
  }
});

test('region chernihiv invalidates a table on a later queue correction without a schedule acronym', async () => {
  const archive = feed([post('09'), post('11', 'Зміни на 21 грудня. З 09:20 відключено чергу 3/1.')]);
  await assert.rejects(archive.fetch(), /complete schedule/);
  assert.deepEqual(archive.calls, [[url, undefined]]);
});

test('region chernihiv refuses a cancelled schedule even with a previous photo attached', async () => {
  for (const text of [
    'ГПВ 21 грудня не діятиме.',
    'На 21 грудня відключення скасовано.',
    'Застосування ГПВ на 21 грудня скасовано. Перевірте свій розклад.',
  ]) {
    const archive = feed([post('09'), post('11', text)]);
    await assert.rejects(archive.fetch(), /complete schedule/);
    assert.deepEqual(archive.calls, [[url, undefined]]);
  }
});

test('region chernihiv bounds JPEG input before decoding and closes the page after failure', async () => {
  const invalid = Buffer.from(frame, 'base64');
  invalid.writeUInt16BE(4000, 7);
  for (const body of ['', invalid.toString('base64'), Buffer.alloc(512001).toString('base64')]) {
    const archive = feed([post('09')], { body });
    await assert.rejects(archive.fetch(), /schedule image/);
    assert.equal(archive.closed(), true);
  }
});

test('region chernihiv distinguishes a partial announcement for tomorrow from an absent one', async () => {
  const archive = feed([post('09'), post('16', 'Зміни ГПВ на 22 грудня. З 09:20 зміни для черги 3/1.')]);
  const { html } = await archive.fetch();
  const { fact, failedDays } = region.parse(html, schedule, now);
  assert.deepEqual(failedDays, [String(fact.today + 86400)]);
  assert.equal(fact.update, '21.12.2026 11:30');
  assert.equal(archive.calls.length, 2);
});

test('region chernihiv accepts a revised daily table while partial corrections still block it', async () => {
  const revision = 'Зміни до розкладу погодинних відключень (ГПВ) на 21 грудня';
  const posts = [
    post('09', undefined, photo.replace('sample', 'old')),
    post('10', revision + '. З 07:00 до 10:00 відключається черга 1/1.'),
    post('11', revision),
  ];
  const archive = feed(posts);
  const { html } = await archive.fetch();
  assert.equal(region.parse(html, schedule, now).fact.update, '21.12.2026 13:30');
  assert.deepEqual(archive.calls, [[url, undefined], [photo, { encoding: 'base64' }]]);
  for (const suffix of ['. З 09:30 зміни.', '. ГПВ скасовано.', '. Зміни для черги 3/1.']) {
    const incomplete = feed([...posts, post('12', revision + suffix)]);
    await assert.rejects(incomplete.fetch(), /complete schedule/);
    assert.deepEqual(incomplete.calls, [[url, undefined]]);
  }
});

test('region chernihiv needs two consistent readings to separate touching time digits', () => {
  const read = shade => {
    const pixels = Buffer.from(sample({ times: ['07:00-12:00'] }), 'base64');
    // Join the first two digits with a faint horizontal stroke.
    pixels.fill(shade, 268 * 471 + 49, 268 * 471 + 51);
    return region.parse(JSON.stringify({ [today]: record(pixels.toString('base64')) }), schedule, now);
  };
  assert.deepEqual(read(48).fact, parse({ times: ['07:00-12:00'] }).fact);
  assert.throws(() => read(22), /Incomplete schedule line/);
  assert.throws(() => read(0), /Incomplete schedule line/);
});

test('region chernihiv recovers a faint queue label only when the full label is confirmed', () => {
  const read = shade => {
    const pixels = Buffer.from(sample(), 'base64');
    for (let y = 204; y < 206; y++) {
      for (let x = 64; x < 69; x++) {
        if (pixels[y * 471 + x] === 250) pixels[y * 471 + x] = shade;
      }
    }
    return region.parse(JSON.stringify({ [today]: record(pixels.toString('base64')) }), schedule, now);
  };
  assert.deepEqual(read(233).fact, parse().fact);
  assert.throws(() => read(227), /Invalid schedule digit size/);
});
