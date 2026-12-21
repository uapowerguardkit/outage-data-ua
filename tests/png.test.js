import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PNG } from 'pngjs';
import { decodePng } from '../scripts/lib/schedule.js';
import { maxImageBytes } from '../scripts/lib/png.js';

const data = Buffer.from([255, 255, 255, 255, 22, 33, 44, 255]);
const sample = { data, width: 2, height: 1 };
const png = PNG.sync.write(sample);
const read = bytes => decodePng(bytes.toString('base64'), 2, 1);

test('PNG input validates dimensions, expands RGB and preserves RGBA color channels', () => {
  for (const colorType of [2, 6]) {
    assert.deepEqual(read(PNG.sync.write(sample, { colorType })), sample);
  }
  assert.throws(() => decodePng(png.toString('base64'), 1, 2), /Unsupported/);
  const massive = Buffer.from(png);
  massive.writeUInt32BE(8_000_001, 16);
  assert.throws(() => decodePng(massive.toString('base64'), 8_000_001, 1), /Unsupported/);
});

test('PNG input fails closed for missing, noncanonical and oversized payloads', () => {
  for (const body of [null, '', '!', 'data:image/png;base64,' + png.toString('base64'),
    png.toString('base64') + ' ', 'A'.repeat(4 * Math.ceil(maxImageBytes / 3) + 1)]) {
    assert.throws(() => decodePng(body, 2, 1), /schedule image/);
  }
});

test('PNG input rejects bad checksums, extra chunks, interlacing and transparency', () => {
  for (const byte of [0, 28, 29, png.length - 6, png.length - 1]) {
    const damaged = Buffer.from(png);
    damaged[byte] ^= 1;
    assert.throws(() => read(damaged));
  }
  assert.throws(() => read(png.subarray(0, -12)));
  assert.throws(() => read(Buffer.concat([png, png])));
  assert.throws(() => read(Buffer.concat([png.subarray(0, 33), png.subarray(8)])));
  const pixels = Buffer.from(data);
  pixels[3] = 0;
  assert.throws(() => read(PNG.sync.write({ ...sample, data: pixels })), /Corrupt/);
});
