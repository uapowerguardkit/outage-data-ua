import { PNG } from 'pngjs';

// Independent Chromium captures on CI can differ by 4 levels in three
// background pixels. A copied PNG must still be byte-for-byte identical.
export function sameRendering(actual, expected) {
  const a = PNG.sync.read(actual);
  const b = PNG.sync.read(expected);
  if (a.width !== b.width || a.height !== b.height) return false;
  let changed = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i + 3] !== b.data[i + 3]) return false;
    const delta = Math.max(
      Math.abs(a.data[i] - b.data[i]),
      Math.abs(a.data[i + 1] - b.data[i + 1]),
      Math.abs(a.data[i + 2] - b.data[i + 2]),
    );
    if (delta > 4) return false;
    if (delta > 0 && ++changed > 3) return false;
  }
  return true;
}
