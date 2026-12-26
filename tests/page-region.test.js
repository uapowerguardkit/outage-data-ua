import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageRegion } from '../plugins/regions/shared/page.js';

test('single-page plugins use only their configured address and suppress unusable snapshots', async () => {
  const url = 'https://example.invalid/example';
  const parse = () => {};
  const plugin = pageRegion({ id: 'sample', affiliation: 'Область', parse });
  assert.equal(plugin.parse, parse);
  assert.equal(plugin.skipInitialError, true);
  for (const [status, body, ok] of [[200, 'text', true], [200, '   ', false], [503, 'message', false]]) {
    const request = async (target, options) => {
      assert.equal(url, target);
      assert.deepEqual(options, { encoding: 'utf-8' });
      return { status, body };
    };
    assert.deepEqual(await plugin.fetch({ url, request }), { ok, html: ok ? body : '' });
  }
});

test('page plugins distinguish a primary proxy route from a direct request with a proxy fallback', async () => {
  for (const [config, expected] of [
    [{ usesProxy: true }, { route: 'proxy' }],
    [{ fallback: 'proxy' }, { fallback: 'proxy' }],
  ]) {
    const plugin = pageRegion({ id: 'sample', ...config });
    assert.equal(plugin.usesProxy, true);
    const request = async (_, options) => {
      assert.deepEqual(options, { encoding: 'utf-8', ...expected });
      return { status: 200, body: 'text' };
    };
    assert.deepEqual(await plugin.fetch({ url: 'fixture', request }), { ok: true, html: 'text' });
  }
});
