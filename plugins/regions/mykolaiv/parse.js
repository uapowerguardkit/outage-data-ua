import { kyivDates, kyivMidnightEpoch, pad2 } from '../../../scripts/lib/kyiv-time.js';

const states = new Map([
  ['ENABLE', 'on'], ['OFF', 'off'], ['SURE_OFF', 'off'],
  ['PROBABLY_OFF', 'maybe'], ['POSSIBLE_OUTAGE', 'maybe'],
]);

function indexById(rows, count, valueOf) {
  if (!Array.isArray(rows) || rows.length !== count) throw new Error('Incomplete schedule directory');
  const values = new Map();
  for (const row of rows) {
    if (!Number.isSafeInteger(row.id) || row.id <= 0 || values.has(row.id)) throw new Error('Invalid directory ID');
    values.set(row.id, valueOf(row));
  }
  if (new Set(values.values()).size !== count) throw new Error('Duplicate directory entry');
  return values;
}

function queueName({ name, type_id, deleted }) {
  if (type_id !== 3 || deleted !== 0 || typeof name !== 'string' || !/^[1-6]\.[12]$/.test(name)) {
    throw new Error('Unexpected queue');
  }
  return name;
}

function slotIndex({ start, end }) {
  const match = /^([01]\d|2[0-3]):(00|30):00$/.exec(start);
  if (!match) throw new Error('Invalid slot start');
  const index = 2 * Number(match[1]) + Number(match[2]) / 30;
  const next = (index + 1) % 48;
  if (end !== pad2(Math.floor(next / 2)) + (next % 2 ? ':30:00' : ':00:00')) {
    throw new Error('Invalid slot end');
  }
  return index;
}

function halfHours(row) {
  // The legend distinguishes switching time from a possible outage. Only the
  // former can border a definite outage within the same public hour.
  return row.map((type, i) => {
    if (type === 'POSSIBLE_OUTAGE' && states.get(row[i ^ 1]) === 'off') {
      throw new Error('Unsupported mix of definite and possible outages');
    }
    return states.get(type ?? 'ENABLE');
  });
}

function readDay({ id, series }, queues, slots) {
  if (!Number.isSafeInteger(id) || id <= 0 || !Array.isArray(series)) throw new Error('Missing schedule');
  const rows = new Map();
  const seen = new Set();
  for (const entry of series) {
    const group = queues.get(entry.outage_queue_id);
    const slot = slots.get(entry.time_series_id);
    const { type } = entry;
    if (entry.outage_schedule_id !== id || !group || slot === undefined || !states.has(type)) {
      throw new Error('Unknown schedule entry');
    }
    // The feed is sparse. Unlisted cells are enabled only in a valid day
    // covering every queue and half hour. Never infer an entire row or column.
    if (!rows.has(group)) rows.set(group, Array(48).fill(null));
    seen.add(slot);
    const row = rows.get(group);
    if (row[slot] !== 'SURE_OFF' && (type !== 'POSSIBLE_OUTAGE' || row[slot] === null)) {
      row[slot] = type;
    }
  }
  if (rows.size !== queues.size || seen.size !== slots.size) throw new Error('Incomplete schedule matrix');
  return Object.fromEntries([...rows.keys()].sort().map(group => [group, halfHours(rows.get(group))]));
}

function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00(?:\.0+)?Z$/.test(value)) {
    throw new Error('Expected UTC schedule boundary');
  }
  return Date.parse(value);
}

function midnight(date) {
  return kyivMidnightEpoch(...date.split('-').map(Number)) * 1000;
}

export default function parse(snapshot, schedule, now = Date.now()) {
  const feed = JSON.parse(snapshot);
  const queues = indexById(feed.queues, 12, queueName);
  const slots = indexById(feed.slots, 48, slotIndex);
  const [today, tomorrow] = kyivDates(now);
  const start = midnight(today);
  const next = midnight(tomorrow);
  const end = midnight(kyivDates(next)[1]);
  const { days } = feed;
  if (!Array.isArray(days) || !days.length || days.length > 2) throw new Error('Unexpected schedule dates');
  const current = days.filter(day => timestamp(day.from) === start);
  if (current.length !== 1 || timestamp(current[0].to) !== next - 60_000) throw new Error('Invalid current schedule');
  const parsed = { [today]: readDay(current[0], queues, slots) };
  const failedDays = [];
  const pending = days.find(day => day !== current[0]);
  if (pending) {
    if (timestamp(pending.from) !== next || pending.id === current[0].id) throw new Error('Unexpected second schedule');
    try {
      if (timestamp(pending.to) !== end - 60_000) throw new Error('Invalid schedule end');
      parsed[tomorrow] = readDay(pending, queues, slots);
    } catch {
      failedDays.push(tomorrow);
    }
  }
  return schedule.fromHalfHours({ today, days: parsed, failedDays });
}
