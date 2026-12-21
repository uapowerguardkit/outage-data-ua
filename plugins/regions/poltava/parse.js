const { readSnapshot, requestDates } = require('./source');

const HALF_STATE = { s1: 'on', s2: 'off', s3: 'maybe' };

// Every schedule table must list all of these queues.
const GROUPS = ['1.1', '1.2', '2.1', '2.2', '3.1', '3.2', '4.1', '4.2', '5.1', '5.2', '6.1', '6.2'];

const MONTHS_GENITIVE = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];

function pad2(n) { return String(n).padStart(2, '0'); }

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

// Keep each row in source order, one state per half hour.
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
    const key = queue[1];
    if (!GROUPS.includes(key)) throw new Error(`Unexpected queue ${key}`);
    if (Object.hasOwn(groups, key)) throw new Error(`Duplicate queue ${key}`);
    const halves = [...row.matchAll(/<td class="gpv-c\b([^"]*)"/g)].map(([, cls]) => {
      const s = cls.match(/\bgpv-(s[123])\b/);
      if (!s) throw new Error(`Unknown cell state "${cls.trim()}" for queue ${queue[1]}`);
      return HALF_STATE[s[1]];
    });
    if (halves.length !== 48) throw new Error(`Queue ${queue[1]} has ${halves.length} half-hour cells, expected 48`);
    groups[key] = halves;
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

function isoDate(date) {
  const m = String(date || '').match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!m) throw new Error(`Invalid schedule date "${date}"`);
  return `${m[3]}-${m[2]}-${m[1]}`;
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

module.exports = function parse(html, schedule) {
  const { days, unloading } = readSnapshot(html);
  const [todayResponse, tomorrowResponse] = days || [];
  if (!todayResponse) throw new Error('Schedule snapshot has no days');

  const today = isoDate(todayResponse.date);
  const current = parseDay(todayResponse);
  if (!current.groups) throw new Error(`No schedule table for ${todayResponse.date}`);

  const rows = { [today]: current.groups };
  const parsed = [current];
  const failedDays = [];
  if (tomorrowResponse) {
    const expectedDate = requestDates(Date.parse(today))[1];
    const tomorrow = isoDate(expectedDate);
    try {
      if (tomorrowResponse.date !== expectedDate) throw new Error('Unexpected next day');
      const next = parseDay(tomorrowResponse);
      if (next.groups) rows[tomorrow] = next.groups;
      parsed.push(next);
    } catch (e) {
      console.warn(`[WARN] Tomorrow's schedule skipped: ${e.message}`);
      failedDays.push(tomorrow);
    }
  }

  // Stays null when the source gives no update time: the fetch time says nothing about the schedule's age.
  const update = parsed.map(day => day.update).filter(Boolean)
    .sort((a, b) => updateKey(a).localeCompare(updateKey(b))).pop() ?? null;
  const notices = parsed.map(day => day.notice).filter(Boolean);
  return schedule.fromHalfHours({
    today,
    days: rows,
    update,
    attention: [...emergencyText(unloading), ...notices].join('\n') || null,
    failedDays,
  });
};
