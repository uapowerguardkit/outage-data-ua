import { PNG } from 'pngjs';

export const maxImageBytes = 5 * 1024 * 1024;
const signature = Buffer.from('89504e470d0a1a0a', 'hex');

export class PngError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// Check the container without inflating image data. The supported tables are
// plain 8-bit RGB/RGBA with a single header, no animation and no interlacing.
export function validatePng(base64, expected) {
  if (typeof base64 !== 'string' || base64.length > Math.ceil(maxImageBytes / 3) * 4) {
    throw new PngError('INVALID_PNG_SIZE', 'Invalid schedule image size');
  }
  const bytes = Buffer.from(base64, 'base64');
  // Signature, IHDR, at least one IDAT and IEND require 57 bytes before payload.
  if (bytes.length < 57 || bytes.length > maxImageBytes) {
    throw new PngError('INVALID_PNG_SIZE', 'Invalid schedule image size');
  }
  if (bytes.toString('base64') !== base64) {
    throw new PngError('INVALID_PNG_FORMAT', 'Invalid schedule image encoding');
  }
  if (!bytes.subarray(0, 8).equals(signature)) {
    throw new PngError('INVALID_PNG_SIGNATURE', 'Unsupported schedule image');
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const sizes = Array.isArray(expected) ? expected : [expected];
  if (bytes.readUInt32BE(8) !== 13 || bytes.toString('latin1', 12, 16) !== 'IHDR' ||
      !width || !height || width * height > 8_000_000 ||
      !sizes.some(size => size?.width === width && size.height === height) ||
      bytes[24] !== 8 || ![2, 6].includes(bytes[25]) || bytes[26] || bytes[27] || bytes[28]) {
    throw new PngError('INVALID_PNG_FORMAT', 'Unsupported schedule image');
  }

  let offset = 33;
  let hasData = false;
  for (let count = 0; offset + 12 <= bytes.length; count++) {
    if (count >= 4096) throw new PngError('INVALID_PNG_FORMAT', 'Invalid schedule image chunks');
    const size = bytes.readUInt32BE(offset);
    const kind = bytes.toString('latin1', offset + 4, offset + 8);
    offset += size + 12;
    if (offset > bytes.length) break;
    if (kind === 'IEND' && !size && offset === bytes.length) {
      if (hasData) return bytes;
      break;
    }
    if (kind !== 'IDAT') throw new PngError('INVALID_PNG_FORMAT', 'Invalid schedule image chunks');
    if (size) hasData = true;
  }
  throw new PngError('INCOMPLETE_PNG', 'Invalid schedule image chunks');
}

export function decodePng(base64, width, height) {
  const bytes = validatePng(base64, { width, height });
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
