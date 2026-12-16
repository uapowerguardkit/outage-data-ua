/**
 * Adapter for the Poltava region (regionId `poltava`).
 *
 * The source page does not embed `DisconSchedule.fact/preset`. It loads the hourly schedule separately as
 * an HTML fragment with `table.gpv-table`: one row per queue (1.1 … 6.2) and 48 half-hour cells, coloured
 * `gpv-s1` (power on), `gpv-s2` (power off) or `gpv-s3` (switching, power may be absent).
 *
 * The fetcher stores the raw responses for today and tomorrow in a JSON snapshot embedded in
 * outputs/poltava.html (see buildSnapshot). The parser converts that snapshot into the common
 * `fact`/`preset` shape used by the other regions, so consumers and rendering work unchanged.
 */

const SNAPSHOT_ID = 'poltava-schedule-snapshot';

// Requests made by the source page, relative to the URL configured in REGION_SOURCES_JSON.
const ENDPOINTS = { schedule: '/customs/newgpv-info.php', emergency: '/customs/unloading-info.php' };

const HALF_STATE = { s1: 'on', s2: 'off', s3: 'maybe' };

// Every schedule table must list all of these queues.
const GROUPS = ['1.1', '1.2', '2.1', '2.2', '3.1', '3.2', '4.1', '4.2', '5.1', '5.2', '6.1', '6.2'].map(q => `GPV${q}`);

// Two half-hour states of one hour → common hour state.
// `maybe` next to a definite half follows the period list published by the source (a half-hour of switching that
// ends an outage is not counted as part of it), so only on/maybe pairs produce m-states.
function hourState(first, second) {
  if (first === second) return first === 'on' ? 'yes' : first === 'off' ? 'no' : 'maybe';
  if (first === 'off') return 'first';
  if (second === 'off') return 'second';
  return first === 'maybe' ? 'mfirst' : 'msecond';
}

const MONTHS_GENITIVE = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];

const kyivParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function partsAt(ms) {
  return Object.fromEntries(kyivParts.formatToParts(new Date(ms))
    .filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
}

// Unix epoch (seconds) of Kyiv midnight for a calendar date.
function kyivMidnightEpoch(year, month, day) {
  const wall = Date.UTC(year, month - 1, day);
  let instant = wall;
  for (let i = 0; i < 4; i++) {
    const p = partsAt(instant);
    const correction = wall - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    if (correction === 0) break;
    instant += correction;
  }
  return Math.round(instant / 1000);
}

function pad2(n) { return String(n).padStart(2, '0'); }

// "dd-MM-yyyy" request dates, for the Kyiv calendar day of `now` and the following one.
function requestDates(now = Date.now()) {
  const p = partsAt(now);
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  return [
    `${pad2(p.day)}-${pad2(p.month)}-${p.year}`,
    `${pad2(next.getUTCDate())}-${pad2(next.getUTCMonth() + 1)}-${next.getUTCFullYear()}`,
  ];
}

// Only the regional API client uses the proxy. Keep credentials out of the shared browser.
async function createProxyClient(proxyUrl) {
  const url = new URL(proxyUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid proxy protocol');
  return require('playwright').request.newContext({
    proxy: {
      server: url.origin,
      username: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
    },
  });
}

async function fetchDays({ baseUrl, dates = requestDates(), timeoutMs = 12_000, proxyUrl }) {
  let client;
  if (proxyUrl) {
    try {
      client = await createProxyClient(proxyUrl);
    } catch {
      console.warn('[WARN] Poltava proxy initialization failed');
      const failed = dates.map(date => ({ date, status: 0, body: '' }));
      return { days: failed, unloading: [] };
    }
  }

  async function post(endpoint, date) {
    let timer;
    let controller;
    try {
      const url = new URL(endpoint, baseUrl);
      const headers = { 'X-Requested-With': 'XMLHttpRequest', Referer: baseUrl };
      const form = { seldate: JSON.stringify({ date_in: date }) };
      if (client) {
        const res = await client.post(url.href, { form, headers, timeout: timeoutMs, maxRedirects: 0 });
        return { date, status: res.status(), body: await res.text() };
      }
      controller = new AbortController();
      timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch(url, {
        method: 'POST', body: new URLSearchParams(form), signal: controller.signal, headers,
      });
      return { date, status: res.status, body: await res.text() };
    } catch (error) {
      const timedOut = controller?.signal.aborted || error.name === 'TimeoutError';
      const reason = timedOut ? 'timeout' : client ? 'proxy request failed' : error.cause?.code || error.name;
      console.warn(`[WARN] Poltava ${endpoint === ENDPOINTS.schedule ? 'schedule' : 'notice'} ${date}: ${reason}`);
      return { date, status: 0, body: '' };
    } finally {
      clearTimeout(timer);
    }
  }
  const requestBothDays = endpoint => Promise.all(dates.map(date => post(endpoint, date)));
  try {
    const [days, unloading] = await Promise.all([requestBothDays(ENDPOINTS.schedule), requestBothDays(ENDPOINTS.emergency)]);
    return { days, unloading };
  } finally {
    await client?.dispose();
  }
}

/**
 * @param {{ days: Array<{ date: string, status: number, body: string }>, unloading?: Array<{ date: string, status: number, body: string }> }} snapshot
 */
function buildSnapshot(snapshot) {
  const json = JSON.stringify(snapshot).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>Poltava schedule snapshot</title></head><body>\n<script type="application/json" id="${SNAPSHOT_ID}">${json}</script>\n</body></html>\n`;
}

function readSnapshot(html) {
  const m = html.match(new RegExp(`<script[^>]*id="${SNAPSHOT_ID}"[^>]*>([\\s\\S]*?)</script>`));
  if (!m) throw new Error('Schedule snapshot not found');
  return JSON.parse(m[1]);
}

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function htmlToText(html) {
  return decodeEntities(html
    .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, '\n')
    .replace(/<[^>]*>/g, ''))
    .split('\n')
    .map(line => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

// Rows of the horizontal table: { 'GPV1.1': { '1': 'yes', …, '24': 'no' }, … }
function parseGpvTable(body) {
  const start = body.indexOf('<table class="gpv-table"');
  if (start === -1) return null;
  const end = body.indexOf('</table>', start);
  if (end === -1) throw new Error('Unterminated gpv-table');
  const table = body.slice(start, end);
  const groups = {};
  for (const [, row] of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    const queue = row.match(/<td class="gpv-q"[^>]*>\s*(\d+\.\d+)\s*<\/td>/);
    if (!queue) continue;
    const key = `GPV${queue[1]}`;
    if (!GROUPS.includes(key)) throw new Error(`Unexpected queue ${key}`);
    if (Object.hasOwn(groups, key)) throw new Error(`Duplicate queue ${key}`);
    const halves = [...row.matchAll(/<td class="gpv-c\b([^"]*)"/g)].map(([, cls]) => {
      const s = cls.match(/\bgpv-(s[123])\b/);
      if (!s) throw new Error(`Unknown cell state "${cls.trim()}" for queue ${queue[1]}`);
      return HALF_STATE[s[1]];
    });
    if (halves.length !== 48) throw new Error(`Queue ${queue[1]} has ${halves.length} half-hour cells, expected 48`);
    const hours = {};
    for (let h = 0; h < 24; h++) hours[String(h + 1)] = hourState(halves[2 * h], halves[2 * h + 1]);
    groups[key] = hours;
  }
  const missing = GROUPS.filter(k => !groups[k]);
  if (missing.length) throw new Error(`Schedule table has no rows for ${missing.join(', ')}`);
  return groups;
}

// "Оновлено: 14 грудня 2026 14:51" → "14.12.2026 14:51"
function parseUpdated(body) {
  const m = htmlToText(body).match(/Оновлено:\s*(\d{1,2})\s+([а-яіїєґ']+)\s+(\d{4})\s+(\d{1,2}):(\d{2})/i);
  if (!m) return null;
  const month = MONTHS_GENITIVE.indexOf(m[2].toLowerCase());
  if (month === -1) return null;
  return `${pad2(m[1])}.${pad2(month + 1)}.${m[3]} ${pad2(m[4])}:${m[5]}`;
}

function updateKey(update) {
  const m = update && update.match(/^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2})$/);
  return m ? `${m[3]}${m[2]}${m[1]}${m[4]}${m[5]}` : '';
}

// Notice above the table, e.g. "… 14 грудня 2026 року з 00:00 по 00:30 застосовується ГПВ в обсязі 1.5 черги …"
function noticeText(body) {
  const cut = ['<p class="gpv-title"', '<div class="gpv-box"', '<table'].map(s => body.indexOf(s)).filter(i => i !== -1);
  const head = cut.length ? body.slice(0, Math.min(...cut)) : body;
  return htmlToText(head) || null;
}

// Emergency outage schedule (ГАВ, unloadingtypeid = 1).
function emergencyText(entries) {
  const lines = [];
  for (const { body } of entries || []) {
    let list;
    try { list = JSON.parse(body || '[]'); } catch { continue; }
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (Number(item?.unloadingtypeid) !== 1) continue;
      const date = String(item.unloaddata || '').replace(/-/g, '.');
      const time = `${pad2(item.beginhour ?? 0)}:${pad2(item.beginminute ?? 0)}`;
      lines.push(`${date} з ${time} в Полтавській області застосований графік аварійного відключення (ГАВ).`);
    }
  }
  return lines;
}

const WEEKDAYS = ['1', '2', '3', '4', '5', '6', '7'];

function buildPreset(groupKeys, update) {
  const timeZone = {};
  for (let h = 0; h < 24; h++) timeZone[String(h + 1)] = [`${pad2(h)}-${pad2(h + 1)}`, `${pad2(h)}:00`, `${pad2(h + 1)}:00`];
  const sortKey = k => k.match(/\d+/g).map(Number);
  const keys = [...groupKeys].sort((a, b) => {
    const [a1, a2] = sortKey(a); const [b1, b2] = sortKey(b);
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
  const m = String(date || '').match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!m) throw new Error(`Invalid schedule date "${date}"`);
  return kyivMidnightEpoch(Number(m[3]), Number(m[2]), Number(m[1]));
}

// The notice names the effective date. The separate update timestamp can be from the day before.
function scheduleDate(notice) {
  const dates = [...(notice || '').matchAll(/\b(\d{1,2})\s+([а-яіїєґ]+)\s+(\d{4})\s+року/gi)];
  if (dates.length !== 1) return null;
  const [, day, monthName, year] = dates[0];
  const month = MONTHS_GENITIVE.indexOf(monthName.toLowerCase()) + 1;
  return month ? `${pad2(day)}-${pad2(month)}-${year}` : null;
}

// One day's response → { groups, notice, update }; `groups` is null when only a notice (or nothing) is published.
function parseDay({ date, status, body }) {
  if (status !== 200) throw new Error(`HTTP ${status} for ${date}`);
  const text = String(body || '');
  const groups = parseGpvTable(text);
  const notice = noticeText(text);
  if (groups && scheduleDate(notice) !== date) {
    throw new Error(`Missing or mismatched schedule date for ${date}`);
  }
  return { groups, notice, update: groups && parseUpdated(text) };
}

/**
 * Converts a snapshot into { fact, preset, attention, failedDays }.
 * Throws when today's schedule is absent or malformed, so the caller keeps the previous data.
 * Tomorrow is optional: if its response is broken, its epoch is listed in `failedDays`.
 */
function parseSnapshot(html) {
  const { days, unloading } = readSnapshot(html);
  const [todayResponse, tomorrowResponse] = days || [];
  if (!todayResponse) throw new Error('Schedule snapshot has no days');

  const today = dayEpoch(todayResponse.date);
  const current = parseDay(todayResponse);
  if (!current.groups) throw new Error(`No schedule table for ${todayResponse.date}`);

  const data = { [String(today)]: current.groups };
  const parsed = [current];
  const failedDays = [];
  if (tomorrowResponse) {
    const expectedDate = requestDates(today * 1000)[1];
    const tomorrow = dayEpoch(expectedDate);
    try {
      if (tomorrowResponse.date !== expectedDate) throw new Error('Unexpected next day');
      const next = parseDay(tomorrowResponse);
      if (next.groups) data[String(tomorrow)] = next.groups;
      parsed.push(next);
    } catch (e) {
      console.warn(`[WARN] Tomorrow's schedule skipped: ${e.message}`);
      failedDays.push(String(tomorrow));
    }
  }

  // Stays null when the source gives no update time: the fetch time says nothing about the schedule's age.
  const update = parsed.map(day => day.update).filter(Boolean)
    .sort((a, b) => updateKey(a).localeCompare(updateKey(b))).pop() ?? null;
  const notices = parsed.map(day => day.notice).filter(Boolean);
  const groupKeys = new Set(Object.values(data).flatMap(Object.keys));
  return {
    fact: { data, update, today },
    preset: buildPreset(groupKeys, update),
    attention: [...emergencyText(unloading), ...notices].join('\n') || null,
    failedDays,
  };
}

module.exports = {
  ENDPOINTS,
  fetchDays,
  buildSnapshot,
  parseSnapshot,
  requestDates,
  kyivMidnightEpoch,
  hourState,
};
