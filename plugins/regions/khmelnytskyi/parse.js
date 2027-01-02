import { kyivDates } from '../../../scripts/lib/kyiv-time.js';

// A separate publication timestamp must not reassign rows to a different day.
function noticeDate(line) {
  if (/^Розклад на(?: |$)/iu.test(line)) {
    if (!/^Розклад на \d/iu.test(line)) throw new Error('Missing schedule date');
  } else if (!/\d{4} р\. на Хмельниччині .*ГПВ/iu.test(line)) return;
  const dates = [...line.matchAll(/\b(\d{2})\.(\d{2})\.(\d{4})\b/g)];
  if (dates.length !== 1) throw new Error('Ambiguous schedule date');
  const [, day, month, year] = dates[0];
  return [year, month, day].join('-');
}

function notices(text) {
  const byDate = new Map();
  let rows;
  for (const line of text.split('\n')) {
    const iso = noticeDate(line);
    if (iso) {
      if (!byDate.has(iso)) byDate.set(iso, []);
      rows = [];
      byDate.get(iso).push(rows);
    }
    if (/^Підчерга\s/iu.test(line)) rows?.push(line);
  }
  return byDate;
}

function parseDay(sections, schedule, historical = false) {
  const [rows, duplicate] = sections;
  if (duplicate || !rows?.length || (!historical && rows.length !== 12)) throw new Error('Expected one complete dated schedule');
  const queues = {};
  for (const row of rows) {
    const match = /^Підчерга ([1-6]\.[12])\s*[-–—:]\s*(.+)$/iu.exec(row);
    if (!match || Object.hasOwn(queues, match[1])) throw new Error('Invalid or duplicate queue');
    const [, group, value] = match;
    const ranges = value.replace(/\.$/, '').trim();
    const intervals = /^(?:без відключень|вимкнень немає)$/iu.test(ranges) ? [] : ranges.split(/\s*[;,]\s*/).map(range => {
      const time = /^(\d{1,2}:\d{2})\s*[-–—]\s*(\d{1,2}:\d{2})$/.exec(range);
      if (!time) throw new Error('Invalid outage interval');
      return time.slice(1);
    });
    queues[group] = schedule.outageSlots(intervals);
  }
  return queues;
}

export default function parse(html, schedule, now = Date.now()) {
  const [today, tomorrow] = kyivDates(now);
  const text = schedule.textFromBlock(html, 'post');
  if (!text) throw new Error('Missing schedule notice');
  const sections = notices(text);
  const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
  if (sections.size === 1 && sections.has(yesterday) && !text.includes(today.split('-').reverse().join('.'))) {
    // Yesterday's notice may list only affected queues. Never reuse its hours today.
    parseDay(sections.get(yesterday), schedule, true);
    return schedule.fromHalfHours({ today, days: {}, pendingGroups: schedule.standardGroups });
  }
  const days = { [today]: parseDay(sections.get(today) ?? [], schedule) };
  const failedDays = [];
  if (sections.has(tomorrow)) {
    try {
      days[tomorrow] = parseDay(sections.get(tomorrow), schedule);
    } catch {
      failedDays.push(tomorrow);
    }
  }
  return schedule.fromHalfHours({ today, days, failedDays });
}
