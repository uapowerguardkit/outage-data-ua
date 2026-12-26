import { groupPattern } from './queue.js';
import { Parser } from 'htmlparser2';
import JSON5 from 'json5';
import { kyivMidnightEpoch, pad2 } from './kyiv-time.js';

export { decodePng } from './png.js';

// Two half-hour states of one hour → common hour state.
// `maybe` next to a definite half follows the period list published by the source (a half-hour of switching that
// ends an outage is not counted as part of it), so only on/maybe pairs produce m-states.
function hourState(first, second) {
  if (first === second) return first === 'on' ? 'yes' : first === 'off' ? 'no' : 'maybe';
  if (first === 'off') return 'first';
  if (second === 'off') return 'second';
  return first === 'maybe' ? 'mfirst' : 'msecond';
}

const WEEKDAYS = ['1', '2', '3', '4', '5', '6', '7'];

function buildPreset(groupKeys, update) {
  const timeZone = {};
  for (let h = 0; h < 24; h++) timeZone[String(h + 1)] = [`${pad2(h)}-${pad2(h + 1)}`, `${pad2(h)}:00`, `${pad2(h + 1)}:00`];
  const sortKey = k => k.match(/\d+/g).map(Number);
  const keys = [...groupKeys].sort((a, b) => {
    const [a1, a2 = 0] = sortKey(a); const [b1, b2 = 0] = sortKey(b);
    return a1 - b1 || a2 - b2;
  });
  return {
    days: { 1: 'Понеділок', 2: 'Вівторок', 3: 'Середа', 4: 'Четвер', 5: "П'ятниця", 6: 'Субота', 7: 'Неділя' },
    days_mini: { 1: 'Пн', 2: 'Вт', 3: 'Ср', 4: 'Чт', 5: 'Пт', 6: 'Сб', 7: 'Нд' },
    sch_names: Object.fromEntries(keys.map(k => [k, `Черга ${k.slice(3)}`])),
    time_zone: timeZone,
    time_type: {
      yes: 'Світло є',
      maybe: 'Можливо відключення',
      no: 'Світла немає',
      first: 'Світла не буде перші 30 хв.',
      second: 'Світла не буде другі 30 хв',
      mfirst: 'Світла можливо не буде перші 30 хв.',
      msecond: 'Світла можливо не буде другі 30 хв',
    },
    // The source publishes no weekly schedule. Groups and weekdays keep the common nesting, so lookups like
    // data[group][day][hour] are safe, while the absent hours are not passed off as a real state.
    data: Object.fromEntries(keys.map(k => [k, Object.fromEntries(WEEKDAYS.map(d => [d, {}]))])),
    updateFact: update,
  };
}

function dayEpoch(date) {
  const ms = Date.parse(date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date) {
    throw new Error(`Invalid schedule date "${date}"`);
  }
  return kyivMidnightEpoch(...date.split('-').map(Number));
}

const HALF_STATES = new Set(['on', 'off', 'maybe']);
export const standardGroups = Object.freeze(Array.from({ length: 12 }, (_, i) => `${Math.floor(i / 2) + 1}.${i % 2 + 1}`));

function groupHours(group, halves) {
  if (!Array.isArray(halves) || halves.length !== 48) {
    throw new Error(`Expected 48 half-hour states for queue ${group}`);
  }
  const hours = {};
  for (let i = 0; i < halves.length; i += 2) {
    const first = halves[i];
    const second = halves[i + 1];
    if (!HALF_STATES.has(first) || !HALF_STATES.has(second)) {
      throw new Error(`Invalid half-hour state for queue ${group}`);
    }
    hours[i / 2 + 1] = hourState(first, second);
  }
  return hours;
}

// One row per queue, in Kyiv wall-clock order. Missing days and failed requests are
// deliberately distinct: only the latter are eligible for recovery from a prior run.
export function fromHalfHours({ today, days, update = null, attention = null, failedDays = [], pendingGroups }) {
  if (!Object.hasOwn(days, today) && !pendingGroups?.length) throw new Error(`Missing schedule for ${today}`);
  const data = {};
  for (const [date, rows] of Object.entries(days)) {
    const groups = {};
    for (const [group, halves] of Object.entries(rows)) {
      if (!groupPattern.test(`GPV${group}`)) throw new Error(`Invalid queue ${group}`);
      groups[`GPV${group}`] = groupHours(group, halves);
    }
    if (!Object.keys(groups).length) throw new Error(`No queues for ${date}`);
    data[dayEpoch(date)] = groups;
  }
  const groupKeys = new Set(Object.values(data).flatMap(Object.keys));
  if (pendingGroups !== undefined) {
    const keys = new Set(pendingGroups.map(group => `GPV${group}`));
    if (Object.hasOwn(days, today) || keys.size !== pendingGroups.length ||
        [...keys].some(key => !groupPattern.test(key)) || [...groupKeys].some(key => !keys.has(key))) {
      throw new Error('Invalid pending schedule');
    }
    for (const key of keys) groupKeys.add(key);
  }
  return {
    fact: { data, update, today: dayEpoch(today) },
    preset: buildPreset(groupKeys, update),
    ...(pendingGroups && { pending: true }),
    attention,
    failedDays: failedDays.map(date => {
      if (Object.hasOwn(days, date)) throw new Error(`Conflicting schedule for ${date}`);
      return String(dayEpoch(date));
    }),
  };
}

export { parseDocument, DomUtils } from 'htmlparser2';

// Restrict rows and cells to the selected table, excluding nested tables.
export function tableRows(table) {
  return table.children
    .flatMap(node => ['thead', 'tbody', 'tfoot'].includes(node.name) ? node.children : [node])
    .filter(row => row.name === 'tr')
    .map(row => row.children.filter(cell => cell.name === 'td' || cell.name === 'th'));
}

// Read text nodes from an entire fragment or its first matching block.
// A fragment starts inside an implicit root. A selected block must close explicitly.
function readText(html, className, breaks) {
  if (className && !html.includes(className)) return null;
  const parts = [];
  let depth = className ? 0 : 1;
  let skipped = 0;
  let complete = !className;
  const parser = new Parser({
    onopentag(name, attributes) {
      if (skipped || ['script', 'style', 'template', 'noscript'].includes(name)) {
        skipped++;
      } else if (depth || attributes.class?.split(/\s+/).includes(className)) {
        depth++;
      }
    },
    ontext(text) {
      if (depth && !skipped) parts.push(text);
    },
    onclosetag(name, implied) {
      if (skipped) {
        skipped--;
        return;
      }
      if (!depth) return;
      if (breaks.includes(name)) parts.push('\n');
      if (--depth === 0) {
        complete = !implied;
        parser.pause();
      }
    },
  });
  parser.end(html);
  if (!complete) return null;
  return parts.join('').split('\n')
    .map(line => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n') || null;
}

export function textFromBlock(html, className) {
  return readText(html, className, ['p', 'br']);
}

export function textFromHtml(html) {
  return readText(html, null, ['p', 'br', 'div', 'li']) ?? '';
}

// Accept comments, single quotes and unquoted keys without executing page code.
export function parseLiteral(text) {
  try {
    return JSON.parse(text);
  } catch {
    return JSON5.parse(text);
  }
}

// Already-shaped schedules retain their original text for the published content hash.
export function fromEmbedded({ fact, preset = null, rawFact, rawPreset = '', attention = null }) {
  if (!fact || typeof fact !== 'object' || typeof rawFact !== 'string' || typeof rawPreset !== 'string') {
    throw new Error('Invalid embedded schedule');
  }
  return { fact, preset, attention, failedDays: [], hashInput: rawFact + '|' + rawPreset };
}

// Convert a complete list of local outage intervals [start, end) into a day's slots.
// Only an explicit empty list means uninterrupted service.
export function outageSlots(intervals) {
  if (!Array.isArray(intervals)) throw new Error('Missing outage intervals');
  const slots = Array(48).fill('on');
  function slot(time) {
    const match = /^([01]?\d|2[0-4]):(00|30)$/.exec(time);
    if (!match) throw new Error('Invalid outage time');
    return Number(match[1]) * 2 + Number(match[2]) / 30;
  }
  for (const interval of intervals) {
    if (!Array.isArray(interval) || interval.length !== 2) throw new Error('Invalid interval');
    const [start, end] = interval.map(slot);
    if (end > 48 || start >= end) throw new Error('Invalid outage range');
    slots.fill('off', start, end);
  }
  return slots;
}
