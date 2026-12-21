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
