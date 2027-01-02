import { kyivDates } from '../../../scripts/lib/kyiv-time.js';

function parseIntervals(text, outageSlots) {
  const intervals = text.replace(/\s*[-–—]\s*/g, '-').split(/[\s,;]+/);
  return outageSlots(intervals.map(interval => interval.split('-')));
}

function checkColumns(row) {
  if (row.some(cell => Number(cell.attribs.colspan ?? 1) !== 1 || Number(cell.attribs.rowspan ?? 1) !== 1)) {
    throw new Error('Ambiguous merged schedule cells');
  }
}

export default function parse(html, schedule, now = Date.now()) {
  const { parseDocument, DomUtils, outageSlots, fromHalfHours, textFromHtml } = schedule;
  const document = parseDocument(html);
  const [today, tomorrow] = kyivDates(now);
  const days = {};
  let pendingGroups;
  const seen = new Set();

  for (const table of DomUtils.getElementsByTagName('table', document)) {
    const rows = schedule.tableRows(table);
    const headers = rows.filter(row => row.length && DomUtils.textContent(row[0]).trim() === 'Підчерга');
    if (!headers.length) continue;
    if (headers.length > 1) throw new Error('Ambiguous queue headers');
    checkColumns(headers[0]);
    const groups = headers[0].slice(1).map(cell => DomUtils.textContent(cell).trim());
    if (groups.length !== 12 || new Set(groups).size !== 12 || groups.some(key => !/^[1-6]\.[12]$/.test(key))) {
      throw new Error('Expected twelve distinct queue columns');
    }

    for (const [label, ...cells] of rows) {
      if (!label) continue;
      const date = DomUtils.textContent(label).trim().split('.').reverse().join('-');
      if (date !== today && date !== tomorrow) continue;
      if (seen.has(date)) throw new Error('Duplicate schedule date');
      seen.add(date);
      if (cells.length !== groups.length) throw new Error('Incomplete schedule row');
      checkColumns([label, ...cells]);
      const values = cells.map(cell => textFromHtml(DomUtils.getInnerHTML(cell)));
      if (values.every(text => text === 'Очікується')) {
        if (date === today) pendingGroups = groups;
        continue;
      }
      days[date] = Object.fromEntries(groups.map((group, index) =>
        [group, parseIntervals(values[index], outageSlots)]));
    }
  }

  const update = /Оновлено:\s*(\d{2}\.\d{2}\.\d{4} \d{2}:\d{2})/.exec(DomUtils.innerText(document))?.[1] ?? null;
  return fromHalfHours({ today, days, update, pendingGroups });
}
