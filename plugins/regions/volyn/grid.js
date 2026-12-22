export const imageSize = { width: 1750, height: 2250 };

const white = 0xffffffff;
const on = 0xb9c8d7ff;
const off = 0x446e9bff;
const gridWidth = 24 * 65 + 3;

// Coordinates describe one verified layout, including its three-pixel white grid.
export function readGrid({ width, height, data }) {
  if (width !== imageSize.width || height !== imageSize.height) throw new Error('Unexpected schedule image size');
  function solid(x, y, w, h, color) {
    for (let row = y; row < y + h; row++) {
      let offset = (row * width + x) * 4;
      const end = offset + w * 4;
      for (; offset < end; offset += 4) {
        if (data.readUInt32BE(offset) !== color) throw new Error('Unexpected schedule color or grid');
      }
    }
  }

  solid(539, 2091, 60, 60, on);
  solid(893, 2091, 60, 60, off);
  const queues = {};
  for (const top of [420, 1311]) {
    solid(173, top - 3, gridWidth, 3, white);
    for (let i = 0; i < 12; i++) {
      const group = `${1 + Math.floor(i / 2)}.${1 + i % 2}`;
      const slots = queues[group] ??= [];
      const y = top + 60 * i;
      solid(173, y, 3, 57, white);
      solid(173, y + 57, gridWidth, 3, white);
      for (let j = 0; j < 24; j++) {
        const x = 176 + 65 * j;
        const color = data.readUInt32BE((y * width + x) * 4);
        if (color !== on && color !== off) throw new Error('Unknown schedule color');
        solid(x, y, 62, 57, color);
        solid(x + 62, y, 3, 57, white);
        slots.push(color === on ? 'on' : 'off');
      }
    }
  }
  return queues;
}
