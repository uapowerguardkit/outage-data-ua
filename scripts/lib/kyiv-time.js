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

module.exports = { partsAt, kyivMidnightEpoch };
