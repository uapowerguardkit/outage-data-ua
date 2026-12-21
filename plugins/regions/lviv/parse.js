import { kyivDates } from '../../../scripts/lib/kyiv-time.js';

function parseRow(value, schedule) {
  if (value === 'Електроенергія є.') return schedule.outageSlots([]);
  const match = /^Електроенергії немає (.+)\.$/u.exec(value);
  if (!match) throw new Error('Missing or unknown queue status');
  const intervals = match[1].split(/,\s*/).map(range => {
    const time = /^з (\d{2}:\d{2}) до (\d{2}:\d{2})$/u.exec(range);
    if (!time) throw new Error('Invalid outage interval');
    return time.slice(1);
  });
  return schedule.outageSlots(intervals);
}

// Incoming announcements can retain the original heading in the archive.
function scheduleText(html, schedule) {
  return schedule.textFromHtml(html).replace(/^Графік (?=погодинних відключень на )/u, 'Розклад ');
}

function edition(text, date, schedule) {
  const [header, stamp, ...rows] = text.split('\n');
  const label = date.split('-').reverse().join('.');
  if (header !== 'Розклад погодинних відключень на ' + label || rows.length !== 12) {
    throw new Error('Expected a complete schedule for the requested date');
  }
  const match = /^Інформація станом на ([01]\d|2[0-3]):([0-5]\d) (\d{2})\.(\d{2})\.(\d{4})$/u.exec(stamp);
  if (!match) throw new Error('Invalid publication time');
  const [, hour, minute, day, month, year] = match;
  const published = [year, month, day].join('-');
  const previousDay = new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10);
  if (published !== date && published !== previousDay) throw new Error('Unexpected publication date');
  const queues = {};
  for (const row of rows) {
    const group = /^Група ([1-6]\.[12])\. (.+)$/u.exec(row);
    if (!group || Object.hasOwn(queues, group[1])) throw new Error('Invalid or duplicate queue');
    queues[group[1]] = parseRow(group[2], schedule);
  }
  return {
    text, queues, key: published + hour + minute, update: `${day}.${month}.${year} ${hour}:${minute}`,
    start: published === date ? Math.ceil((Number(hour) * 60 + Number(minute)) / 30) : 0,
  };
}

// Later editions can omit elapsed outages. Rebuild today's timeline starting
// from the first published edition, using the explicit current tab as the cutoff.
function currentDay(html, items, today, schedule) {
  const current = scheduleText(html, schedule);
  const latest = edition(current, today, schedule);
  const label = today.split('-').reverse().join('.');
  const heading = current.split('\n')[0];
  const versions = new Map([[latest.key, latest]]);
  for (const tab of items) {
    for (const entry of tab.children ?? []) {
      if (!entry.rawHtml?.includes(label)) continue;
      const text = scheduleText(entry.rawHtml, schedule);
      if (text.split('\n', 1)[0] !== heading) continue;
      const revision = edition(text, today, schedule);
      if (revision.key > latest.key) throw new Error('Outdated current schedule');
      const existing = versions.get(revision.key);
      if (existing && existing.text !== revision.text) throw new Error('Conflicting revisions');
      versions.set(revision.key, revision);
    }
  }
  const [initial, ...changes] = [...versions.values()].sort((a, b) => a.key.localeCompare(b.key));
  const queues = initial.queues;
  for (const { start, queues: updated } of changes) {
    for (const group of Object.keys(queues)) {
      queues[group] = queues[group].slice(0, start).concat(updated[group].slice(start));
    }
  }
  return { ...latest, queues };
}

export default function parse(snapshot, schedule, now = Date.now()) {
  const [today, tomorrow] = kyivDates(now);
  const members = JSON.parse(snapshot)?.['hydra:member'];
  const items = members?.[0]?.menuItems;
  if (members?.length !== 1 || !Array.isArray(items)) throw new Error('Missing schedule collection');
  const current = items.filter(tab => tab.name === 'Today');
  if (current.length !== 1 || !current[0].rawHtml) throw new Error('Missing or duplicate current schedule');
  let latest = currentDay(current[0].rawHtml, items, today, schedule);
  const days = { [today]: latest.queues };
  const failedDays = [];
  const next = items.filter(tab => tab.name === 'Tomorrow');
  if (next.length > 1) failedDays.push(tomorrow);
  else if (next[0]?.rawHtml?.trim()) {
    try {
      const pending = edition(scheduleText(next[0].rawHtml, schedule), tomorrow, schedule);
      days[tomorrow] = pending.queues;
      if (pending.key > latest.key) latest = pending;
    } catch {
      failedDays.push(tomorrow);
    }
  }
  return schedule.fromHalfHours({ today, days, update: latest.update, failedDays });
}
