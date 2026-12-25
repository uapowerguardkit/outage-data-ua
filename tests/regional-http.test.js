import assert from 'node:assert/strict';
import { test } from 'node:test';
import { request as playwright } from 'playwright';
import { PNG } from 'pngjs';
import { proxyPolicy } from '../scripts/lib/region-config.js';
import { createRegionalHttp } from '../scripts/lib/regional-http.js';

const source = 'https://example.invalid/schedule';
const proxyUrl = 'http://proxy.invalid:8080';

test('proxy routing needs both an explicit request and a maintainer grant', async t => {
  const direct = t.mock.method(globalThis, 'fetch', async () => new Response('direct'));
  const get = t.mock.fn(async () => ({ status: () => 200, text: async () => 'proxy' }));
  const dispose = t.mock.fn();
  const create = t.mock.method(playwright, 'newContext', async () => ({ get, dispose }));
  const disabled = createRegionalHttp({ source, proxyUrl });
  assert.equal((await disabled.request('/x', { route: 'proxy' })).body, 'direct');
  assert.equal(create.mock.callCount(), 0);
  await disabled.close();

  const http = createRegionalHttp({ source, proxyUrl, proxyEnabled: true });
  assert.equal((await http.request('/x')).body, 'direct');
  assert.equal((await http.request('/x', { route: 'direct' })).body, 'direct');
  assert.equal(create.mock.callCount(), 0);
  for (const call of direct.mock.calls) assert.equal(call.arguments[1].redirect, 'error');
  assert.equal((await http.request('/x', { route: 'proxy' })).body, 'proxy');
  assert.equal(get.mock.calls[0].arguments[1].maxRedirects, 0);
  await http.close();
  await http.close();
  assert.equal(dispose.mock.callCount(), 1);
  await assert.rejects(http.request('/x'), /closed/);
});

test('a scoped client rejects other origins, credentials, overrides and unbounded timeouts before I/O', async t => {
  const create = t.mock.method(playwright, 'newContext', async () => assert.fail('unexpected proxy'));
  const direct = t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected direct request'));
  const http = createRegionalHttp({ source, proxyUrl, proxyEnabled: true });
  const route = 'proxy';
  for (const url of ['//elsewhere.invalid/', 'http://example.invalid/', 'https://example.invalid:8443/',
    'https://user@example.invalid/', 'file:///tmp/test', 'https://example.invalid.elsewhere.invalid/']) {
    await assert.rejects(http.request(url, { route }), /destination/);
  }
  for (const key of ['Host', 'proxy-authorization', 'Proxy-Connection']) {
    await assert.rejects(http.request('/', { route, headers: { [key]: 'override' } }), /header/);
  }
  await assert.rejects(http.request('/', { route, method: 'CONNECT' }), /method/);
  await assert.rejects(http.request('/', { route, timeoutMs: 0 }), /timeout/);
  await assert.rejects(http.request('/', { route, timeoutMs: 60_001 }), /timeout/);
  await assert.rejects(http.request('/', { route: 'other' }), /route/);
  assert.equal(create.mock.callCount() + direct.mock.callCount(), 0);
  await http.close();
});

test('a failing or missing proxy does not leak configuration or retry directly', async t => {
  const direct = t.mock.method(globalThis, 'fetch', async () => assert.fail('direct fallback'));
  const get = t.mock.fn(async () => { throw new Error(proxyUrl); });
  const create = t.mock.method(playwright, 'newContext', async () => ({ get, dispose: async () => {} }));
  const http = createRegionalHttp({ source, proxyUrl, proxyEnabled: true });
  const route = 'proxy';
  const result = await Promise.allSettled(Array.from({ length: 17 }, () => http.request('/', { route })));
  assert.equal(create.mock.callCount(), 1);
  assert.equal(get.mock.callCount(), 16);
  assert.ok(result.every(item => item.status === 'rejected' && !item.reason.message.includes('invalid')));
  assert.match(result.at(-1).reason.message, /limit/);
  const missing = createRegionalHttp({ source, proxyEnabled: true });
  await assert.rejects(missing.request('/', { route }), /unavailable/);
  assert.equal(direct.mock.callCount(), 0);
  await Promise.all([http.close(), missing.close()]);
});

test('legacy pages are decoded to the same text on both routes', async t => {
  const bytes = Uint8Array.from([0xd7, 0xe5, 0xf0, 0xe3, 0xe0, 0x20, 0x31]);
  const direct = t.mock.method(globalThis, 'fetch', async () => new Response(bytes));
  t.mock.method(playwright, 'newContext', async () => ({
    get: async () => ({ status: () => 200, body: async () => bytes }),
    dispose: async () => {},
  }));
  const http = createRegionalHttp({ source, proxyUrl, proxyEnabled: true });
  t.after(() => http.close());
  await assert.rejects(http.request('/', { encoding: 'invalid' }), /encoding/);
  assert.equal(direct.mock.callCount(), 0);
  for (const route of ['direct', 'proxy']) {
    const { body } = await http.request('/', { route, encoding: 'windows-1251' });
    assert.equal(body, 'Черга 1');
  }
});

test('shared proxy grants permit one exact page GET even under concurrent failures', async t => {
  const direct = t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected fallback'));
  const get = t.mock.fn(async () => { throw new Error('network failure'); });
  t.mock.method(playwright, 'newContext', async () => ({ get, dispose: async () => {} }));
  const http = createRegionalHttp({ source, proxyUrl, proxyEnabled: true, proxyPages: [''] });
  t.after(() => http.close());
  const route = 'proxy';
  await assert.rejects(http.request('/other', { route }), /configured page/);
  await assert.rejects(http.request('?extra=1', { route }), /configured page/);
  await assert.rejects(http.request(source, { method: 'POST', route }), /configured page/);
  await assert.rejects(http.request(source, { headers: { 'x-test': 'a' }, route }), /configured page/);
  const outcomes = await Promise.allSettled([http.request(source, { route }), http.request(source, { route })]);
  assert.match(outcomes[0].reason.message, /failed/);
  assert.match(outcomes[1].reason.message, /limit/);
  assert.equal(get.mock.callCount(), 1);
  assert.equal(direct.mock.callCount(), 0);
});

test('binary snapshots keep identical bytes on direct and permitted proxy routes', async t => {
  const bytes = Buffer.from([0x89, 0, 13, 10, 255, 127]);
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes));
  t.mock.method(playwright, 'newContext', async () => ({
    get: async () => ({ status: () => 200, body: async () => bytes }),
    dispose: async () => {},
  }));
  const http = createRegionalHttp({ source, proxyUrl, proxyEnabled: true });
  t.after(() => http.close());
  for (const route of ['direct', 'proxy']) {
    const result = await http.request('/image', { encoding: 'base64', route });
    assert.deepEqual(result, { status: 200, body: bytes.toString('base64') });
  }
});

test('oversized streamed images are rejected before consuming the whole response', async t => {
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); },
    cancel() { cancelled = true; },
  });
  t.mock.method(globalThis, 'fetch', async () => new Response(stream));
  const http = createRegionalHttp({ source });
  t.after(() => http.close());
  await assert.rejects(http.request('/image', { encoding: 'base64' }), /request failed/);
  assert.equal(cancelled, true);
});

test('image grants are exact, limited to two direct downloads and never sent on the wire', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('abc'));
  const image = 'https://media.invalid/photo';
  const configured = source + '#images=media.invalid,other.invalid';
  const http = createRegionalHttp({ source: configured, proxyUrl, proxyEnabled: true });
  const binary = { encoding: 'base64' };
  for (const path of ['https://sub.media.invalid/', 'https://media.invalid.example/', 'https://media.invalid:8443/',
    'http://media.invalid/', 'https://user@media.invalid/']) {
    await assert.rejects(http.request(path, binary), /destination/);
  }
  for (const options of [{ encoding: 'utf-8' }, { method: 'POST' }, { route: 'proxy' }, { headers: { cookie: 'x' } }]) {
    await assert.rejects(http.request(image, { ...binary, ...options }), /destination/);
  }
  for (const options of [{ source }, { source: configured, proxyPages: [''] }, { source: source + '#images=*.invalid' }]) {
    await assert.rejects(createRegionalHttp(options).request(image, binary), /destination/);
  }
  assert.equal(fetch.mock.callCount(), 0);
  await http.request(configured);
  assert.equal(fetch.mock.calls[0].arguments[0].href, source);
  const attempts = await Promise.allSettled([image, 'https://other.invalid/b', image].map(url => http.request(url, binary)));
  assert.deepEqual(attempts.map(result => result.value?.body), ['YWJj', 'YWJj', undefined]);
  assert.match(attempts[2].reason.message, /limit/);
  assert.equal(fetch.mock.callCount(), 3);
  for (const call of fetch.mock.calls.slice(1)) {
    assert.equal(call.arguments[1].redirect, 'error');
    assert.deepEqual(call.arguments[1].headers, {});
  }
});

test('the optional bulletin grant covers exactly one complete URL, once', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('notice'));
  const bulletin = 'https://news.invalid/list?channel=1';
  const http = createRegionalHttp({ source: source + '#bulletin=' + encodeURIComponent(bulletin) });
  await assert.rejects(http.request(bulletin + '&more=1'), /destination/);
  await assert.rejects(http.request('https://news.invalid/other'), /destination/);
  await assert.rejects(http.request(bulletin, { route: 'proxy' }), /destination/);
  await assert.rejects(http.request(bulletin, { encoding: 'base64' }), /destination/);
  assert.equal((await http.request(bulletin)).body, 'notice');
  await assert.rejects(http.request(bulletin), /limit/);
  assert.equal(fetch.mock.callCount(), 1);
});

test('a two-page proxy grant reserves each exact URL once, even on failure', async t => {
  const direct = t.mock.method(globalThis, 'fetch', async () => new Response('notice'));
  const get = t.mock.fn(async () => { throw new Error('network failure'); });
  t.mock.method(playwright, 'newContext', async () => ({ get, dispose: async () => {} }));
  const bulletin = 'https://news.invalid/list';
  const configured = source + '#bulletin=' + encodeURIComponent(bulletin);
  const http = createRegionalHttp({ source: configured, proxyUrl, proxyEnabled: true, proxyPages: ['', '?next'] });
  t.after(() => http.close());
  const route = 'proxy';
  for (const path of ['/other', '?next=1', '?next&x=1']) {
    await assert.rejects(http.request(path, { route }), /configured page/);
  }
  await assert.rejects(http.request(bulletin, { route }), /destination/);
  await assert.rejects(http.request('?next', { route, method: 'POST' }), /configured page/);
  await assert.rejects(http.request('?next', { route, headers: { cookie: 'value' } }), /configured page/);
  for (const path of [configured, '?next']) {
    const results = await Promise.allSettled([http.request(path, { route }), http.request(path, { route })]);
    assert.match(results[0].reason.message, /failed/);
    assert.match(results[1].reason.message, /limit/);
  }
  await assert.rejects(http.request(source + '#other', { route }), /limit/);
  assert.deepEqual(get.mock.calls.map(call => call.arguments[0]), [source, source + '?next']);
  assert.equal(direct.mock.callCount(), 0);
  assert.equal((await http.request(bulletin)).body, 'notice');
  assert.equal(direct.mock.callCount(), 1);
});

test('malformed page grants do not expose the source through URL error metadata', () => {
  const invalid = 'invalid private value';
  assert.throws(() => createRegionalHttp({ source: invalid, proxyPages: ['', '?next'] }), error => {
    assert.equal(error.message, 'Invalid proxy page configuration');
    assert.equal(error.cause, undefined);
    assert.equal(error.base, undefined);
    assert.equal(error.input, undefined);
    assert.doesNotMatch(JSON.stringify(error), /private value/);
    return true;
  });
});

function regionalFallback(overrides) {
  return createRegionalHttp({
    source, region: 'rivne', proxyUrl, proxyEnabled: true,
    canFallback: proxyPolicy('rivne').canFallback, ...overrides,
  });
}

const fallback = { fallback: 'proxy' };

test('sumy does not retry other pages or a denied announcement request', async t => {
  const direct = t.mock.method(globalThis, 'fetch', async url =>
    new Response(null, { status: url.search === '?page=3' ? 403 : 503 }));
  const http = createRegionalHttp({ source, region: 'sumy', canRetryPage: proxyPolicy('sumy').canRetryPage });
  t.after(() => http.close());
  assert.equal((await http.request('?page=4', fallback)).status, 503);
  assert.equal((await http.request('?page=3', fallback)).status, 403);
  assert.equal(direct.mock.callCount(), 2);
});

test('only an approved GET can use fallback, after a transient failure of the same URL', async t => {
  const direct = t.mock.method(globalThis, 'fetch', async () => new Response('not ready', { status: 503 }));
  const get = t.mock.fn(async () => ({ status: () => 200, text: async () => 'ok' }));
  t.mock.method(playwright, 'newContext', async () => ({ get, dispose: async () => {} }));
  const http = regionalFallback();
  t.after(() => http.close());
  await assert.rejects(http.request(source, { route: 'proxy' }), /fallback only/);
  await assert.rejects(http.request(source, { fallback: 'other' }), /fallback/);
  await assert.rejects(http.request(source, { ...fallback, method: 'POST' }), /fallback/);
  await assert.rejects(http.request(source, { ...fallback, headers: { cookie: 'marker' } }), /fallback/);
  await assert.rejects(http.request('//other.invalid', fallback), /destination/);
  assert.equal(direct.mock.callCount(), 0);
  for (const path of ['/other', '?new=1']) assert.equal((await http.request(path, fallback)).status, 503);
  assert.equal((await http.request(source)).status, 503);
  assert.equal(get.mock.callCount(), 0);
  assert.equal((await http.request(source, fallback)).body, 'ok');
  assert.equal((await http.request(source, fallback)).status, 503);
  assert.equal(get.mock.callCount(), 1);
  const [target, options] = get.mock.calls[0].arguments;
  assert.equal(target, source);
  assert.deepEqual(options.headers, {});
  assert.equal(options.maxRedirects, 0);
  assert.equal(options.timeout, 6000);
});

test('concurrent direct timeouts share one fallback grant even when that fallback fails', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError(source, { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } });
  });
  const get = t.mock.fn(async () => { throw new Error(proxyUrl); });
  t.mock.method(playwright, 'newContext', async () => ({ get, dispose: async () => {} }));
  const http = regionalFallback();
  t.after(() => http.close());
  const results = await Promise.allSettled([http.request(source, fallback), http.request(source, fallback)]);
  assert.equal(get.mock.callCount(), 1);
  assert.deepEqual(results.map(r => r.reason.message).sort(),
    ['Regional HTTP request failed', 'Regional proxy request failed']);
  const errors = warn.mock.calls.map(c => c.arguments.join(' ')).join('\n');
  assert.equal(errors.match(/direct \| initial \| CONNECT_TIMEOUT/g).length, 2);
  assert.match(errors, /proxy \| fallback \| REQUEST_FAILED/);
  assert.doesNotMatch(errors, /invalid|schedule|https?:/i);
});

test('successful, denied, throttled, TLS and unknown responses never trigger proxy fallback', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const info = t.mock.method(console, 'log', () => {});
  const open = t.mock.method(playwright, 'newContext', async () => assert.fail('unexpected proxy'));
  let next;
  t.mock.method(globalThis, 'fetch', async () => {
    if (typeof next === 'string') throw new TypeError(source, { cause: { code: next } });
    return new Response('private', { status: next });
  });
  const http = regionalFallback();
  t.after(() => http.close());
  for (next of [200, 302, 401, 403, 404, 429]) assert.equal((await http.request(source, fallback)).status, next);
  for (next of ['ERR_TLS_CERT_ALTNAME_INVALID', 'private code', 'ENOTFOUND']) {
    await assert.rejects(http.request(source, fallback), /HTTP request failed/);
  }
  assert.equal(open.mock.callCount(), 0);
  const logs = [...warn.mock.calls, ...info.mock.calls].map(c => c.arguments.join(' ')).join('\n');
  assert.match(logs, /rivne \| GET \| direct \| initial \| OK \| \d+ms \| status=200 \| bytes=7/);
  for (const code of ['HTTP_429', 'TLS_ERROR', 'REQUEST_FAILED', 'DNS_NOT_FOUND']) assert.ok(logs.includes(code));
  assert.doesNotMatch(logs, /invalid|private|schedule|https?:/i);
});

test('a missing fallback secret is only required when recovery is attempted', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  let status = 200;
  t.mock.method(globalThis, 'fetch', async () => new Response('page', { status }));
  const http = regionalFallback({ proxyUrl: undefined });
  t.after(() => http.close());
  assert.equal((await http.request(source, fallback)).body, 'page');
  status = 504;
  await assert.rejects(http.request(source, fallback), /unavailable/);
  assert.match(warn.mock.calls.at(-1).arguments[0], /proxy \| fallback \| PROXY_UNAVAILABLE/);
});

test('unsupported PNG headers and chunks have distinct diagnostics without retrying', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const image = PNG.sync.write(new PNG({ width: 1, height: 1 }));
  const direct = t.mock.method(globalThis, 'fetch', async () => new Response(image));
  const http = regionalFallback({ region: 'sumy', canFallback: proxyPolicy('sumy').canFallback });
  t.after(() => http.close());
  const download = width => http.request('/private.png', { ...fallback, encoding: 'base64', png: { width, height: 1 } });
  await assert.rejects(download(2), /image request failed/);
  image.write('tEXt', 37);
  await assert.rejects(download(1), /image request failed/);
  assert.equal(direct.mock.callCount(), 2);
  assert.match(warn.mock.calls[0].arguments[0], /INVALID_PNG_HEADER/);
  assert.match(warn.mock.calls[1].arguments[0], /INVALID_PNG_CHUNKS/);
  assert.doesNotMatch(JSON.stringify(warn.mock.calls), /private|tEXt/);
});

test('short PNGs retry directly with safe byte counts and cannot consume a proxy grant', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const direct = t.mock.method(globalThis, 'fetch', async () => new Response('abc'));
  const open = t.mock.method(playwright, 'newContext', async () => assert.fail('unexpected proxy'));
  const http = regionalFallback({ region: 'sumy', canFallback: proxyPolicy('sumy').canFallback });
  t.after(() => http.close());
  const options = { ...fallback, encoding: 'base64', png: { width: 1, height: 1 } };
  await assert.rejects(http.request('/private.png', options), /image request failed/);
  assert.equal(direct.mock.callCount(), 2);
  assert.equal(open.mock.callCount(), 0);
  assert.equal(warn.mock.callCount(), 2);
  const messages = warn.mock.calls.map(call => call.arguments[0]);
  assert.match(messages[0], /PNG \| direct \| initial \| INVALID_PNG_SIZE \| \d+ms \| status=200 \| bytes=3/);
  assert.match(messages[1], /PNG \| direct \| retry \| INVALID_PNG_SIZE/);
  assert.doesNotMatch(messages.join(' '), /invalid\/|private|abc|YWJj/);
});
