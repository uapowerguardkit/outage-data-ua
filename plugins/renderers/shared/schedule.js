import { groupPattern } from '../../../scripts/lib/queue.js';
import { kyivMidnightEpoch, partsAt } from '../../../scripts/lib/kyiv-time.js';

const states = new Set(['yes', 'no', 'maybe', 'first', 'second', 'mfirst', 'msecond']);
const groupOrder = new Intl.Collator('en', { numeric: true });
const dateFormat = new Intl.DateTimeFormat('uk-UA', {
  timeZone: 'Europe/Kyiv', day: 'numeric', month: 'long',
});

export function formatUkDate(epoch) {
  return epoch == null ? '' : dateFormat.format(epoch * 1000);
}

export function dayEpoch(fact, day = 'today') {
  if (fact?.today == null || fact.today === '') return null;
  const epoch = Number(fact.today);
  if (!Number.isFinite(new Date(epoch * 1000).getTime())) return null;
  if (day !== 'tomorrow') return epoch;
  // Adjacent Kyiv midnights can be 23 or 25 hours apart.
  const { year, month, day: date } = partsAt(epoch * 1000);
  return kyivMidnightEpoch(year, month, date + 1);
}

function groupNumber(key, names) {
  return groupPattern.test(key) ? key.slice(3) : /\d+\.\d+/.exec(names?.[key])?.[0] ?? '';
}

export function sortedGroupKeys(rows) {
  return Object.keys(rows ?? {}).filter(key => groupPattern.test(key)).sort(groupOrder.compare);
}

export function regionName(data) {
  return typeof data.regionAffiliation === 'string' ? data.regionAffiliation.trim() : '';
}

export function timeKeys(preset) {
  return Object.keys(preset.time_zone ?? {}).sort((a, b) => Number(a) - Number(b));
}

export function startMinutes(label) {
  const match = /^(\d{1,2})(?::(\d\d)|\s*-\s*\d{1,2})?$/.exec(String(label).trim());
  if (!match || Number(match[1]) >= 24 || Number(match[2]) >= 60) return NaN;
  return Number(match[1]) * 60 + Number(match[2] ?? 0);
}

export function factSchedule(fact, epoch, key) {
  const schedule = epoch != null && fact?.data?.[epoch]?.[key];
  return schedule && typeof schedule === 'object' && !Array.isArray(schedule) ? schedule : null;
}

export function stateAt(schedule, key) {
  const state = schedule?.[key];
  return states.has(state) ? state : 'unknown';
}

export function scheduleStatus(schedule, keys) {
  if (!schedule || !Object.keys(schedule).length || !keys.length) return 'missing';
  return keys.every(key => stateAt(schedule, key) !== 'unknown') ? 'complete' : 'partial';
}

async function previewData(region) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(region)) throw new Error('Invalid region');
  const url = new URL(`../../../data/${region}.json`, import.meta.url);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Cannot load schedule: HTTP ${response.status}`);
  return response.json();
}

// The batch runner injects JSON. Local browser previews use the same template with URL parameters.
export async function loadSchedule() {
  const query = new URLSearchParams(location.search);
  const data = window.__SCHEDULE__ ?? await previewData(query.get('region') || 'kyiv-region');
  const requested = window.__GPV_KEY__ || query.get('gpv');
  const gpvKey = requested || Object.keys(data.preset?.data ?? {}).find(key => groupPattern.test(key));
  const day = query.get('day') === 'tomorrow' ? 'tomorrow' : 'today';
  return { data, gpvKey, day, region: regionName(data), theme: query.get('theme') };
}

// Missing columns stay in their wall-clock positions. Never substitute another group or day.
export function dayInputs(data, { gpvKey, dayArg }) {
  if (!data.preset) throw new Error('Missing schedule preset');
  const epoch = dayEpoch(data.fact, dayArg);
  const schedule = factSchedule(data.fact, epoch, gpvKey);
  const hours = Array(24).fill('unknown');
  const seen = new Set();
  for (const [key, labels] of Object.entries(data.preset?.time_zone ?? {})) {
    const start = startMinutes(labels?.[1] || labels?.[0]);
    if (start % 60 !== 0) continue;
    const hour = start / 60;
    hours[hour] = seen.has(hour) ? 'unknown' : stateAt(schedule, key);
    seen.add(hour);
  }
  return {
    region: regionName(data).split('·')[0].trim(),
    group: groupNumber(gpvKey, data.preset?.sch_names),
    epoch,
    hours,
    status: !schedule || !Object.keys(schedule).length ? 'missing'
      : hours.includes('unknown') ? 'partial' : 'complete',
  };
}

export async function loadDay() {
  const { data, gpvKey, day, theme } = await loadSchedule();
  return { ...dayInputs(data, { gpvKey, dayArg: day }), theme };
}
