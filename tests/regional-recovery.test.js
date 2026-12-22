import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { request } from 'playwright';
import { PNG } from 'pngjs';
import { fetchRegions } from '../scripts/lib/fetch-regions.js';

const origin = 'https://example.invalid';
const proxy = 'http://proxy.invalid:8080';
const today = '2026-02-01';
const published = today + 'T09:00:00Z';

function timeout() {
  throw new TypeError('fetch failed', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } });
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
    async get(url) {
      calls.push([proxy.server, url]);
      const body = fallback();
      return { status: () => 200, text: async () => body, body: async () => body };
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
  const { run, read, calls, source, dispose } = await scenario(t, 'rivne', timeout, () => 'recovered');
  await run({ RIVNE_PROXY_ENABLED: 'true' });
  assert.deepEqual(calls, [['GET', source], [proxy, source]]);
  assert.equal(await read(), 'recovered');
  assert.equal(dispose.mock.callCount(), 1);
});

test('rivne stops after a failed fallback even when three attempts are configured', async t => {
  const { run, calls, source, dispose, outputDir } = await scenario(t, 'rivne', timeout, timeout);
  await assert.rejects(run({ RIVNE_PROXY_ENABLED: 'true' }), /No valid snapshot/);
  assert.deepEqual(calls, [['GET', source], [proxy, source]]);
  assert.equal(dispose.mock.callCount(), 1);
  assert.deepEqual(await readdir(outputDir), []);
});

test('rivne never falls back on HTTP 403', async t => {
  const { run, open, calls, source } = await scenario(t, 'rivne', () => new Response(null, { status: 403 }));
  await assert.rejects(run({ RIVNE_PROXY_ENABLED: 'true' }), /No valid snapshot/);
  assert.deepEqual(calls, [['GET', source]]);
  assert.equal(open.mock.callCount(), 0);
});

test('sumy cannot use the proxy granted to rivne', async t => {
  const { run, calls, source, open } = await scenario(t, 'sumy', timeout);
  await assert.rejects(run({ RIVNE_PROXY_ENABLED: 'true' }), /No valid snapshot/);
  assert.deepEqual(calls, [['GET', source]]);
  assert.equal(open.mock.callCount(), 0);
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
    url => url.pathname === '/sumy' ? new Response(page) : timeout(), () => image);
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
