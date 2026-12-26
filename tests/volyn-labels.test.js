import assert from 'node:assert/strict';
import { test } from 'node:test';
import { labelFingerprint, printedDate, validateLabels } from '../plugins/regions/volyn/labels.js';

// Synthetic monospaced digits. No source pixels are stored in the test.
const glyphs = {
  0: [14, 27, 27, 27, 27, 27, 14],
  1: [14, 22, 6, 6, 6, 6, 31],
  2: [14, 27, 3, 6, 12, 24, 31],
  3: [14, 27, 3, 6, 3, 27, 14],
  4: [2, 6, 10, 10, 31, 31, 2],
  5: [31, 24, 30, 31, 1, 27, 14],
  6: [14, 27, 24, 31, 25, 27, 14],
  7: [31, 3, 2, 6, 4, 4, 12],
  8: [14, 27, 27, 14, 25, 27, 14],
  9: [14, 27, 27, 31, 3, 27, 14],
};

function dateImage(label) {
  const width = 400;
  const data = Buffer.alloc(4 * width * 206, 255);
  let start = 162;
  for (const c of label) {
    const rows = c === '.' ? [1] : glyphs[c];
    for (let j = 0; j < rows.length; j++) {
      for (let i = 0; i < 5; i++) {
        if (!(rows[j] & (16 >> i))) continue;
        const x = start + (c === '.' ? 0 : i * 4);
        for (let y = 197 - (rows.length - j) * 4; y < 197 - (rows.length - j - 1) * 4; y++) {
          for (let dx = 0; dx < 4; dx++) data[(width * y + x + dx) * 4] = 0;
        }
      }
    }
    start += c === '.' ? 8 : 23;
  }
  return { width, data };
}

test('region volyn distinguishes similar digits and rejects incomplete dates', () => {
  for (const day of ['03', '04', '05', '06', '07', '08', '09', '21', '26']) {
    assert.equal(printedDate(dateImage(day + '.12.2026')), '2026-12-' + day);
  }
  assert.throws(() => printedDate(dateImage('21.12.202')));
  assert.throws(() => printedDate(dateImage('21.12.2026.')));
  const bad = dateImage('21.12.2026');
  bad.data[(bad.width * 160 + 163) * 4] = 0;
  assert.throws(() => printedDate(bad));
});

test('region volyn verifies both axes and the legend separately from changing cells', () => {
  const image = { width: 1750, data: Buffer.alloc(1750 * 2250 * 4, 255) };
  const original = labelFingerprint(image);
  assert.throws(() => validateLabels(image, '2026-12-21'), /layout/);
  for (const [x, y] of [[300, 360], [400, 1250], [112, 560], [20, 1350], [615, 2110]]) {
    const index = 4 * (image.width * y + x);
    image.data[index] = 0;
    assert.notEqual(labelFingerprint(image), original);
    image.data[index] = 255;
  }
  image.data[(image.width * 420 + 180) * 4] = 0;
  assert.equal(labelFingerprint(image), original);
});
