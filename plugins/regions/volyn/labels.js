import { createHash } from 'node:crypto';

// The two time axes, paired queue columns and the legend have fixed pixels.
// A rearranged row, swapped legend or new font requires a fresh visual review.
const layout = 'fc188192959884281720a10154b9c0922de079f00c16c9eb2484367000aff9f2';

export function labelFingerprint({ width, data }) {
  const hash = createHash('sha256');
  function rectangle(x, y, w, h) {
    for (let row = y; row < y + h; row++) {
      const start = (row * width + x) * 4;
      hash.update(data.subarray(start, start + w * 4));
    }
  }
  for (const y of [350, 1241]) {
    rectangle(15, y, 1718, 67);
    rectangle(15, y + 70, 158, 717);
  }
  rectangle(535, 2085, 830, 80);
  return hash.digest('hex');
}

// Check the printed date independently of the archive. Each digit occupies
// a 5 × 7 grid. '?' allows a stroke edge to shift across a bin boundary.
const digits = [
  '.###. ##.## ##.?# ##.?# ##.?# ##.## .###.',
  '.##?. #?#?. ..#?. ..#?. ..#?. ..#?. #####',
  '.###. ##.## ...## ..?#. .##.. ##... #####',
  '.###. ##.## ...## ..##. ...## ##.## .###.',
  '...#. ..##. .#.#. .#.#. ##### ##### ...#.',
  '##### ##... ####. ##### ....# ##.## .###.',
  '.###. ##.#? ##... ##### ##.?# ##.## .###.',
  '##### ...## ...#. ..##. ..#.. .?#.. .##..',
  '.###. ##.## ##.## .###. ##..# ##.## .###.',
  '.###. ##.## ##.## ##### ...## ##.## .###.',
].map(pattern => pattern.replaceAll(' ', ''));

function digit(left, right, top, bottom, ink) {
  const w = right - left;
  const h = bottom - top;
  if (w < 17 || w > 22 || h !== 28) throw new Error('Invalid date digit');
  let mask = '';
  for (let j = 0; j < 7; j++) {
    for (let i = 0; i < 5; i++) {
      const start = left + Math.floor(i * w / 5);
      const end = left + Math.floor((i + 1) * w / 5);
      let count = 0;
      for (let y = top + j * 4; y < top + (j + 1) * 4; y++) {
        for (let x = start; x < end; x++) if (ink(x, y)) count++;
      }
      mask += count >= (end - start) * 2 ? '#' : '.';
    }
  }
  const matches = digits.flatMap((pattern, i) =>
    [...pattern].every((value, k) => value === '?' || mask[k] === value) ? [i] : []);
  if (matches.length !== 1) throw new Error('Unknown or ambiguous date digit');
  return String(matches[0]);
}

export function printedDate({ data, width }) {
  const ink = (x, y) => data[(y * width + x) * 4] < 130;
  let left;
  let top = 206;
  let bottom = 160;
  let label = '';
  for (let x = 154; x < 380; x++) {
    let occupied = false;
    for (let y = 160; y < 206; y++) {
      if (!ink(x, y)) continue;
      occupied = true;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
    if (occupied) {
      left ??= x;
    } else if (left !== undefined) {
      const dot = x - left >= 4 && x - left <= 6 && bottom - top >= 4 && bottom - top <= 6 && bottom === 197;
      label += dot ? '.' : digit(left, x, top, bottom, ink);
      left = undefined;
      top = 206;
      bottom = 160;
    }
  }
  if (left !== undefined || !/^\d{2}\.\d{2}\.\d{4}$/.test(label)) throw new Error('Missing schedule date');
  return label.split('.').reverse().join('-');
}

export function validateLabels(image, date) {
  if (labelFingerprint(image) !== layout) throw new Error('Unrecognized schedule layout');
  if (printedDate(image) !== date) throw new Error('Schedule date mismatch');
}
