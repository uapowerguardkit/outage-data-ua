import assert from 'node:assert/strict';
import { test } from 'node:test';
import region from '../plugins/regions/cherkasy/index.js';
import { createRegionalHttp } from '../scripts/lib/regional-http.js';
import * as schedule from '../scripts/lib/schedule.js';

const dates = ['2026-12-21', '2026-12-22'];
const today = Date.parse('2026-12-20T22:00:00Z') / 1000;
const tomorrow = String(today + 86400);
const title = day => `Розклад погодинних відключень (ГПВ) на ${day} грудня`;
const rows = ranges => Array.from({ length: 12 }, (_, i) =>
  `${Math.floor(i / 2) + 1}.${i % 2 + 1}: ${ranges}`);
const original = {
  date: dates[0], title: title(21), updated: '20.12.2026 19:23',
  rows: rows('00:00 – 01:30, 08:00 – 13:00'),
};
const revision = {
  ...original, title: 'Оновлено. ' + title(21), updated: '21.12.2026 09:17',
  rows: rows('10:00—11:00; 23:30-24:00'),
};
const next = { ...original, date: dates[1], title: title(22), updated: '21.12.2026 11:40' };
const parse = articles => region.parse(JSON.stringify({ dates, articles }), schedule);

function mockNews(t, entries, pages) {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-21T10:00:00Z'));
  const index = entries.map(([slug, article]) => `
    <div class="media-news-item">
      <a class="media-news-title" href="/media/${slug}">${article.title}</a>
      <span class="media-news-date">${article.updated}</span>
    </div>`).join('');
  return t.mock.method(globalThis, 'fetch', async url => {
    const path = new URL(url).pathname;
    if (path === '/media') return new Response(index);
    const article = pages[path.slice('/media/'.length)];
    if (!article) return new Response('', { status: 503 });
    return new Response(`
      <h1>${article.title}</h1>
      <time class="post-meta-date">${article.updated}</time>
      <p>9.1: 00:00-24:00</p>
      <div class="post-article-body">
        <p>Публікація</p>
        ${article.rows.map(row => `<p><strong>${row}</strong></p>`).join('')}
      </div>`);
  });
}

async function fetchNews() {
  const url = 'https://example.invalid/media';
  const http = createRegionalHttp({ source: url });
  try {
    return await region.fetch({ url, request: http.request });
  } finally {
    await http.close();
  }
}

test('Cherkasy selects current announcements, deduplicates links and orders revisions by publication', async t => {
  const request = mockNews(t, [
    ['update', revision], ['next', next], ['old', { ...original, title: title(20) }],
    ['other', { ...original, title: 'Новини на 21 грудня' }], ['base', original], ['base', original],
  ], { base: original, update: revision, next });
  const { ok, html } = await fetchNews();
  assert.equal(ok, true);
  assert.equal(request.mock.callCount(), 4);
  for (const { arguments: [, options] } of request.mock.calls) {
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
  }
  assert.doesNotMatch(html, /example\.invalid|<strong>/);
  const { fact, attention, failedDays } = region.parse(html, schedule);
  assert.equal(fact.today, today);
  assert.equal(fact.update, next.updated);
  assert.equal(attention, null);
  assert.deepEqual(failedDays, []);
  assert.equal(Object.keys(fact.data[today]).length, 12);
  const hours = fact.data[today]['GPV1.1'];
  assert.equal(hours[2], 'first');
  assert.equal(hours[9], 'no');
  assert.equal(hours[10], 'first'); // 09:17 update takes effect at 09:30.
  assert.equal(hours[11], 'no');
  assert.equal(hours[12], 'yes');
  assert.equal(hours[24], 'second');
  assert.equal(fact.data[tomorrow]['GPV6.2'][12], 'no');
});

test('Cherkasy rejects unsuccessful news lists before parsing articles', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  await assert.rejects(fetchNews(), /News request failed/);
  assert.equal(request.mock.callCount(), 1);
});

test('Cherkasy applies revisions at exact half-hour boundaries and preserves earlier corrections', () => {
  const second = { ...revision, updated: '21.12.2026 10:30', rows: rows('15:00-16:00') };
  const { fact } = parse([second, original, revision]);
  assert.equal(fact.update, second.updated);
  const hours = fact.data[today]['GPV6.2'];
  assert.equal(hours[10], 'first');
  assert.equal(hours[11], 'first');
  assert.equal(hours[16], 'no');
  assert.equal(hours[24], 'yes');
});

test('Cherkasy distinguishes an unpublished day from an advertised day that failed to load', async t => {
  const unpublished = parse([original]);
  assert.deepEqual(unpublished.failedDays, []);
  assert.deepEqual(Object.keys(unpublished.fact.data), [String(today)]);
  mockNews(t, [['base', original], ['next', next]], { base: original });
  const { ok, html } = await fetchNews();
  assert.equal(ok, true);
  const failed = region.parse(html, schedule);
  assert.deepEqual(failed.failedDays, [tomorrow]);
  assert.deepEqual(failed.fact, unpublished.fact);
});

test('Cherkasy rejects an article whose title or timestamp disagrees with the index', async t => {
  for (const mismatch of [{ title: title(22) }, { title: revision.title }, { updated: '20.12.2026 19:24' }]) {
    await t.test(Object.keys(mismatch)[0], async t => {
      mockNews(t, [['base', original]], { base: { ...original, ...mismatch } });
      const { ok, html } = await fetchNews();
      assert.equal(ok, false);
      assert.throws(() => region.parse(html, schedule), /Incomplete announcement/);
    });
  }
});

test('Cherkasy fills omitted queues only within the edition window', async t => {
  const short = { ...original, rows: original.rows.slice(4) };
  mockNews(t, [['base', short]], { base: short });
  const { ok, html } = await fetchNews();
  assert.equal(ok, true);
  const { fact, omittedGroups } = region.parse(html, schedule);
  assert.equal(omittedGroups, 4);
  assert.equal(Object.keys(fact.data[today]).length, 12);
  assert.ok(Object.values(fact.data[today]['GPV1.1']).every(state => state === 'yes'));
  assert.equal(fact.data[today]['GPV3.1'][9], 'no');
  const corrected = parse([original, { ...revision, rows: revision.rows.slice(4) }]);
  const hours = corrected.fact.data[today]['GPV1.1'];
  assert.equal(hours[10], 'first');
  assert.equal(hours[11], 'yes');
});

test('Cherkasy rejects empty, ambiguous or misdated schedules for today', () => {
  assert.throws(() => parse([revision]), /Missing initial/);
  assert.throws(() => parse([original, revision, revision]), /Ambiguous revision/);
  assert.throws(() => parse([{ ...original, updated: '19.12.2026 19:23' }]), /publication date/);
  assert.throws(() => parse([{ ...original, title: title(20) }]), /Incomplete/);
  assert.throws(() => parse([{ ...original, rows: [] }]), /Incomplete/);
  for (const first of ['2.1: 01:00-02:00', '7.1: 01:00-02:00', '1.1: 00:15-01:00', '1.1: 06:00-05:00', '1.1: 23:00-24:30']) {
    const invalid = { ...original, rows: [first, ...original.rows.slice(1)] };
    assert.throws(() => parse([invalid]), /queue|interval|range/, first);
  }
});
