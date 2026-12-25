import assert from 'node:assert/strict';
import { test } from 'node:test';
import region from '../plugins/regions/chernivtsi/index.js';
import * as schedule from '../scripts/lib/schedule.js';

const now = Date.parse('2026-12-31T18:00:00Z');
const today = Date.parse('2026-12-30T22:00:00Z') / 1000;
const tomorrow = today + 86400;
const first = '31.12.2026';
const next = '01.01.2027';
const link = `<div id="gsv_t"><a href="?next">${next}</a></div>`;
const hidden = '<div id="gsv_24h"></div>';
const rollover = '<div id="gsv_24h_v2"></div>';
const bulletin = 'https://news.invalid/feed';
const url = 'https://example.invalid/day#bulletin=' + encodeURIComponent(bulletin);
const on = '<u>з</u>';
const off = '<o>в</o>';
const possible = '<s>мз</s>';
const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');

function table(date) {
  const header = repeat(24, i => {
    const h = String(i).padStart(2, '0');
    return `<u><b>${h}:00</b>${i === 23 ? '<b>00:00</b>' : ''}<u>${h}:30</u></u>`;
  });
  const labels = repeat(12, i => `<li data-id="${i + 1}"><b>${i + 1}</b></li>`);
  const rows = repeat(12, i => {
    const slots = i === 11 ? off + off + possible + on.repeat(45) : on.repeat(47) + off;
    return `<div data-id="${i + 1}">${slots}</div>`;
  });
  return `<div id="gsv"><ul><p>${date}</p>${labels}</ul><div><p>${header}</p>${rows}</div></div>`;
}

function post(time, text) {
  return `<article data-post="post"><time datetime="2026-12-31T${time}:00Z"></time>
    <div class="js-message_text">${text}</div></article>`;
}

const notice = `На ${first}<br>Електропостачання без обмежень для всіх груп споживачів!`;
const confirmed = post('09:00', notice);
const parse = snapshot => region.parse(JSON.stringify(snapshot), schedule, now);

async function snapshot(page, extra) {
  const calls = [];
  const request = async target => {
    calls.push(target);
    if (target === url) return { status: 200, body: page };
    if (!extra) throw new Error('Unavailable');
    return { status: 200, body: extra };
  };
  const { html } = await region.fetch({ url, request }, now);
  return { ...region.parse(html, schedule, now), calls };
}

test('region chernivtsi follows only the dated next-day link and retains whole queue numbers', async () => {
  const { fact, preset, calls } = await snapshot(link + table(first), table(next));
  assert.deepEqual(calls, [url, '?next']);
  assert.equal(fact.today, today);
  assert.equal(fact.update, null);
  assert.deepEqual(Object.keys(preset.sch_names), Array.from({ length: 12 }, (_, i) => 'GPV' + (i + 1)));
  assert.equal(preset.sch_names.GPV12, 'Черга 12');
  assert.equal(fact.data[today].GPV1[24], 'second');
  assert.equal(fact.data[tomorrow].GPV12[1], 'no');
  assert.equal(fact.data[tomorrow].GPV12[2], 'mfirst');
  assert.deepEqual((await snapshot(table(first))).calls, [url]);
});

test('region chernivtsi distinguishes hidden, damaged and unpublished next-day tables', async () => {
  for (const extra of [null, table(first), hidden + table(next), table(next).replace(off, '')]) {
    const { fact, failedDays } = await snapshot(link + table(first), extra);
    assert.deepEqual(failedDays, [String(tomorrow)]);
    assert.equal(fact.data[tomorrow], undefined);
  }
  assert.deepEqual(parse({ page: table(first) }).failedDays, []);
});

test('region chernivtsi reads the next tab independently of a confirmed hidden day', () => {
  const page = hidden + link;
  const result = parse({ page, bulletin: confirmed, next: table(next) });
  assert.equal(result.fact.data[today].GPV12[1], 'yes');
  assert.equal(result.fact.data[tomorrow].GPV12[1], 'no');
  for (const invalid of [null, table(first), hidden + table(next)]) {
    const result = parse({ page, bulletin: confirmed, next: invalid });
    assert.deepEqual(result.failedDays, [String(tomorrow)]);
    assert.equal(result.fact.data[tomorrow], undefined);
  }
  assert.throws(() => parse({ page, bulletin: '', next: table(next) }), /Unconfirmed/);
});

test('region chernivtsi leaves a hidden day unpublished when the feed only covers past dates', () => {
  const bulletin = confirmed.replace('2026-12-31', '2026-12-29').replace(first, '29.12.2026');
  const { fact, preset } = parse({ page: hidden, bulletin, next: table(next) });
  assert.equal(fact.data[today], undefined);
  assert.equal(fact.data[tomorrow].GPV12[1], 'no');
  assert.equal(Object.keys(preset.data).length, 12);
  assert.throws(() => parse({ page: hidden, bulletin: bulletin + post('11:00', 'Зміни') }));
});

test('region chernivtsi requires dated confirmation before interpreting a hidden current day', async () => {
  const feed = post('08:00', 'Оновлення на ' + first) + confirmed + post('11:00', 'План на ' + next);
  const { fact, calls } = await snapshot(rollover + table(next), feed);
  assert.deepEqual(calls, [url, bulletin]);
  assert.equal(Object.keys(fact.data[today]).length, 12);
  assert.ok(Object.values(fact.data[today]).every(row => Object.values(row).every(value => value === 'yes')));
  assert.equal(fact.data[tomorrow].GPV12[1], 'no');
  const clear = parse({ page: hidden + table(first), bulletin: confirmed });
  assert.deepEqual(Object.keys(clear.fact.data), [String(today)]);
  await assert.rejects(snapshot(hidden));
  assert.throws(() => parse({ page: rollover + table(first), bulletin: confirmed }));
  for (const feed of ['', confirmed.replace(first, next), confirmed.replace('всіх', 'деяких'),
    confirmed.replace('!', '! Крім черги 3.'), confirmed + post('13:00', 'Зміни на ' + first),
    confirmed + post('13:00', 'Зміни'), confirmed + confirmed, post('19:00', notice),
    post('11:00', notice + '<br>☝ Для груп 1 і 3 обмеження діють'),
    post('11:00', notice + '<br>☝ З 14 години запроваджується обмеження для групи 2')]) {
    assert.throws(() => parse({ page: hidden, bulletin: feed }), /Unconfirmed|Invalid announcement/);
  }
});

test('region chernivtsi rejects shifted times, incorrect markers, ambiguous rows and dates', () => {
  const page = table(first);
  for (const invalid of [table(next), page + page, page.replace(on, ''), page.replace(on, possible + on),
    page.replace(off + off, off + possible), page.replace(off + off, possible + off),
    page.replace(on, '<o>з</o>'), page.replace('00:30', '01:00'), page.replace('<b>1</b>', '<b>2</b>'),
    page.replace('div data-id="12"', 'div data-id="11"')]) {
    assert.throws(() => parse({ page: invalid }));
  }
});
