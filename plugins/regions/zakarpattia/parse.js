import { kyivDates } from '../../../scripts/lib/kyiv-time.js';
import { imageSize, readDate } from './labels.js';

const columns = Array.from({ length: 25 }, (_, i) => 202 + Math.round(i * 75.25));
const black = 0x000000ff;
const white = 0xffffffff;

function readRows({ data, width }) {
  const pixel = (x, y) => data.readUInt32BE((y * width + x) * 4);
  const rows = {};
  const palette = new Set();
  let hasOutage = false;
  for (let i = 0; i < 12; i++) {
    const group = Math.floor(i / 2);
    const top = 127 + group * 66 + (i % 2) * 30;
    const color = pixel(110, top + 4);
    const channels = [color >>> 24, (color >>> 16) & 255, (color >>> 8) & 255];
    if (Math.max(...channels) - Math.min(...channels) < 80) throw new Error('Invalid queue color');
    // The queue and subqueue labels independently show the outage color.
    for (const x of [16, 90, 110, 186]) {
      for (let y = top; y < top + 28; y++) {
        if (pixel(x, y) !== color) throw new Error('Inconsistent queue colors');
      }
    }
    palette.add(color);
    const states = [];
    for (let hour = 0; hour < 24; hour++) {
      const left = columns[hour] + 2;
      const right = columns[hour + 1];
      const middle = Math.floor((left + right) / 2);
      for (const [start, end] of [[left, middle], [middle, right]]) {
        const fill = pixel(start, top);
        if (fill !== color && fill !== white) throw new Error('Unknown half-hour color');
        for (let x = start; x < end; x++) {
          if (pixel(x, top - 1) !== black || pixel(x, top + 28) !== black) throw new Error('Missing row border');
          for (let y = top; y < top + 28; y++) {
            if (pixel(x, y) !== fill) throw new Error('Inconsistent half-hour cell');
          }
        }
        states.push(fill === color ? 'off' : 'on');
        if (fill === color) hasOutage = true;
      }
      for (let y = top; y < top + 28; y++) {
        if (pixel(left - 1, y) !== black || pixel(right, y) !== black) throw new Error('Missing hour border');
      }
    }
    rows[(group + 1) + '.' + (i % 2 + 1)] = states;
  }
  if (!hasOutage || palette.size !== 6) throw new Error('Unconfirmed schedule');
  return rows;
}

export function makeParser(validateLabels) {
  return function parse(snapshot, schedule, now = Date.now()) {
    const [today, tomorrow] = kyivDates(now);
    const feed = JSON.parse(snapshot);
    function readDay(entry, date) {
      const previous = new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10);
      if (entry?.revised !== previous && entry?.revised !== date) throw new Error('Stale image revision');
      const image = schedule.decodePng(entry.png, imageSize.width, imageSize.height);
      validateLabels(image);
      if (readDate(image, columns) !== date) throw new Error('Unexpected image date');
      return readRows(image);
    }
    const pending = feed.today?.pending === true && Object.keys(feed.today).length === 1;
    const days = pending ? {} : { [today]: readDay(feed.today, today) };
    const failedDays = [];
    if (Object.hasOwn(feed, 'tomorrow')) {
      try {
        days[tomorrow] = readDay(feed.tomorrow, tomorrow);
      } catch {
        failedDays.push(tomorrow);
      }
    }
    return schedule.fromHalfHours({ today, days, failedDays, pendingGroups: pending ? schedule.standardGroups : undefined });
  };
}
