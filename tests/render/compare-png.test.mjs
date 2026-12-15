import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PNG } from 'pngjs';
import { sameRendering } from './compare-png.mjs';

function background({ width = 4, count = 0, blue = 247, alpha = 255 } = {}) {
  const png = new PNG({ width, height: 1 });
  for (let i = 0; i < width; i++) {
    png.data.set(i < count ? [246, 248, blue, alpha] : [246, 248, 251, 255], 4 * i);
  }
  return PNG.sync.write(png);
}

test('accept only small RGB variations between independent Chromium captures', () => {
  const original = background();
  const noise = background({ count: 3 });
  assert.ok(sameRendering(original, noise));
  assert.ok(sameRendering(noise, original));
  assert.ok(!sameRendering(original, background({ count: 4 })));
  assert.ok(!sameRendering(original, background({ count: 1, blue: 246 })));
  assert.ok(!sameRendering(original, background({ count: 1, alpha: 254 })));
  assert.ok(!sameRendering(original, background({ width: 5 })));
  assert.throws(() => sameRendering(original, original.subarray(0, 20)));
});
