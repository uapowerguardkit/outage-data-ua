import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import timers from 'node:timers/promises';
import { request } from 'playwright';
import { PNG } from 'pngjs';
import { fetchRegions } from '../scripts/lib/fetch-regions.js';

const origin = 'https://example.invalid';
const proxy = 'http://proxy.invalid:8080';
const today = '2026-02-01';
const published = today + 'T09:00:00Z';

function networkError(code) {
  return new TypeError('fetch failed', { cause: { code } });
}

function timeout() {
  throw networkError('UND_ERR_CONNECT_TIMEOUT');
}

function png(width, height) {
  const image = new PNG({ width, height });
  image.data.fill(255);
  return PNG.sync.write(image, { filterType: 0 });
}

async function scenario(t, region, direct, fallback) {
  const outputDir = await mkdtemp(path.join(tmpdir(), 'outage-recovery-'));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  t.mock.method(Date, 'now', () => Date.parse(today + 'T13:00:00Z'));
  t.mock.method(Math, 'random', () => 0);
  const source = origin + '/' + region;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, { method }) => {
    calls.push([method, url.href]);
    return direct(url);
  });
  const dispose = t.mock.fn();
  const open = t.mock.method(request, 'newContext', async ({ proxy }) => ({
    dispose,
    async get(url, { timeout }) {
      calls.push([proxy.server, url]);
      const { status = 200, body } = fallback(timeout);
      return { status: () => status, text: async () => body, body: async () => body };
    },
  }));
  async function run(flags) {
    const env = {
      FETCH_STRICT: '1', FETCH_BATCH: '1', MAX_FETCH_RETRY: '3', FETCH_BACKOFF_MS: '0',
      POLTAVA_PROXY_URL: proxy, ...flags,
    };
    await fetchRegions({ sources: { [region]: source }, onlyRegion: region, outputDir, env });
    return env;
  }
  const read = () => readFile(path.join(outputDir, region + '.html'), 'utf8');
  return { run, read, outputDir, calls, source, open, dispose };
}

test('rivne does not inherit permission from another region on a direct timeout', async t => {
  const { run, calls, source, open } = await scenario(t, 'rivne', timeout);
  await assert.rejects(run({ POLTAVA_PROXY_ENABLED: 'true' }), /No valid snapshot/);
  assert.ok(calls.length > 0);
  for (const call of calls) assert.deepEqual(call, ['GET', source]);
  assert.equal(open.mock.callCount(), 0);
});

test('rivne retries the timed out page once via the shared proxy', async t => {
  const { run, read, calls, source, dispose } = await scenario(t, 'rivne', timeout, () => ({ body: 'recovered' }));
  await run({ RIVNE_PROXY_ENABLED: 'true' });
  assert.deepEqual(calls, [['GET', source], [proxy, source]]);
  assert.equal(await read(), 'recovered');
  assert.equal(dispose.mock.callCount(), 1);
});

for (const [first, second, recovered] of [
  [new DOMException('aborted', 'AbortError'), new DOMException('timeout', 'TimeoutError'), true],
  [networkError('UND_ERR_HEADERS_TIMEOUT'), networkError('UND_ERR_BODY_TIMEOUT'), true],
  [networkError('UND_ERR_CONNECT_TIMEOUT'), networkError('UND_ERR_CONNECT_TIMEOUT'), false],
]) {
  const outcome = recovered ? 'recovers' : 'stops';
  test('rivne ' + outcome + ' on the final direct GET after ' + (first.cause?.code ?? first.name) + ' and a proxy timeout', async t => {
    const timing = [];
    t.mock.method(globalThis, 'setTimeout', (_, ms) => { timing.push(['direct', ms]); });
    const sleep = t.mock.method(timers, 'setTimeout', async ms => { timing.push(['pause', ms]); });
    // The HTTP client imports sleep as a named export.
    syncBuiltinESMExports();
    t.after(() => {
      sleep.mock.restore();
      syncBuiltinESMExports();
    });
    let attempts = 0;
    const direct = () => {
      if (++attempts === 1) throw first;
      if (!recovered) timeout();
      return new Response('recovered');
    };
    const fallback = ms => {
      timing.push(['proxy', ms]);
      throw second;
    };
    const { run, calls, source, dispose, read, outputDir } = await scenario(t, 'rivne', direct, fallback);
    const result = run({ RIVNE_PROXY_ENABLED: 'true' });
    if (recovered) {
      await result;
      assert.equal(await read(), 'recovered');
    } else {
      await assert.rejects(result, /No valid snapshot/);
      assert.deepEqual(await readdir(outputDir), []);
    }
    assert.deepEqual(calls, [['GET', source], [proxy, source], ['GET', source]]);
    assert.deepEqual(timing, [['direct', 6_000], ['proxy', 12_000], ['pause', 1_000], ['direct', 12_000]]);
    assert.equal(dispose.mock.callCount(), 1);
  });
}

for (const [region, reason, direct, fallback] of [
  ['rivne', 'proxy HTTP 403', timeout, () => ({ status: 403, body: 'denied' })],
  ['rivne', 'unknown proxy failure', timeout, () => { throw new Error('unavailable'); }],
  ['rivne', 'direct HTTP 503 and proxy timeout', () => new Response(null, { status: 503 }), timeout],
  ['sumy', 'proxy HTTP 429', timeout, () => ({ status: 429, body: 'throttled' })],
]) {
  test(region + ' stops after ' + reason + ' even with three attempts configured', async t => {
    const { run, calls, source, dispose, outputDir } = await scenario(t, region, direct, fallback);
    await assert.rejects(run({ [region.toUpperCase() + '_PROXY_ENABLED']: 'true' }), /No valid snapshot/);
    assert.deepEqual(calls, [['GET', source], [proxy, source]]);
    assert.equal(dispose.mock.callCount(), 1);
    assert.deepEqual(await readdir(outputDir), []);
  });
}

test('rivne never falls back on HTTP 403', async t => {
  const { run, open, calls, source } = await scenario(t, 'rivne', () => new Response(null, { status: 403 }));
  await assert.rejects(run({ RIVNE_PROXY_ENABLED: 'true' }), /No valid snapshot/);
  assert.deepEqual(calls, [['GET', source]]);
  assert.equal(open.mock.callCount(), 0);
});

test('sumy cannot use the proxy granted to rivne', async t => {
  const { run, calls, source, open } = await scenario(t, 'sumy', timeout);
  await assert.rejects(run({ RIVNE_PROXY_ENABLED: 'true' }), /No valid snapshot/);
  assert.deepEqual(calls, [['GET', source], ['GET', source]]);
  assert.equal(open.mock.callCount(), 0);
});

test('sumy stops after a single direct retry when both routes time out', async t => {
  const { run, calls, source, outputDir } = await scenario(t, 'sumy', timeout, timeout);
  await assert.rejects(run({ SUMY_PROXY_ENABLED: 'true' }), /No valid snapshot/);
  assert.deepEqual(calls, [['GET', source], [proxy, source], ['GET', source]]);
  assert.deepEqual(await readdir(outputDir), []);
});

test('sumy retries only the second page after the first page used the proxy', async t => {
  const page = (row, currentPage) => {
    const frame = JSON.stringify({ newsItems: { data: [row], totalPages: 2 }, currentPage, currentYear: '' });
    return '<script>self.__next_f.push(' + JSON.stringify([1, frame]) + ')</script>';
  };
  const first = page({ id: 1, date: today, categories: [] }, 1);
  const second = page({
    id: 2, categories: [{ name: 'ГПВ' }], title: 'Розклад на 01-02-2026',
    date: today, createdAt: published, content: { content: '<img src="/table.png">' },
  }, 2);
  const image = png(780, 1862);
  let attempts = 0;
  const { run, calls, source, read } = await scenario(t, 'sumy', url => {
    if (url.pathname === '/table.png') return new Response(image);
    if (!url.search || ++attempts === 1) timeout();
    return new Response(second);
  }, () => ({ body: first }));
  await run({ SUMY_PROXY_ENABLED: 'true' });
  const next = source + '?page=2';
  assert.deepEqual(calls, [
    ['GET', source], [proxy, source], ['GET', next], ['GET', next], ['GET', origin + '/table.png'],
  ]);
  assert.equal(JSON.parse(await read())[today].image, image.toString('base64'));
});

test('sumy reads announcements directly and retries only the timed out image via the proxy', async t => {
  const data = [{
    id: 1, categories: [{ name: 'ГПВ' }], title: 'Розклад на 01-02-2026',
    date: today, createdAt: published, content: { content: '<img src="/table.png">' },
  }];
  const frame = JSON.stringify({ newsItems: { data, totalPages: 1 }, currentPage: 1, currentYear: '' });
  const page = '<script>self.__next_f.push(' + JSON.stringify([1, frame]) + ')</script>';
  const image = png(780, 1862);
  const { run, calls, source, read } = await scenario(t, 'sumy',
    url => url.pathname === '/sumy' ? new Response(page) : timeout(), () => ({ body: image }));
  const env = await run({ SUMY_PROXY_ENABLED: 'true' });
  assert.deepEqual(calls, [['GET', source], ['GET', origin + '/table.png'], [proxy, origin + '/table.png']]);
  assert.ok(!Object.hasOwn(env, 'SUMY_PROXY_ENABLED'));
  assert.ok(!Object.hasOwn(env, 'POLTAVA_PROXY_URL'));
  assert.equal(JSON.parse(await read())[today].image, image.toString('base64'));
});

for (const recovered of [true, false]) {
  const outcome = recovered ? 'saves a valid retry' : 'rejects a second truncated image';
  test('volyn retries only the truncated PNG and ' + outcome, async t => {
    const row = {
      id: 1, dateGraph: today + 'T00:00:00Z',
      imageUrl: { uploadTimestamp: published, contentUrl: '/table.png' },
    };
    const archive = { 'hydra:member': [row], 'hydra:totalItems': 1 };
    const image = recovered ? png(1750, 2250) : Buffer.from([0x89]);
    let attempts = 0;
    const { run, calls, read, outputDir, source } = await scenario(t, 'volyn', url => {
      if (url.pathname === '/volyn') return Response.json(archive);
      return new Response(++attempts === 1 ? Buffer.from([0x89, 0x50, 0x4e]) : image);
    });
    if (recovered) {
      await run();
      assert.equal(JSON.parse(await read())[today].png, image.toString('base64'));
    } else {
      await assert.rejects(run(), /No valid snapshot/);
      assert.deepEqual(await readdir(outputDir), []);
    }
    const [[method, archiveUrl], ...images] = calls;
    assert.deepEqual([method, archiveUrl.split('?')[0]], ['GET', source]);
    assert.deepEqual(images, [['GET', origin + '/table.png'], ['GET', origin + '/table.png']]);
  });
}

test('khmelnytskyi uses one approved retry after a connection timeout', async t => {
  const { run, read, calls, source } = await scenario(t, 'khmelnytskyi', timeout, limit => {
    assert.equal(limit, 12_000);
    return { body: 'recovered' };
  });
  await run({ KHMELNYTSKYI_PROXY_ENABLED: 'true' });
  assert.deepEqual(calls, [['GET', source], [proxy, source]]);
  assert.equal(await read(), 'recovered');
});

test('khmelnytskyi needs its own permission and never routes a denial to the proxy', async t => {
  let denied = false;
  const { run, open } = await scenario(t, 'khmelnytskyi', () => denied ? new Response(null, { status: 403 }) : timeout());
  await assert.rejects(run({ RIVNE_PROXY_ENABLED: 'true' }), /No valid snapshot/);
  denied = true;
  await assert.rejects(run({ KHMELNYTSKYI_PROXY_ENABLED: 'true' }), /No valid snapshot/);
  assert.equal(open.mock.callCount(), 0);
});
