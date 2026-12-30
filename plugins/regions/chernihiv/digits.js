export const width = 471;
export const height = 800;

// Normalized stroke coverage (0–4) in 5 × 9 cells, digit order 0–9.
// The same shapes occur in the date, the light queue labels and the dark times.
const digits = [
  '24442 43233 43134 43134 43134 43134 43134 33233 23432',
  '01233 33444 12344 01344 01344 01344 01344 01344 01343',
  '24442 33234 33134 11133 01342 13320 34200 44222 44444',
  '24442 43234 32134 01343 02342 11134 43134 33243 23432',
  '00342 01342 02442 13442 24242 33242 44444 23343 00142',
  '44443 43221 43221 44443 43234 21034 42034 43233 34442',
  '24432 33233 43122 44332 43243 43134 43134 33233 23432',
  '44444 22244 00143 00242 00331 01430 02420 03410 13300',
  '23432 33233 43034 34343 24442 43134 43034 33233 24442',
  '24443 43234 43134 43134 34344 23334 22134 33234 23442',
].map(profile => Array.from(profile.replaceAll(' ', ''), value => Number(value) / 4));

function bands(start, end, present) {
  const spans = [];
  let from;
  for (let i = start; i < end; i++) {
    if (present(i)) from ??= i;
    else if (from !== undefined) {
      spans.push([from, i]);
      from = undefined;
    }
  }
  if (from !== undefined) spans.push([from, end]);
  return spans;
}

export function rows(pixels, left, right, top, bottom, threshold = 55) {
  return bands(top, bottom, y => {
    for (let x = left; x < right; x++) if (pixels[y * width + x] < threshold) return true;
    return false;
  });
}

const styles = {
  date: { threshold: 72, background: 200, contrast: 140, size: 24, maxWidth: 15, format: '##.##.####' },
  queue: { threshold: 235, retries: [230, 225], background: 190, contrast: -60, size: 18, maxWidth: 9, format: '#.#' },
  time: { threshold: 55, retries: [45, 35, 25, 20], background: 200, contrast: 200, size: 15, maxWidth: 8, format: '##:##-##:##' },
};

class SegmentationError extends Error {}

function digit(pixels, x, y, w, h, style) {
  if (Math.abs(h - style.size) > 1 || w < h * 0.19 || w > style.maxWidth) throw new SegmentationError('Invalid schedule digit size');
  // Integrate fractional pixels instead of rounding the edges of the small glyphs.
  const cells = Array(45).fill(0);
  for (let dy = 0; dy < h * 9; dy++) {
    const offset = (y + Math.floor(dy / 9)) * width + x;
    for (let dx = 0; dx < w * 5; dx++) {
      const sample = (style.background - pixels[offset + Math.floor(dx / 5)]) / style.contrast;
      cells[Math.floor(dy / h) * 5 + Math.floor(dx / w)] += Math.max(0, Math.min(1, sample)) / (w * h);
    }
  }
  const [best, next] = digits.map((profile, value) => ({
    value, error: profile.reduce((sum, expected, i) => sum + (expected - cells[i]) ** 2, 0) / cells.length,
  })).sort((a, b) => a.error - b.error);
  if (best.error > 0.08 || next.error - best.error < 0.004) throw new SegmentationError('Ambiguous schedule digit');

  // Distinguish 8 from 9 using both the lower-left loop and the
  // position of the crossbar between the two vertical strokes.
  if (style === styles.time) {
    const lowerLeft = (cells[25] + cells[30]) / 2;
    const eight = lowerLeft >= 0.72 && cells[17] > 0.38 && cells[27] < 0.61;
    const nine = lowerLeft <= 0.68 && cells[17] < 0.34 && cells[27] > 0.63;
    if ((best.value === 8 && !eight) || (best.value === 9 && !nine)) {
      throw new Error('Ambiguous lower loop');
    }
  }
  return String(best.value);
}

function segment(pixels, left, right, top, bottom, style, threshold) {
  const ink = (x, y) => style.contrast > 0
    ? pixels[y * width + x] < threshold
    : pixels[y * width + x] > threshold;
  const columns = bands(left, right, x => {
    for (let y = top; y < bottom; y++) if (ink(x, y)) return true;
    return false;
  });
  if (columns.length !== style.format.length) throw new SegmentationError('Incomplete schedule line');
  return columns.map(([x, end], i) => {
    const strokes = bands(top, bottom, y => {
      for (let j = x; j < end; j++) if (ink(j, y)) return true;
      return false;
    });
    const y = strokes[0][0];
    const w = end - x;
    const h = strokes.at(-1)[1] - y;
    const expected = style.format[i];
    if (expected === ':' && strokes.length === 2 && w <= 3 && h >= 9 && h <= 11) return ':';
    if (strokes.length !== 1) throw new Error('Broken schedule character');
    if (expected === '.' && w <= 5 && h <= 4) return '.';
    if (expected === '-' && w >= 3 && w <= 5 && h >= 2 && h <= 3) return '-';
    // A stricter retry can erase a row of an otherwise valid dash. Discard
    // that pass without accepting a one-pixel separator as a reading.
    if (expected === '-' && threshold < style.threshold && h === 1 && w <= 5) {
      throw new SegmentationError('Faded dash');
    }
    if (expected !== '#') throw new Error('Invalid schedule separator');
    return digit(pixels, x, y, w, h, style);
  }).join('');
}

export function readLine(pixels, left, right, top, bottom, kind) {
  const style = styles[kind];
  const read = threshold => segment(pixels, left, right, top, bottom, style, threshold);
  try {
    return read(style.threshold);
  } catch (error) {
    if (!style.retries || !(error instanceof SegmentationError)) throw error;
    // JPEG halos can join adjacent digits or add a column to a narrow stroke.
    // Change only the segmentation. Score the original pixels with the same
    // profiles, confidence margins and lower-loop checks on every pass.
    const readings = [];
    for (const threshold of style.retries) {
      try {
        readings.push(read(threshold));
      } catch (failure) {
        if (!(failure instanceof SegmentationError)) throw failure;
      }
    }
    if (readings.length < 2 || new Set(readings).size !== 1) throw error;
    return readings[0];
  }
}
