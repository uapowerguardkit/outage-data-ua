// Approximate ink coverage (0–9) in a 5 × 7 grid. These features intentionally
// discard original pixel coordinates and antialiasing across the four type sizes.
const digits = [
  '16771630367100881007710175303616761',
  '02689564690006900069000690006900069',
  '47872200460004600172027202620088888',
  '57882200460116406882000282003778862',
  '00291007810447126071754745558500071',
  '49994640006532045585000292004869972',
  '04773460007343086366810086302816772',
  '99999000480007300380008400480007400',
  '27682630264626418881620278202836663',
  '27661820268101856468022270006426740',
].map(profile => Array.from(profile, Number));

function digit(columns, height) {
  const width = columns.length;
  if (width < height * 0.28 || width > height * 0.85) throw new Error('Invalid digit width');
  // Subdivide each pixel so the 35 bins have equal areas even for narrow glyphs.
  const ink = Array(35).fill(0);
  for (let y = 0; y < height * 7; y++) {
    for (let x = 0; x < width * 5; x++) {
      if (columns[Math.floor(x / 5)][Math.floor(y / 7)]) {
        ink[Math.floor(y / height) * 5 + Math.floor(x / width)]++;
      }
    }
  }
  const features = ink.map(count => Math.round(9 * count / (width * height)));
  const scores = digits.map((profile, value) => ({
    value, error: profile.reduce((sum, v, i) => sum + (features[i] - v) ** 2, 0),
  })).sort((a, b) => a.error - b.error);
  const [best, next] = scores;
  if (best.error > 120 || next.error - best.error < 100) throw new Error('Ambiguous schedule digit');
  return String(best.value);
}

function character(columns, expected, size) {
  const occupied = columns.flatMap(column => column.flatMap((ink, y) => ink ? [y] : []));
  const top = Math.min(...occupied);
  const height = Math.max(...occupied) - top + 1;
  const width = columns.length;
  if (expected === '.' && height <= 8 && width <= 8) return '.';
  if (expected === ':' && height === 18 && width <= 6) return ':';
  if (expected === '-' && height === 4 && width === 8) return '-';
  if (expected === '_' && width >= 7 && height >= 13 && height <= 20) return '_';
  if (expected !== '#' || Math.abs(height - size) > 1) throw new Error('Unexpected schedule character');
  return digit(columns.map(column => column.slice(top, top + height)), height);
}

// Vertical whitespace separates characters. Colons must stay in a single band.
export function readLine(image, x, y, width, height, threshold, format, size) {
  const glyphs = [];
  let current = [];
  for (let dx = 0; dx < width; dx++) {
    const column = [];
    for (let dy = 0; dy < height; dy++) {
      const offset = 4 * ((y + dy) * image.width + x + dx);
      if (image.data[offset + 3] !== 255) throw new Error('Transparent schedule pixel');
      const red = image.data[offset];
      column.push(threshold > 0 ? red >= threshold : red < -threshold);
    }
    if (column.some(Boolean)) current.push(column);
    else if (current.length) {
      glyphs.push(current);
      current = [];
    }
  }
  if (current.length || glyphs.length !== format.length) throw new Error('Incomplete schedule text');
  return glyphs.map((columns, i) => character(columns, format[i], size)).join('');
}
