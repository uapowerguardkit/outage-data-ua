import { kyivDates, pad2, ukMonthNumber } from '../../../scripts/lib/kyiv-time.js';
import { messages } from '../shared/messages.js';
import { width, height } from './digits.js';

function dayOfPost(text, published) {
  const ranges = /\d\s*(?:[,/–—-]|та|і|й)\s*\d{1,2}\s+([а-яіїєґ]+)/giu;
  for (const [, month] of text.matchAll(ranges)) {
    if (ukMonthNumber(month)) throw new Error('Ambiguous date list');
  }
  const labels = new Set();
  for (const [, day, month] of text.matchAll(/\b(\d{1,2})\s+([а-яіїєґ]+)/giu)) {
    const number = ukMonthNumber(month);
    if (number) labels.add(pad2(number) + '-' + pad2(day));
  }
  const candidates = kyivDates(published).filter(date => labels.has(date.slice(5)));
  if (labels.size !== 1 || candidates.length !== 1) throw new Error('Ambiguous schedule date');
  return candidates[0];
}

function edition(text) {
  const named = /ГПВ|погодинн\p{L}*\s+відключ/iu.test(text);
  const cancelled = /скас[оу]|відмін|не\s+(?:діят|застос|буд[еу]|передбач)|без\s+відключ/iu.test(text);
  const partial = /\d{1,2}:\d{2}|черг[ауи]\s*\d|додатково\s+відключ|продовжується\s+відключ/iu.test(text);
  const correction = /зміни|оновлен|коригуван/iu.test(text);
  // A correction can omit the name of the schedule entirely.
  if (!named && !((cancelled || partial || correction) && /відключ|знеструм|черг|розклад/iu.test(text))) return;
  if (!named || cancelled || partial || text.match(/\d+/g)?.length !== 1) return 'incomplete';
  const revised = /зміни\s+(?:у|в|до)\s+(?:розклад|графік)[уіа]?\s+погодинних\s+відключень/iu.test(text)
    && /\(ГПВ\)\s+на\s+\d{1,2}\s+[а-яіїєґ]+/iu.test(text);
  return revised || /діятиме|перевірте свій/iu.test(text) ? 'full' : 'incomplete';
}

async function announcements(html, dates, now) {
  // Delay external imports so the region matrix works before npm ci.
  const parser = await import('../../../scripts/lib/schedule.js');
  const latest = new Map();
  for (const { text, published, byClass } of messages(html, parser)) {
    const kind = edition(text);
    if (!kind) continue;
    if (!Number.isFinite(published) || published > now) throw new Error('Invalid publication time');
    if (!kyivDates(published).some(date => dates.includes(date))) continue;
    const date = dayOfPost(text, published);
    if (!dates.includes(date)) continue;
    const previous = latest.get(date);
    if (previous?.published === published) throw new Error('Conflicting schedule revisions');
    if (previous?.published > published) continue;

    // Record the latest revision even when it is incomplete. A text-only
    // correction invalidates the previous table for that day.
    const photos = byClass(name => name.endsWith('_message_photo_wrap'));
    const style = photos.length === 1 && kind === 'full' ? photos[0].attribs.style : '';
    const image = /^width:471px;background-image:url\('(https:\/\/[a-z0-9.-]+\/file\/[\w-]+\.jpg)'\);?$/i.exec(style)?.[1];
    latest.set(date, { published, image });
  }
  return latest;
}

// Allow baseline JPEG with the known dimensions only, before invoking a decoder.
function validateFrame(body) {
  const bytes = Buffer.from(body, 'base64');
  if (bytes.length < 20 || bytes.length > 512_000 || bytes.readUInt16BE(0) !== 0xffd8 ||
      bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) throw new Error('Invalid schedule image');
  let pos = 2;
  while (pos + 19 < bytes.length) {
    const marker = bytes.readUInt16BE(pos);
    const length = bytes.readUInt16BE(pos + 2);
    if (marker === 0xffc0 && length === 17 && bytes[pos + 4] === 8 &&
        bytes.readUInt16BE(pos + 5) === height && bytes.readUInt16BE(pos + 7) === width) return;
    if (![0xffe0, 0xffe2, 0xffdb, 0xffc4].includes(marker) || length < 2) break;
    pos += length + 2;
  }
  throw new Error('Unknown schedule image format');
}

async function download({ image, published }, request, page) {
  if (!image) throw new Error('Expected a complete schedule');
  const { status, body } = await request(image, { encoding: 'base64' });
  if (status !== 200) throw new Error('Schedule image unavailable');
  validateFrame(body);
  // A blank page decodes local bytes. No remote markup or script is executed.
  const pixels = await page.evaluate(async ({ body, width, height }) => {
    const bytes = Uint8Array.from(atob(body), ch => ch.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    if (bitmap.width !== width || bitmap.height !== height) throw new Error('Unexpected schedule dimensions');
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const rgba = context.getImageData(0, 0, width, height).data;
    const gray = new Uint8Array(width * height);
    // Keep only the date and the twelve queue cards.
    for (let y = 45; y < 780; y++) {
      if (y >= 76 && y < 190) continue;
      for (let x = y < 76 ? 165 : 0; x < (y < 76 ? 320 : width); x++) {
        const p = y * width + x;
        gray[p] = Math.floor((rgba[4 * p] + rgba[4 * p + 1] + rgba[4 * p + 2]) / 3);
      }
    }
    let result = '';
    for (let i = 0; i < gray.length; i += 8192) result += String.fromCharCode(...gray.subarray(i, i + 8192));
    return btoa(result);
  }, { body, width, height });
  return { published, pixels };
}

export async function fetchSchedule({ url, request, context }, now = Date.now()) {
  const dates = kyivDates(now);
  const { status, body } = await request(url);
  if (status !== 200) throw new Error('Announcements unavailable');
  const latest = await announcements(body, dates, now);
  const [today, tomorrow] = dates;
  if (!latest.has(today)) throw new Error('Missing current schedule');
  const page = await context.newPage();
  try {
    const [first, second] = await Promise.all([
      download(latest.get(today), request, page),
      latest.has(tomorrow) ? download(latest.get(tomorrow), request, page).catch(() => null) : undefined,
    ]);
    return { ok: true, html: JSON.stringify({ [today]: first, [tomorrow]: second }) };
  } finally {
    await page.close();
  }
}
