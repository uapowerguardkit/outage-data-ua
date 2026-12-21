import { kyivDates, pad2, partsAt } from '../../../scripts/lib/kyiv-time.js';
import { readLine } from './digits.js';

function blockPresent({ data, width }, x, y, row) {
  // The two background colors alternate by row, not by outage state.
  const expected = row % 2 ? 0xfff9cdff : 0xf1f1f1ff;
  const sample = (dx, dy) => data.readUInt32BE(4 * ((y + dy) * width + x + dx));
  const corners = [sample(20, 14), sample(220, 14), sample(20, 95), sample(220, 95)];
  if (corners.every(color => color === expected)) return true;
  for (let dy = 0; dy < 110; dy++) {
    for (let dx = 0; dx < 240; dx++) {
      const color = sample(dx, dy);
      if ((color >>> 24) > 32 || (color & 255) !== 255) throw new Error('Damaged schedule block');
    }
  }
  return false;
}

function readInterval(image, x, y) {
  const range = readLine(image, x + 13, y + 14, 213, 41, -108, '##:##-##:##', 23);
  const duration = readLine(image, x + 13, y + 61, 213, 38, -161, '#___.##__.', 19);
  if (!/^(?:[01]\d|2[0-3]):(?:00|30)-(?:[01]\d|2[0-3]):(?:00|30)$/.test(range)) {
    throw new Error('Invalid half-hour boundary');
  }
  const [start, end] = range.split('-');
  const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const length = (minutes(end) || 1440) - minutes(start);
  if (!['00', '30'].includes(duration.slice(5, 7)) || length <= 0 ||
      length !== Number(duration[0]) * 60 + Number(duration.slice(5, 7))) {
    throw new Error('Inconsistent outage duration');
  }
  return [start, end === '00:00' ? '24:00' : end];
}

function readTable(base64, date, schedule) {
  const header = Buffer.from(base64.slice(0, 32), 'base64');
  const width = header.readUInt32BE(16);
  const height = header.readUInt32BE(20);
  const offset = height === 1870 ? 2 : 0;
  const count = 2 + (width - 780 - offset) / 272;
  if (![1862, 1870].includes(height) || !Number.isInteger(count) || count < 2 || count > 6) {
    throw new Error('Unsupported schedule layout');
  }
  const image = schedule.decodePng(base64, width, height);
  const stamp = readLine(image, 330, 62, 295, 64, 221, '##.##.####', 38);
  if (stamp !== date.split('-').reverse().join('.')) throw new Error('Wrong schedule date');
  const groups = {};
  for (let row = 0; row < 12; row++) {
    const y = offset ? 236 + row * 131 : Math.round(235 + row * 130.32);
    const label = readLine(image, 64, y + 6, 102, 56, 221, '#.#', 36);
    if (label !== Math.floor(row / 2 + 1) + '.' + (row % 2 + 1)) throw new Error('Wrong queue');
    const intervals = [];
    for (let col = 0; col < count; col++) {
      const x = 201 + offset + col * 272;
      if (!blockPresent(image, x, y, row)) continue;
      const [start, end] = readInterval(image, x, y);
      if (col !== intervals.length || start < intervals.at(-1)?.[1]) throw new Error('Unordered outage intervals');
      intervals.push([start, end]);
    }
    if (!intervals.length) throw new Error('Missing queue intervals');
    groups[label] = schedule.outageSlots(intervals);
  }
  return groups;
}

export default function parse(snapshot, schedule, now = Date.now()) {
  const records = JSON.parse(snapshot);
  const [today, tomorrow] = kyivDates(now);
  if (Object.keys(records).some(date => date !== today && date !== tomorrow)) throw new Error('Stale snapshot');
  const days = {};
  let latest = 0;
  const failedDays = [];
  function read(date) {
    const record = records[date];
    if (!Number.isFinite(record?.published) || record.published > now || !kyivDates(record.published).includes(date)) {
      throw new Error('Missing or stale schedule');
    }
    days[date] = readTable(record.image, date, schedule);
    latest = Math.max(latest, record.published);
  }
  read(today);
  if (Object.hasOwn(records, tomorrow)) {
    try {
      read(tomorrow);
    } catch {
      failedDays.push(tomorrow);
    }
  }
  const { year, month, day, hour, minute } = partsAt(latest);
  const update = `${pad2(day)}.${pad2(month)}.${year} ${pad2(hour)}:${pad2(minute)}`;
  return schedule.fromHalfHours({ today, days, update, failedDays });
}
