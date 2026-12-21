import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { configuredSources, fetchMatrix, secretKeys } from '../scripts/lib/region-config.mjs';
import { plugins } from '../scripts/lib/regions.js';

const legacy = JSON.stringify({ kyiv: 'old-value', 'old-region': 'legacy-value' });

test('matrix derives keys without emitting secrets and restricts dispatch to known IDs', () => {
  const env = { REGION_SOURCES_JSON: legacy, KYIV_SOURCE: 'new-value', POLTAVA_PROXY_URL: 'private-value' };
  const cli = fileURLToPath(new URL('../scripts/list_regions.mjs', import.meta.url));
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
