const kyivParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const months = 'січня лютого березня квітня травня червня липня серпня вересня жовтня листопада грудня'.split(' ');

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function ukMonthNumber(name) {
  return months.indexOf(name.toLowerCase()) + 1 || null;
}

export function partsAt(ms) {
  return Object.fromEntries(kyivParts.formatToParts(new Date(ms))
    .filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
}

// Advance the Kyiv calendar date, including days that span 23 or 25 hours.
export function kyivDates(now = Date.now()) {
  const { year, month, day } = partsAt(now);
  return [0, 1].map(offset => new Date(Date.UTC(year, month - 1, day + offset)).toISOString().slice(0, 10));
}

// Unix epoch (seconds) of Kyiv midnight for a calendar date.
export function kyivMidnightEpoch(year, month, day) {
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
