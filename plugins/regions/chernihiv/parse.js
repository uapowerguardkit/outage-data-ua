import { kyivDates, pad2, partsAt } from '../../../scripts/lib/kyiv-time.js';
import { width, height, rows, readLine } from './digits.js';
import { verifyNotice } from './notice.js';

function readCard(pixels, index) {
  const x = [19, 170, 321][index % 3];
  const y = [195, 343, 492, 640][Math.floor(index / 3)];
  const label = readLine(pixels, x + 15, x + 115, y + 3, y + 31, 'queue');
  if (label !== Math.floor(index / 2 + 1) + '.' + (index % 2 + 1)) throw new Error('Unexpected queue label');
  const lines = rows(pixels, x + 24, x + 128, y + 31, y + 130);
  const icons = rows(pixels, x + 3, x + 22, y + 30, y + 130, 95);
  if (lines.length === 3 && icons.length === 1 && Math.abs(icons[0][0] - lines[2][0]) <= 2) {
    verifyNotice(pixels, x, y, lines);
    return { label, intervals: [] };
  }
  if (!lines.length || lines.length > 4 || icons.length !== lines.length) throw new Error('Missing queue intervals');
  const intervals = [];
  for (const [i, [top, bottom]] of lines.entries()) {
    const center = (top + bottom) / 2;
    const iconCenter = (icons[i][0] + icons[i][1]) / 2;
    // One to three lines are centered. Four use a tighter spacing.
    const expected = lines.length === 4 ? 41.5 + i * 23.5 : 73 + (i - (lines.length - 1) / 2) * 28;
    if (Math.abs(center - y - expected) > 2 || Math.abs(center - iconCenter) > 3) {
      throw new Error('Misaligned queue interval');
    }
    const [start, finish] = readLine(pixels, x + 24, x + 128, top, bottom, 'time').split('-');
    const end = finish === '00:00' ? '24:00' : finish;
    if (start === finish || start >= end || start < intervals.at(-1)?.[1]) throw new Error('Unordered outage intervals');
    intervals.push([start, end]);
  }
  return { label, intervals };
}

function readTable(encoded, date, schedule) {
  const pixels = Buffer.from(encoded, 'base64');
  if (pixels.length !== width * height) throw new Error('Invalid schedule dimensions');
  if (readLine(pixels, 165, 320, 45, 76, 'date') !== date.split('-').reverse().join('.')) {
    throw new Error('Schedule date mismatch');
  }
  const groups = {};
  for (let index = 0; index < 12; index++) {
    const { label, intervals } = readCard(pixels, index);
    groups[label] = schedule.outageSlots(intervals);
  }
  return groups;
}

export default function parse(snapshot, schedule, now = Date.now()) {
  const records = JSON.parse(snapshot);
  const [today, tomorrow] = kyivDates(now);
  if (Object.keys(records).some(date => date !== today && date !== tomorrow)) throw new Error('Stale snapshot');
  const days = {};
  const failedDays = [];
  let latest = 0;
  function read(date) {
    const record = records[date];
    if (!Number.isFinite(record?.published) || record.published > now || !kyivDates(record.published).includes(date)) {
      throw new Error('Missing or stale schedule');
    }
    days[date] = readTable(record.pixels, date, schedule);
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
  const update = [pad2(day), pad2(month), year].join('.') + ' ' + pad2(hour) + ':' + pad2(minute);
  return schedule.fromHalfHours({ today, days, update, failedDays });
}
