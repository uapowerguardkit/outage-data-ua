import { kyivDates } from '../../../scripts/lib/kyiv-time.js';
import { groups } from './source.js';

function stamp(value, date) {
  if (typeof value !== 'string') throw new Error('Missing schedule timestamp');
  const match = /^(\d{2})\.(\d{2})\.(\d{4}) ([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) throw new Error('Invalid schedule timestamp');
  const [, day, month, year, hour, minute] = match;
  const published = [year, month, day].join('-');
  const previous = new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10);
  if (published !== date && published !== previous) throw new Error('Unexpected revision date');
  return published + hour + minute;
}

function interval({ status, shutdownHours, from, to }) {
  if (status !== 1 || typeof from !== 'string' || typeof to !== 'string' || shutdownHours !== from + '-' + to) {
    throw new Error('Invalid shutdown interval');
  }
  // An outage ending at midnight belongs to the date it began on.
  return [from, to === '00:00' && !/^0?0:00$/.test(from) ? '24:00' : to];
}

function readDay(snapshot, date, schedule) {
  const label = date.split('-').reverse().join('.');
  const rows = groups.map(group => snapshot[group].filter(row => row.eventDate === label));
  if (rows.every(items => items.length === 0)) return null;
  if (rows.some(items => items.length !== 1)) throw new Error('Incomplete or duplicate schedule');
  const { createdAt, scheduleApprovedSince: update } = rows[0][0];
  const key = stamp(update, date);
  if (stamp(createdAt, date) > key) throw new Error('Invalid revision order');

  const queues = {};
  for (const [index, group] of groups.entries()) {
    const { queues: data, createdAt: created, scheduleApprovedSince } = rows[index][0];
    if (created !== createdAt || scheduleApprovedSince !== update) throw new Error('Mixed schedule revisions');
    if (!Array.isArray(data?.[group]) || Object.keys(data).length !== 1) throw new Error('Unexpected queue');
    queues[group] = schedule.outageSlots(data[group].map(interval));
  }
  return { queues, update, key };
}

export default function parse(snapshot, schedule, now = Date.now()) {
  const rows = JSON.parse(snapshot);
  if (Object.keys(rows).length !== groups.length || groups.some(group => !Array.isArray(rows[group]))) {
    throw new Error('Missing queue responses');
  }
  for (const records of Object.values(rows)) {
    if (records.some(row => !/^\d{2}\.\d{2}\.\d{4}$/.test(row?.eventDate))) {
      throw new Error('Invalid event date');
    }
  }
  const [today, tomorrow] = kyivDates(now);
  if (groups.every(group => !rows[group].length)) {
    return schedule.fromHalfHours({ today, days: {}, pendingGroups: groups });
  }
  const current = readDay(rows, today, schedule);
  if (!current) throw new Error('Missing current schedule');
  const days = { [today]: current.queues };
  let update = current.update;
  const failedDays = [];
  try {
    const next = readDay(rows, tomorrow, schedule);
    if (next) {
      days[tomorrow] = next.queues;
      if (next.key > current.key) update = next.update;
    }
  } catch {
    failedDays.push(tomorrow);
  }
  return schedule.fromHalfHours({ today, days, update, failedDays });
}
