import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PNG } from 'pngjs';
import { decodePng } from '../scripts/lib/schedule.js';
import { maxImageBytes, PngError, validatePng } from '../scripts/lib/png.js';

const data = Buffer.from([255, 255, 255, 255, 22, 33, 44, 255]);
const sample = { data, width: 2, height: 1 };
const png = PNG.sync.write(sample);
const read = bytes => decodePng(bytes.toString('base64'), 2, 1);
const size = { width: 2, height: 1 };

function invalid(bytes, code, expected = size) {
  assert.throws(() => validatePng(bytes.toString('base64'), expected),
    error => error instanceof PngError && error.code === code);
}

test('PNG download checks exact size pairs and leaves CRC and pixel checks to the decoder', () => {
  const allowed = [{ width: 1, height: 2 }, size];
  assert.deepEqual(validatePng(png.toString('base64'), allowed), png);
  invalid(png, 'INVALID_PNG_FORMAT', [{ width: 2, height: 2 }, { width: 1, height: 1 }]);
  for (const index of [29, png.length - 1]) {
    const damaged = Buffer.from(png);
    damaged[index] ^= 1;
    assert.deepEqual(validatePng(damaged.toString('base64'), size), damaged);
    assert.throws(() => read(damaged), /Corrupt/);
  }
});

test('PNG download distinguishes short bodies, wrong signatures and unsupported headers', () => {
  for (const length of [0, 1, 2, 3, 56]) invalid(png.subarray(0, length), 'INVALID_PNG_SIZE');
  invalid(Buffer.alloc(57, 32), 'INVALID_PNG_SIGNATURE');
  for (const index of [11, 12, 24, 25, 26, 27, 28]) {
    const damaged = Buffer.from(png);
    damaged[index] ^= 1;
    invalid(damaged, 'INVALID_PNG_FORMAT');
  }
});

test('PNG download requires complete image data and exactly one terminal chunk', () => {
  for (const length of [57, png.length - 12, png.length - 1]) {
    invalid(png.subarray(0, length), 'INCOMPLETE_PNG');
  }
  const oversizedChunk = Buffer.from(png);
  oversizedChunk.writeUInt32BE(0xffffffff, 33);
  invalid(oversizedChunk, 'INCOMPLETE_PNG');
  const emptyChunk = Buffer.concat([Buffer.alloc(4), Buffer.from('IDAT'), Buffer.alloc(4)]);
  invalid(Buffer.concat([png.subarray(0, 33), emptyChunk, png.subarray(-12)]), 'INCOMPLETE_PNG');
  const extra = count => Buffer.concat([png.subarray(0, 33), ...Array(count).fill(emptyChunk), png.subarray(33)]);
  assert.deepEqual(validatePng(extra(1).toString('base64'), size), extra(1));
  invalid(extra(4095), 'INVALID_PNG_FORMAT');
  invalid(Buffer.concat([png, png.subarray(-12)]), 'INVALID_PNG_FORMAT');
  invalid(Buffer.concat([png.subarray(0, 33), png.subarray(8)]), 'INVALID_PNG_FORMAT');
});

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
