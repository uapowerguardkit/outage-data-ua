import childProcess from 'node:child_process';
import { width } from './digits.js';

// Only the card body goes to the offline recognizer. Enlarge the small print
// and add a white margin so the first and last letters are not cropped.
function cardImage(pixels, x, y, threshold) {
  const scale = 4;
  const stride = 148 * scale;
  const height = 119 * scale;
  const image = Buffer.alloc(stride * height, 255);
  for (let row = 0; row < 99; row++) {
    for (let col = 0; col < 128; col++) {
      if (pixels[(y + 31 + row) * width + x + col] >= threshold) continue;
      const offset = ((row + 10) * stride + col + 10) * scale;
      for (let i = 0; i < scale; i++) image.fill(0, offset + i * stride, offset + i * stride + scale);
    }
  }
  return Buffer.concat([Buffer.from(`P5\n${stride} ${height}\n255\n`), image]);
}

export function verifyNotice(pixels, x, y, lines) {
  if (lines.some(([top, bottom], i) =>
    Math.abs(top - y - [42, 65, 89][i]) > 2 || Math.abs(bottom - top - 15) > 2)) {
    throw new Error('Unexpected notice layout');
  }
  for (const threshold of [100, 85, 115, 130]) {
    const result = childProcess.spawnSync('tesseract', ['stdin', 'stdout', '-l', 'ukr', '--psm', '6'], {
      input: cardImage(pixels, x, y, threshold), encoding: 'utf8', timeout: 3000, maxBuffer: 16384,
      env: { PATH: process.env.PATH, OMP_THREAD_LIMIT: '1' },
    });
    if (result.status !== 0) throw new Error('Text recognition unavailable');
    if (/^відключень\s+не\s+прогнозується[.!]?$/iu.test(result.stdout.trim())) return;
  }
  throw new Error('Unconfirmed full-day supply');
}
