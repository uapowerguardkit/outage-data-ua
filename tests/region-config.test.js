import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { configuredSources, fetchMatrix, proxyPolicy, secretKeys } from '../scripts/lib/region-config.js';
import { plugins } from '../scripts/lib/regions.js';

const legacy = JSON.stringify({ kyiv: 'old-value', 'old-region': 'legacy-value' });

test('matrix derives keys without emitting secrets and restricts dispatch to known IDs', () => {
  const env = { REGION_SOURCES_JSON: legacy, KYIV_SOURCE: 'new-value', POLTAVA_PROXY_URL: 'private-value' };
  const cli = fileURLToPath(new URL('../scripts/list-regions.js', import.meta.url));
  const output = execFileSync(process.execPath, [cli, '--matrix'], { env, encoding: 'utf8' });
  assert.doesNotMatch(output, /value/);
  const matrix = JSON.parse(output);
  assert.deepEqual(matrix.map(row => row.region), [...plugins.map(p => p.id), 'old-region']);
  assert.equal(matrix.find(row => row.region === 'kyiv').hasLegacy, true);
  assert.equal(matrix.find(row => row.region === 'poltava').usesProxy, true);
  assert.deepEqual(fetchMatrix({ REGION: 'kyiv-region' }), [{
    region: 'kyiv-region', browser: true, usesProxy: false, hasLegacy: false,
    sourceKey: 'KYIV_REGION_SOURCE', proxyKey: 'KYIV_REGION_PROXY_URL', proxyFlag: 'KYIV_REGION_PROXY_ENABLED',
  }]);
  assert.throws(() => fetchMatrix({ REGION: 'unregistered' }), /Unknown region/);
  assert.throws(() => fetchMatrix({ REGION_SOURCES_JSON: '{"../bad":"x"}' }), /Invalid region/);
  assert.throws(() => secretKeys('github-admin'), /prefix/);
  assert.throws(() => secretKeys('7west'), /prefix/);
});

test('regional sources override the legacy map and matrix credentials apply only to the selected region', () => {
  const env = { KYIV_SOURCE: 'new', REGION_SOURCES_JSON: legacy, REGION_SOURCE: 'matrix', CHERKASY_SOURCE: 'ck' };
  assert.deepEqual(configuredSources(env), { kyiv: 'new', cherkasy: 'ck', 'old-region': 'legacy-value' });
  assert.deepEqual(configuredSources(env, 'odesa'), { odesa: 'matrix' });
  assert.deepEqual(configuredSources({ KYIV_SOURCE: 'new' }, 'kyiv-region'), {});
  assert.deepEqual(configuredSources({ REGION_SOURCES_JSON: legacy, KYIV_SOURCE: '' }, 'kyiv'), { kyiv: 'old-value' });
  assert.deepEqual(configuredSources({}), {});
  assert.throws(() => configuredSources({ REGION_SOURCES_JSON: 'private-value' }), /^Error: Invalid REGION_SOURCES_JSON$/);
});

test('only approved regions share a proxy key, each with its own permission', () => {
  const env = {
    REGION_SOURCES_JSON: JSON.stringify({ 'zhytomyr-legacy': 'legacy-value', 'old-region': 'old-value' }),
    POLTAVA_PROXY_URL: 'private-value',
    POLTAVA_PROXY_ENABLED: 'true',
  };
  const matrix = fetchMatrix(env);
  const approved = ['chernivtsi', 'khmelnytskyi', 'poltava', 'rivne', 'sumy', 'zaporizhzhia', 'zhytomyr'];
  assert.deepEqual(matrix.filter(row => row.proxyKey === 'POLTAVA_PROXY_URL').map(row => row.region).sort(), approved);
  assert.doesNotMatch(JSON.stringify(matrix), /value/);
  for (const region of approved) {
    const [row] = fetchMatrix({ ...env, REGION: region });
    assert.equal(row.usesProxy, true);
    assert.equal(row.proxyKey, 'POLTAVA_PROXY_URL');
    assert.equal(row.proxyFlag, region.toUpperCase() + '_PROXY_ENABLED');
    assert.equal(row.sourceKey, region.toUpperCase() + '_SOURCE');
  }
  for (const region of ['zhytomyr-legacy', 'old-region', 'volyn']) {
    const [row] = fetchMatrix({ ...env, REGION: region });
    assert.equal(row.usesProxy, false);
    assert.notEqual(row.proxyKey, 'POLTAVA_PROXY_URL');
  }
});

test('only fallback regions may request a proxy retry, with no up-front proxy pages', () => {
  for (const { id } of plugins) {
    const { pages, canFallback, timeoutRecoveryMs } = proxyPolicy(id);
    assert.equal(timeoutRecoveryMs, ['rivne', 'khmelnytskyi'].includes(id) ? 12_000 : undefined);
    if (id === 'sumy' || ['rivne', 'khmelnytskyi'].includes(id)) {
      assert.equal(pages, undefined);
      assert.equal(typeof canFallback, 'function');
    } else {
      assert.equal(canFallback, undefined);
    }
  }
});

test('fallback page grants match only the configured URL and exact list pagination', () => {
  const { canFallback: khmelnytskyi } = proxyPolicy('khmelnytskyi');
  const { canFallback: rivne } = proxyPolicy('rivne');
  const { canFallback: sumy } = proxyPolicy('sumy');
  const base = new URL('https://example.invalid/list?size=10');
  for (const rule of [rivne, khmelnytskyi, sumy]) {
    assert.equal(rule(base, new URL(base), 'utf-8'), true);
    assert.equal(rule(base, base, 'base64'), false);
    for (const path of ['/other', '?size=20', '?size=10&page=1', '?size=10&page=4',
      '?size=10&page=2&page=3', '?size=10&page=2&x=1', '?page=2', '//other.invalid/list?size=10']) {
      assert.equal(rule(base, new URL(path, base), 'utf-8'), false);
    }
  }
  for (const page of [2, 3]) {
    const next = new URL('?size=10&page=' + page, base);
    assert.equal(khmelnytskyi(base, next, 'utf-8'), false);
    assert.equal(rivne(base, next, 'utf-8'), false);
    assert.equal(sumy(base, next, 'utf-8'), true);
    assert.equal(sumy(base, next, 'base64'), false);
  }
  assert.equal(base.search, '?size=10');
});

test('only Sumy may retry a bare PNG path on the original server', () => {
  const base = new URL('https://example.invalid/list');
  const { canFallback } = proxyPolicy('sumy');
  const image = new URL('/img/sample.png', base);
  assert.equal(canFallback(base, image, 'base64'), true);
  assert.equal(canFallback(base, image, 'utf-8'), false);
  assert.equal(proxyPolicy('rivne').canFallback(base, image, 'base64'), false);
  for (const path of ['/img/sample.jpg', '/img/sample.png?x=1', '/img/sample.png?', '/img/sample.png#part',
    '//other.invalid/sample.png', '//guest@example.invalid/sample.png', '//example.invalid:8443/sample.png',
    'http://example.invalid/sample.png']) {
    assert.equal(canFallback(base, new URL(path, base), 'base64'), false);
  }
});
