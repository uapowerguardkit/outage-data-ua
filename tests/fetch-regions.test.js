import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fetchRegions } from '../scripts/lib/fetch-regions.js';
import { getRegion } from '../scripts/lib/regions.js';

async function workspace(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-regions-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const sources = { kyiv: 'https://example.invalid/kyiv', poltava: 'https://example.invalid/poltava' };

test('mixed batch isolates the proxy, saves failed snapshots once and closes Chromium', async t => {
  const outputDir = await workspace(t);
  const env = { POLTAVA_PROXY_URL: 'private-proxy', MAX_FETCH_RETRY: '2' };
  const context = {};
  const close = t.mock.fn();
  const launch = async () => {
    assert.ok(!Object.hasOwn(env, 'POLTAVA_PROXY_URL'));
    return { newContext: async () => context, close };
  };
  const direct = t.mock.method(getRegion('poltava'), 'fetch', async () => ({ ok: false, html: 'diagnostic' }));
  const browser = t.mock.method(getRegion('kyiv'), 'fetch', async () => ({ ok: true, html: 'schedule' }));
  await fetchRegions({ sources, outputDir, env, launch });
  assert.equal(direct.mock.callCount(), 1);
  assert.equal(direct.mock.calls[0].arguments[0].proxyUrl, undefined);
  assert.equal(typeof direct.mock.calls[0].arguments[0].request, 'function');
  assert.equal(direct.mock.calls[0].arguments[0].context, undefined);
  assert.equal(browser.mock.calls[0].arguments[0].proxyUrl, undefined);
  assert.equal(browser.mock.calls[0].arguments[0].context, context);
  assert.equal(close.mock.callCount(), 1);
  assert.equal(await readFile(path.join(outputDir, 'poltava.html'), 'utf8'), 'diagnostic');
  assert.equal(await readFile(path.join(outputDir, 'kyiv.html'), 'utf8'), 'schedule');
});

test('single HTTP region retries without a browser and keeps source URLs out of warnings', async t => {
  const outputDir = await workspace(t);
  const env = { MAX_FETCH_RETRY: '3', FETCH_BACKOFF_MS: '0' };
  const launch = t.mock.fn();
  const warn = t.mock.method(console, 'warn', () => {});
  t.mock.method(Math, 'random', () => 0);
  let attempts = 0;
  t.mock.method(getRegion('poltava'), 'fetch', async ({ url }) => {
    if (++attempts === 1) throw new Error(url);
    return { ok: attempts === 3, html: 'response-' + attempts };
  });
  await fetchRegions({ sources, outputDir, env, launch, onlyRegion: 'poltava' });
  assert.equal(launch.mock.callCount(), 0);
  assert.equal(attempts, 3);
  assert.doesNotMatch(JSON.stringify(warn.mock.calls), /example\.invalid/);
  assert.deepEqual(await readdir(outputDir), ['poltava.html']);
  assert.equal(await readFile(path.join(outputDir, 'poltava.html'), 'utf8'), 'response-3');
});

test('browser closes even if context setup fails', async t => {
  const outputDir = await workspace(t);
  const close = t.mock.fn();
  const launch = async () => ({ close, async newContext() { throw new Error('setup failed'); } });
  await assert.rejects(fetchRegions({ sources, outputDir, launch, env: {}, onlyRegion: 'kyiv' }), /setup failed/);
  assert.equal(close.mock.callCount(), 1);
});

test('batch CLI filters regions, records parser errors and processes valid neighbours', async t => {
  const cwd = await workspace(t);
  const script = fileURLToPath(new URL('../scripts/batch-parse.js', import.meta.url));
  const run = REGION => {
    const result = spawnSync(process.execPath, [script], { cwd, env: { ...process.env, REGION }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  const fact = { today: 1797804000, data: { 1797804000: { 'GPV1.1': { 1: 'no' } } } };
  await mkdir(path.join(cwd, 'outputs'));
  await writeFile(path.join(cwd, 'outputs/kyiv.html'), 'incomplete');
  await writeFile(path.join(cwd, 'outputs/odesa.html'), `DisconSchedule.fact = ${JSON.stringify(fact)};`);
  await writeFile(path.join(cwd, 'outputs/ignored.txt'), 'ignored');
  run('kyiv');
  assert.deepEqual(await readdir(path.join(cwd, 'data')), ['kyiv.json']);
  run('');
  const read = async id => JSON.parse(await readFile(path.join(cwd, 'data', id + '.json'), 'utf8'));
  const { lastUpdateStatus } = await read('kyiv');
  assert.equal(lastUpdateStatus.code, 422);
  assert.equal(lastUpdateStatus.attempt, 2);
  assert.deepEqual((await read('odesa')).fact, fact);
  assert.deepEqual((await readdir(path.join(cwd, 'data'))).sort(), ['kyiv.json', 'odesa.json']);
});

test('a matrix shard keeps the batch retry policy and passes only its regional proxy', async t => {
  const outputDir = await workspace(t);
  const env = { REGION_PROXY_URL: 'proxy', REGION_SOURCE: 'url', FETCH_BATCH: '1' };
  const plugin = t.mock.method(getRegion('poltava'), 'fetch', async () => ({ ok: false, html: 'snapshot' }));
  await fetchRegions({ sources, onlyRegion: 'poltava', outputDir, env });
  assert.equal(plugin.mock.callCount(), 1);
  assert.equal(plugin.mock.calls[0].arguments[0].proxyUrl, undefined);
  await assert.rejects(plugin.mock.calls[0].arguments[0].request('/'), /closed/);
  assert.deepEqual(env, { FETCH_BATCH: '1' });
});

test('a regional permission applies only to its own opted-in plugin and hides credentials', async t => {
  const { request } = await import('playwright');
  const outputDir = await workspace(t);
  const env = {
    POLTAVA_PROXY_ENABLED: 'true', POLTAVA_PROXY_URL: 'http://proxy.invalid:8080',
    CHERKASY_PROXY_ENABLED: 'true', CHERKASY_PROXY_URL: 'http://disabled.invalid:8080',
  };
  const get = t.mock.fn(async () => ({ status: () => 200, text: async () => 'proxied' }));
  const create = t.mock.method(request, 'newContext', async () => ({ get, dispose: async () => {} }));
  t.mock.method(globalThis, 'fetch', async () => new Response('direct'));
  for (const id of ['poltava', 'cherkasy']) {
    t.mock.method(getRegion(id), 'fetch', async options => {
      assert.equal(options.proxyUrl, undefined);
      const response = await options.request('/daily', { route: 'proxy' });
      return { ok: true, html: response.body };
    });
  }
  await fetchRegions({ sources: { poltava: sources.poltava, cherkasy: 'https://example.invalid/news' }, outputDir, env });
  assert.deepEqual(env, {});
  assert.equal(create.mock.callCount(), 1);
  assert.equal(create.mock.calls[0].arguments[0].proxy.server, 'http://proxy.invalid:8080');
  assert.equal(await readFile(path.join(outputDir, 'poltava.html'), 'utf8'), 'proxied');
  assert.equal(await readFile(path.join(outputDir, 'cherkasy.html'), 'utf8'), 'direct');
});

test('strict CI fetching rejects diagnostic HTML and redacts upstream failures', async t => {
  const outputDir = await workspace(t);
  const githubOutput = path.join(await workspace(t), 'step-output');
  const warn = t.mock.method(console, 'warn', () => {});
  const env = { FETCH_STRICT: '1', MAX_FETCH_RETRY: '1', GITHUB_OUTPUT: githubOutput };
  t.mock.method(getRegion('poltava'), 'fetch', async () => ({
    ok: false, html: 'diagnostic', reason: 'sensitive response',
  }));
  await assert.rejects(fetchRegions({ sources, onlyRegion: 'poltava', outputDir, env }), /No valid snapshot/);
  assert.equal(await readFile(githubOutput, 'utf8'), 'failure=response\n');
  assert.doesNotMatch(JSON.stringify(warn.mock.calls), /sensitive/);
  assert.deepEqual(await readdir(outputDir), []);
});

test('strict fetching reports only known snapshot reasons and lookup codes', async t => {
  const outputDir = await workspace(t);
  const warn = t.mock.method(console, 'warn', () => {});
  const id = 'ivano-frankivsk';
  const run = () => fetchRegions({
    sources: { [id]: 'https://example.invalid/private' }, onlyRegion: id, outputDir, env: { FETCH_STRICT: '1' },
  });
  t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  await assert.rejects(run(), /No valid snapshot/);
  assert.match(warn.mock.calls.at(-1).arguments[0], /SNAPSHOT \| 1\/1 \| MISSING_QUEUE_SCHEDULE/);
  const lookup = new Error('Public schedule unavailable');
  t.mock.method(getRegion(id), 'fetch', async () => { throw lookup; });
  for (const [code, expected] of [['LOOKUP_EMPTY', 'LOOKUP_EMPTY'], ['private', 'LOOKUP_FAILED']]) {
    lookup.code = code;
    await assert.rejects(run(), /No valid snapshot/);
    assert.ok(warn.mock.calls.at(-1).arguments[0].includes(` | ${expected} |`));
  }
  assert.doesNotMatch(JSON.stringify(warn.mock.calls), /private|Public schedule unavailable/);
  assert.deepEqual(await readdir(outputDir), []);
});

test('a plugin can cap retries across a multi-request snapshot', async t => {
  const outputDir = await workspace(t);
  const id = 'ivano-frankivsk';
  const fetch = t.mock.method(getRegion(id), 'fetch', async () => ({ ok: false, html: '' }));
  const env = { FETCH_STRICT: '1', MAX_FETCH_RETRY: '3', FETCH_BACKOFF_MS: '1' };
  await assert.rejects(fetchRegions({ sources: { [id]: 'fixture' }, onlyRegion: id, outputDir, env }), /No valid snapshot/);
  assert.equal(fetch.mock.callCount(), 1);
});

const pageSources = {
  zhytomyr: 'https://example.invalid/zhytomyr',
  zaporizhzhia: 'https://example.invalid/zaporizhzhia',
};
const sharedProxy = 'http://proxy.invalid:8080';

async function mockPageRequests(t, status = 200) {
  const { request } = await import('playwright');
  const direct = t.mock.method(globalThis, 'fetch', async () => new Response('direct'));
  const get = t.mock.fn(async () => ({
    status: () => status, text: async () => 'proxy', body: async () => Buffer.from('proxy'),
  }));
  const dispose = t.mock.fn();
  const create = t.mock.method(request, 'newContext', async () => ({ get, dispose }));
  return { direct, get, create, dispose };
}

for (const granted of [[], ['zhytomyr'], ['zaporizhzhia'], Object.keys(pageSources)]) {
  test('local batch sends only ' + (granted.join(' and ') || 'no pages') + ' through the shared proxy', async t => {
    const outputDir = await workspace(t);
    const { direct, get, create, dispose } = await mockPageRequests(t);
    const env = { POLTAVA_PROXY_URL: sharedProxy, POLTAVA_PROXY_ENABLED: String(granted.length === 0) };
    for (const id of granted) env[id.toUpperCase() + '_PROXY_ENABLED'] = 'true';
    await fetchRegions({ sources: pageSources, outputDir, env });
    assert.deepEqual(env, {});
    assert.deepEqual(get.mock.calls.map(call => call.arguments[0]).sort(), granted.map(id => pageSources[id]).sort());
    assert.equal(create.mock.callCount(), granted.length);
    assert.equal(dispose.mock.callCount(), granted.length);
    for (const call of create.mock.calls) assert.equal(call.arguments[0].proxy.server, sharedProxy);
    assert.equal(direct.mock.callCount(), Object.keys(pageSources).length - granted.length);
    for (const id of Object.keys(pageSources)) {
      const html = await readFile(path.join(outputDir, id + '.html'), 'utf8');
      assert.equal(html, granted.includes(id) ? 'proxy' : 'direct');
    }
  });
}

for (const [id, url] of Object.entries(pageSources)) {
  test('matrix permission controls only the selected page for ' + id, async t => {
    const outputDir = await workspace(t);
    const { get, direct } = await mockPageRequests(t);
    for (const enabled of [false, true]) {
      const env = {
        REGION_SOURCE: url, REGION_PROXY_URL: sharedProxy, REGION_PROXY_ENABLED: String(enabled),
        [id.toUpperCase() + '_PROXY_ENABLED']: String(!enabled),
      };
      await fetchRegions({ sources: pageSources, onlyRegion: id, outputDir, env });
      assert.deepEqual(env, {});
      assert.equal(await readFile(path.join(outputDir, id + '.html'), 'utf8'), enabled ? 'proxy' : 'direct');
    }
    assert.deepEqual(await readdir(outputDir), [id + '.html']);
    assert.equal(get.mock.callCount(), 1);
    assert.equal(get.mock.calls[0].arguments[0], url);
    assert.equal(direct.mock.callCount(), 1);
  });

  test('a failed proxy GET is never retried or sent directly for ' + id, async t => {
    const outputDir = await workspace(t);
    const { get, direct } = await mockPageRequests(t, 503);
    const env = {
      REGION_PROXY_ENABLED: 'true', REGION_PROXY_URL: sharedProxy,
      FETCH_STRICT: '1', MAX_FETCH_RETRY: '3', FETCH_BACKOFF_MS: '0',
    };
    t.mock.method(Math, 'random', () => 0);
    await assert.rejects(fetchRegions({ sources: pageSources, onlyRegion: id, outputDir, env }), /No valid snapshot/);
    assert.equal(get.mock.callCount(), 1);
    assert.equal(get.mock.calls[0].arguments[0], url);
    assert.equal(direct.mock.callCount(), 0);
    assert.deepEqual(await readdir(outputDir), []);
  });
}

test('chernivtsi needs its own grant for the two schedule pages and always reads the bulletin directly', async t => {
  const { request } = await import('playwright');
  const outputDir = await workspace(t);
  const page = 'https://example.invalid/schedule';
  const bulletin = 'https://news.invalid/posts?area=1';
  const sources = { chernivtsi: page + '#bulletin=' + encodeURIComponent(bulletin) };
  t.mock.method(Date, 'now', () => Date.parse('2026-12-31T19:00:00Z'));
  let body = '<div id="gsv_t"><a href="?next">01.01.2027</a></div>';
  const direct = t.mock.method(globalThis, 'fetch', async url => new Response(url.href === page ? body : 'direct'));
  const get = t.mock.fn(async url => ({ status: () => 200, text: async () => url === page ? body : 'next' }));
  const dispose = t.mock.fn();
  t.mock.method(request, 'newContext', async () => ({ get, dispose }));
  const env = { POLTAVA_PROXY_URL: sharedProxy, POLTAVA_PROXY_ENABLED: 'true', FETCH_STRICT: '1' };
  await fetchRegions({ sources, outputDir, env: { ...env } });
  assert.deepEqual(direct.mock.calls.map(call => call.arguments[0].href), [page, page + '?next']);
  assert.equal(get.mock.callCount(), 0);

  await fetchRegions({ sources, outputDir, env: { ...env, CHERNIVTSI_PROXY_ENABLED: 'true' } });
  assert.deepEqual(get.mock.calls.map(call => call.arguments[0]), [page, page + '?next']);
  assert.equal(direct.mock.callCount(), 2);

  body = '<div id="gsv_24h_v2"></div>';
  await fetchRegions({ sources, outputDir, onlyRegion: 'chernivtsi',
    env: { REGION_PROXY_URL: sharedProxy, REGION_PROXY_ENABLED: 'true', FETCH_STRICT: '1' } });
  assert.deepEqual(get.mock.calls.slice(2).map(call => call.arguments[0]), [page]);
  assert.deepEqual(direct.mock.calls.slice(2).map(call => call.arguments[0].href), [bulletin]);
  assert.equal(dispose.mock.callCount(), 2);
});
