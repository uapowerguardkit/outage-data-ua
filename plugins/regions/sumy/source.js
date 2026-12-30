import { kyivDates } from '../../../scripts/lib/kyiv-time.js';
import { imageSizes } from './layout.js';

function decode(value) {
  try { return JSON.parse(value); } catch { throw new Error('Invalid announcement data'); }
}

// Only decode data frames. Never evaluate the scripts in an announcement page.
function pageData(html, page) {
  const frames = [...html.matchAll(/self\.__next_f\.push\((\[.*?\])\)<\/script>/gs)];
  const stream = frames.map(([, raw]) => decode(raw)).filter(([type]) => type === 1)
    .map(([, text]) => text).join('');
  const start = stream.split('"newsItems":');
  if (start.length !== 2) throw new Error('Missing announcement list');
  const [payload, tail] = start[1].split(',"currentPage":');
  if (!tail?.startsWith(page + ',')) throw new Error('Unexpected announcement page');
  const { data, totalPages } = decode(payload);
  if (!Array.isArray(data) || !data.length || !Number.isSafeInteger(totalPages) || totalPages < page) {
    throw new Error('Invalid announcement list');
  }
  return { data, totalPages, stream };
}

// Longer text fields are references to length-prefixed UTF-8 blocks.
function contentOf(value, stream) {
  if (typeof value !== 'string') throw new Error('Missing announcement');
  if (!value.startsWith('$')) return value;
  if (!/^\$[0-9a-f]+$/.test(value)) throw new Error('Invalid text reference');
  const marker = new RegExp('(?:^|\\n|>)' + value.slice(1) + ':T([a-f0-9]+),').exec(stream);
  if (!marker) throw new Error('Missing text block');
  const bytes = Buffer.from(stream.slice(marker.index + marker[0].length));
  const length = Number.parseInt(marker[1], 16);
  if (bytes.length < length) throw new Error('Truncated text block');
  return bytes.subarray(0, length).toString();
}

function collect(latest, row, stream, dates) {
  if (!row.categories.some(category => category.name === 'ГПВ')) return;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(row.createdAt)) {
    throw new Error('Missing announcement timezone');
  }
  const published = Date.parse(row.createdAt);
  if (!Number.isFinite(published)) throw new Error('Invalid announcement time');
  const possible = kyivDates(published);
  if (!possible.some(date => dates.includes(date)) && !dates.includes(row.date)) return;
  const text = contentOf(row.content?.content, stream);
  const labels = [...(row.title + ' ' + text.replace(/<[^>]+>/g, ' ')).matchAll(/\b(\d{2})[-.](\d{2})[-.](\d{4})\b/g)];
  const targets = new Set(labels.map(([, d, m, y]) => [y, m, d].join('-')));
  if (targets.size !== 1) throw new Error('Ambiguous schedule date');
  const [date] = targets;
  if (!possible.includes(date) || ![possible[0], date].includes(row.date)) throw new Error('Unexpected announcement date');
  if (!dates.includes(date)) return;
  const prior = latest.get(date);
  if (prior?.published === published) throw new Error('Conflicting schedule revisions');
  if (!prior || published > prior.published) latest.set(date, { published, text });
}

// Parse only quoted attributes on a single ordinary image. Reject lazy or
// responsive alternatives rather than choosing between conflicting URLs.
function imagePath(text) {
  const images = text.match(/<img\b[^>]*>/gi);
  if (images?.length !== 1) throw new Error('Expected one schedule image');
  let tag = images[0].slice(4);
  let source;
  while (!/^\s*\/?>$/.test(tag)) {
    const attribute = /^\s+([\w:-]+)\s*=\s*(["'])(.*?)\2/s.exec(tag);
    if (!attribute) throw new Error('Invalid image attributes');
    const name = attribute[1].toLowerCase();
    if (name === 'src' && source === undefined) source = attribute[3];
    else if (!['alt', 'style', 'width', 'height'].includes(name)) throw new Error('Ambiguous image source');
    tag = tag.slice(attribute[0].length);
  }
  if (!source) throw new Error('Missing image source');
  return source;
}

async function download({ published, text }, url, request) {
  const image = new URL(imagePath(text), url);
  if (image.origin !== new URL(url).origin || !image.pathname.endsWith('.png') || image.username || image.password) {
    throw new Error('Unsupported schedule image');
  }
  const { status, body } = await request(image.href, {
    encoding: 'base64', png: imageSizes, fallback: 'proxy',
  });
  if (status !== 200 || !body) throw new Error('Schedule image unavailable');
  return { published, image: body };
}

export async function fetchSchedule({ url, request }, now = Date.now()) {
  const dates = kyivDates(now);
  // An announcement can carry its publication date instead of the effective date.
  const yesterday = new Date(Date.parse(dates[0]) - 86_400_000).toISOString().slice(0, 10);
  const latest = new Map();
  const seen = new Set();
  const target = new URL(url);
  const maxPages = 6;
  for (let page = 1; page <= maxPages; page++) {
    if (page > 1) target.searchParams.set('page', String(page));
    const { status, body } = await request(target.href, { fallback: 'proxy' });
    if (status !== 200) throw new Error('Announcement list unavailable');
    const { data, stream, totalPages } = pageData(body, page);
    for (const row of data) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !Number.isSafeInteger(row.id) || seen.has(row.id)) {
        throw new Error('Invalid or duplicate announcement');
      }
      seen.add(row.id);
      collect(latest, row, stream, dates);
    }
    // A pinned archive entry can precede newer revisions, even on page one.
    // Only a whole page outside the publication window ends the search early.
    if (page === totalPages || data.every(row => row.date < yesterday)) break;
    if (page === maxPages) throw new Error('Incomplete announcement history');
  }

  const [today, tomorrow] = dates;
  if (!latest.has(today)) throw new Error('Missing current announcement');
  for (const entry of latest.values()) {
    if (entry.published > now) throw new Error('Future announcement');
  }
  // Null marks a published, unreadable day. Omit a day with no announcement.
  const [first, second] = await Promise.all([
    download(latest.get(today), url, request),
    latest.has(tomorrow) ? download(latest.get(tomorrow), url, request).catch(() => null) : undefined,
  ]);
  return { ok: true, html: JSON.stringify({ [today]: first, [tomorrow]: second }) };
}
