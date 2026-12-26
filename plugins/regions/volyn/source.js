import { kyivDates } from '../../../scripts/lib/kyiv-time.js';
import { imageSize } from './grid.js';

function normalizeUtc(stamp) {
  return stamp.replace(/\+00:00$/, 'Z').replace(/\.000Z$/, 'Z');
}

async function archive({ url, request }, dates) {
  const target = new URL(url);
  target.searchParams.set('dateGraph[after]', dates[0]);
  target.searchParams.set('dateGraph[before]', dates[1]);
  const records = [];
  let total;
  // Two busy days can span two pages. Never use a truncated or changing archive.
  for (let page = 1; page <= 2; page++) {
    target.searchParams.set('page', String(page));
    const { status, body } = await request(target.href);
    if (status !== 200) throw new Error('Schedule archive request failed');
    let result;
    try {
      result = JSON.parse(body);
    } catch {
      throw new Error('Invalid schedule archive');
    }
    const rows = result?.['hydra:member'];
    const count = result?.['hydra:totalItems'];
    if (!Array.isArray(rows) || !rows.length || !Number.isSafeInteger(count) || count <= 0 ||
        (total !== undefined && count !== total)) throw new Error('Incomplete schedule archive');
    total = count;
    records.push(...rows);
    if (records.length >= total) break;
  }
  if (records.length !== total) throw new Error('Incomplete schedule archive');
  const byDate = new Map(dates.map(date => [date, []]));
  for (const row of records) {
    if (typeof row?.dateGraph !== 'string') throw new Error('Missing schedule date');
    const date = /^(\d{4}-\d{2}-\d{2})T00:00:00Z$/.exec(normalizeUtc(row.dateGraph))?.[1];
    if (!byDate.has(date)) throw new Error('Unexpected schedule date');
    byDate.get(date).push(row);
  }
  return byDate;
}

function latest(rows, date) {
  if (!rows.length) throw new Error('Missing schedule');
  let previous;
  for (const { id, imageUrl } of rows.sort((a, b) => a.id - b.id)) {
    // Use the actual UTC upload time. The date of the schedule is local.
    const stamp = imageUrl?.uploadTimestamp;
    if (typeof stamp !== 'string') throw new Error('Missing schedule timestamp');
    const uploaded = Date.parse(stamp);
    if (!Number.isSafeInteger(id) || id < 1 || !Number.isFinite(uploaded) ||
        normalizeUtc(new Date(uploaded).toISOString()) !== normalizeUtc(stamp) ||
        !kyivDates(uploaded).includes(date)) throw new Error('Invalid schedule revision');
    if (previous && (previous.id === id || previous.uploaded >= uploaded)) {
      throw new Error('Conflicting schedule revisions');
    }
    previous = { id, uploaded, path: imageUrl.contentUrl };
  }
  if (typeof previous.path !== 'string' || !/^\/(?!\/)[^\\?#\s]+\.png$/.test(previous.path)) {
    throw new Error('Invalid schedule image path');
  }
  return previous;
}

export async function fetchSchedule({ url, request }) {
  const dates = kyivDates();
  const [today, tomorrow] = dates;
  const records = await archive({ url, request }, dates);
  const current = latest(records.get(today), today);

  async function download({ path, uploaded }) {
    const { status, body } = await request(path, { encoding: 'base64', png: imageSize });
    if (status !== 200 || !body) throw new Error('Schedule image request failed');
    return { uploaded, png: body };
  }

  async function pending() {
    if (!records.get(tomorrow).length) return undefined;
    const next = latest(records.get(tomorrow), tomorrow);
    if (next.id === current.id || next.path === current.path ||
        Math.sign(next.id - current.id) !== Math.sign(next.uploaded - current.uploaded)) {
      throw new Error('Ambiguous schedule image');
    }
    return download(next);
  }

  // Omit an unpublished day. Keep a failed one explicit for recovery by the runner.
  const [first, second] = await Promise.all([download(current), pending().catch(() => null)]);
  return { ok: true, html: JSON.stringify({ [today]: first, [tomorrow]: second }) };
}
