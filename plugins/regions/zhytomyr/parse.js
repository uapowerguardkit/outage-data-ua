import { kyivDates, pad2 } from '../../../scripts/lib/kyiv-time.js';

function boundary(index) {
  return pad2(Math.floor(index / 2)) + (index % 2 ? ':30' : ':00');
}

const intervals = Array.from({ length: 48 }, (_, i) => boundary(i) + '-' + boundary(i + 1));

function cellState(cell) {
  const color = /(?:^|;)\s*background(?:-color)?\s*:\s*(#[0-9a-f]{6})\s*(?:;|$)/i.exec(cell.attribs.style)?.[1];
  switch (color?.toLowerCase()) {
    case '#ffffff': return 'on';
    case '#ff3333': return 'off';
    default: throw new Error('Unknown half-hour cell color');
  }
}

function readDay(header, rows, text) {
  // The merged queue heading is followed by a spacer and one column per half hour.
  const spacer = header?.length === 49 && !text(header[0]);
  const labels = header?.slice(spacer ? 1 : 0).map(text);
  if (labels?.length !== 48 || labels.some((label, i) => label.replace(/\s*[-–—]\s*/g, '-') !== intervals[i])) {
    throw new Error('Expected 48 consecutive half-hour labels');
  }
  if (rows.length !== 12) throw new Error('Expected twelve queue rows');
  const groups = {};
  for (const row of rows) {
    const index = row.findIndex(cell => /^[1-6]\.[12]$/.test(text(cell)));
    if (index < 0 || index > 1) throw new Error('Missing queue label');
    const group = text(row[index]);
    if (Object.hasOwn(groups, group)) throw new Error('Duplicate queue label');
    if (index === 1 && text(row[0]) && text(row[0]) !== group[0]) throw new Error('Conflicting queue number');
    const cells = row.slice(index + 1);
    if (spacer) {
      const gap = cells.shift();
      if (!gap || text(gap) || /background/i.test(gap.attribs.style)) throw new Error('Missing queue spacer');
    }
    if (cells.length !== 48) throw new Error('Expected 48 half-hour cells');
    groups[group] = cells.map(cellState);
  }
  return groups;
}

export default function parse(html, schedule, now = Date.now()) {
  const { parseDocument, DomUtils, fromHalfHours } = schedule;
  const document = parseDocument(html);
  const text = cell => DomUtils.textContent(cell).trim();
  const [today, tomorrow] = kyivDates(now);
  const days = {};
  for (const table of DomUtils.getElementsByTagName('table', document)) {
    const [head, header, ...rows] = schedule.tableRows(table);
    if (!head?.length) continue;
    const date = text(head.at(-1)).split('.').reverse().join('-');
    if (date !== today && date !== tomorrow) continue;
    if (Object.hasOwn(days, date)) throw new Error('Duplicate schedule date');
    days[date] = readDay(header, rows, text);
  }

  const stamp = /Дата оновлення інформації\s*[-–—]\s*(\d{2}:\d{2})\s+(\d{2}\.\d{2}\.\d{4})/.exec(DomUtils.innerText(document));
  const update = stamp ? stamp[2] + ' ' + stamp[1] : null;
  return fromHalfHours({ today, days, update });
}
