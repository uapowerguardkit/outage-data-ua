import { createHash } from 'node:crypto';

export const imageSize = { width: 2020, height: 530 };

// Black ink only, covering the verified 00:00–23:30 headers, 1.1–6.2
// queue labels and date separators. Neither schedules nor dates are stored.
const labelHash = '277887a76cca82fd62a8ff91faa89622ca5045cbef27e760992cc18e357e8ae1';

export function labelFingerprint({ data, width }) {
  const hash = createHash('sha256');
  for (const [left, right, top, bottom] of [
    [202, 2010, 49, 121], [12, 195, 127, 515], [1334, 1338, 24, 36], [1356, 1360, 24, 36],
  ]) {
    const mask = Buffer.alloc((right - left) * (bottom - top));
    let i = 0;
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const p = (width * y + x) * 4;
        mask[i++] = Math.max(data[p], data[p + 1], data[p + 2]) < 128 ? 1 : 0;
      }
    }
    hash.update(mask);
  }
  return hash.digest('hex');
}

export function validateLabels(image) {
  if (labelFingerprint(image) !== labelHash) throw new Error('Unrecognized queue or time labels');
}

// The bold hours and date share 9×12 digit cells. Summing ink by row
// compensates for fractional horizontal placement of anti-aliased glyphs.
function digitProfile(sample) {
  return Array.from({ length: 12 }, (_, y) => {
    let ink = 0;
    let moment = 0;
    for (let x = 0; x < 9; x++) {
      const weight = 255 - sample(x, y);
      ink += weight;
      moment += x * weight;
    }
    return { ink, center: ink ? moment / ink : 0 };
  });
}

function matches(profile, reference) {
  let difference = 0;
  let total = 0;
  for (let i = 0; i < profile.length; i++) {
    const a = profile[i];
    const b = reference[i];
    if (a.ink && b.ink && Math.abs(a.center - b.center) > 0.65) return false;
    difference += Math.abs(a.ink - b.ink);
    total += Math.max(a.ink, b.ink);
  }
  // On verified tables matching digits differ by <1%, distinct ones by >8%.
  return difference < total * 0.03;
}

export function readDate({ data, width }, columns) {
  function shade(x, y) {
    const p = (width * y + x) * 4;
    if (data[p] !== data[p + 1] || data[p] !== data[p + 2]) throw new Error('Unexpected digit color');
    return data[p];
  }
  // The second digit of each vertical label 00:00 to 09:00 is the reference.
  const digits = columns.slice(0, 10).map(left => digitProfile((x, y) => shade(left + 11 + y, 99 - x)));
  const date = [1316, 1325, 1338, 1347, 1360, 1369, 1378, 1387].map(left => {
    const profile = digitProfile((x, y) => shade(left + x, 24 + y));
    const found = digits.filter(candidate => matches(profile, candidate));
    if (found.length !== 1) throw new Error('Unrecognized date digit');
    return digits.indexOf(found[0]);
  }).join('');
  return [date.slice(4), date.slice(2, 4), date.slice(0, 2)].join('-');
}
