import { kyivDates, pad2, partsAt } from '../../../scripts/lib/kyiv-time.js';

export const mainGroups = Array.from({ length: 12 }, (_, i) => `${Math.floor(i / 2) + 1}.${i % 2 + 1}`);
const states = new Map([['0', 'on'], ['1', 'off'], ['10', 'maybe']]);
const times = Array.from({ length: 48 }, (_, slot) =>
  pad2(Math.floor(slot / 2)) + (slot % 2 ? ':30' : ':00'));

function halfHours({ times: cells }) {
  if (!cells || Object.keys(cells).length !== times.length) throw new Error('Incomplete schedule row');
  return times.map(time => {
    const state = states.get(cells[time]);
    if (!state) throw new Error('Unknown half-hour state');
    return state;
  });
}

function readDay(rows, wallTime) {
  const { id, dateCreate } = rows[0] ?? {};
  const issued = Date.parse(dateCreate);
  if (!Number.isSafeInteger(id) || id < 1 || typeof dateCreate !== 'string' ||
      !Number.isFinite(issued) ||
      new Date(issued).toISOString() !== dateCreate.replace(/Z$/, '.000Z')) {
    throw new Error('Invalid schedule revision');
  }
  const start = Date.parse(rows[0].dateGraph);
  if (issued > wallTime || issued < start - 86_400_000) throw new Error('Invalid publication time');
  const groups = new Map();
  for (const row of rows) {
    if (id !== row.id || dateCreate !== row.dateCreate) throw new Error('Mixed schedule revisions');
    if (!row.dataJson) throw new Error('Missing schedule groups');
    for (const [name, record] of Object.entries(row.dataJson)) {
      if (!mainGroups.includes(name)) throw new Error('Unexpected schedule group');
      const slots = halfHours(record);
      // Two public selections may cover one shared group. Its slots must agree.
      const previous = groups.get(name);
      if (previous && previous.some((value, i) => slots[i] !== value)) throw new Error('Conflicting schedule group');
      groups.set(name, slots);
    }
  }
  if (groups.size !== mainGroups.length) throw new Error('Incomplete schedule');
  return { groups: Object.fromEntries(mainGroups.map(key => [key, groups.get(key)])), dateCreate };
}

// The form displays a Kyiv wall clock despite the trailing Z in these fields.
function timestamp(stamp) {
  return stamp.slice(0, 10).split('-').reverse().join('.') + ' ' + stamp.slice(11, 16);
}

export default function parse(snapshot, schedule, now = Date.now()) {
  const [today, tomorrow] = kyivDates(now);
  const { year, month, day, hour, minute, second } = partsAt(now);
  const wallTime = Date.UTC(year, month - 1, day, hour, minute, second);
  const rows = JSON.parse(snapshot);
  if (Array.isArray(rows?.pendingGroups) && rows.pendingGroups.length === mainGroups.length &&
      rows.pendingGroups.every((group, i) => group === mainGroups[i]) && Object.keys(rows).length === 1) {
    return schedule.fromHalfHours({ today, days: {}, pendingGroups: mainGroups });
  }
  const byDate = new Map([[today + 'T00:00:00Z', []], [tomorrow + 'T00:00:00Z', []]]);
  for (const row of rows) {
    if (!byDate.has(row.dateGraph)) throw new Error('Unexpected schedule date');
    byDate.get(row.dateGraph).push(row);
  }
  const [current, pending] = byDate.values();
  const first = readDay(current, wallTime);
  const days = { [today]: first.groups };
  let latest = first.dateCreate;
  const failedDays = [];
  if (pending.length) {
    try {
      const next = readDay(pending, wallTime);
      days[tomorrow] = next.groups;
      if (next.dateCreate > latest) latest = next.dateCreate;
    } catch {
      failedDays.push(tomorrow);
    }
  }
  return schedule.fromHalfHours({ today, days, update: timestamp(latest), failedDays });
}
