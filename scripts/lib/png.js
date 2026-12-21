import { PNG } from 'pngjs';

export const maxImageBytes = 5 * 1024 * 1024;
const signature = Buffer.from('89504e470d0a1a0a', 'hex');

// Limit memory before the decoder allocates a raster. These tables are plain
// 8-bit RGB/RGBA with a single header, no animation and no interlacing.
function validateChunks(bytes, width, height) {
  if (bytes.length < 57 || !bytes.subarray(0, 8).equals(signature) ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('latin1', 12, 16) !== 'IHDR' ||
      bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height ||
      !width || !height || width * height > 8_000_000 ||
      bytes[24] !== 8 || ![2, 6].includes(bytes[25]) || bytes[26] || bytes[27] || bytes[28]) {
    throw new Error('Unsupported schedule image');
  }

  let offset = 33;
  for (let count = 0; count < 4096 && offset + 12 <= bytes.length; count++) {
    const size = bytes.readUInt32BE(offset);
    const kind = bytes.toString('latin1', offset + 4, offset + 8);
    offset += size + 12;
    if (kind === 'IEND' && count && !size && offset === bytes.length) return;
    if (kind !== 'IDAT') break;
  }
  throw new Error('Invalid schedule image chunks');
}

export function decodePng(base64, width, height) {
  if (typeof base64 !== 'string' || base64.length > Math.ceil(maxImageBytes / 3) * 4) {
    throw new Error('Invalid schedule image size');
  }
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > maxImageBytes || bytes.toString('base64') !== base64) {
    throw new Error('Invalid schedule image encoding');
  }
  validateChunks(bytes, width, height);
  try {
    const { data } = PNG.sync.read(bytes, { checkCRC: true });
    if (data.length !== width * height * 4) throw new Error();
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] !== 255) throw new Error();
    }
    return { data, width, height };
  } catch {
    throw new Error('Corrupt schedule image');
  }
}
