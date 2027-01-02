import { kyivDates, pad2, ukMonthNumber } from '../../../scripts/lib/kyiv-time.js';

const groups = Array.from({ length: 12 }, (_, i) => `${Math.floor(i / 2) + 1}.${i % 2 + 1}`);

function matchesDate(text, date) {
  const match = /(?:^|\s)(\d{1,2})\s+(\p{L}+)(?:\s+(\d{4}))?/u.exec(text);
  if (!match) return false;
  const [, day, month, year] = match;
  return date === [year ?? date.slice(0, 4), pad2(ukMonthNumber(month)), pad2(day)].join('-');
}

function readDay(article, date, html, schedule) {
  const { DomUtils, textFromHtml, outageSlots } = schedule;
  if (!article || !/<\/article>$/i.test(html.slice(article.startIndex, article.endIndex + 1))) {
    throw new Error('Missing or truncated schedule');
  }
  const body = DomUtils.findOne(node => node.name === 'div' && node.attribs.class?.split(/\s+/).includes('content'), article.children);
  if (!body) throw new Error('Missing announcement body');
  const lines = textFromHtml(DomUtils.getOuterHTML(body)).split('\n');
  const marker = lines.findIndex(line => /^Години відсутності електропостачання .*черг.*:$/iu.test(line));
  if (marker < 1 || !matchesDate(lines.slice(0, marker).join(' '), date)) {
    throw new Error('Missing or misdated outage list');
  }

  // A bulletin lists only affected queues. An aggregate forecast or an empty
  // list is insufficient evidence of an uninterrupted day.
  const outages = new Map();
  for (const line of lines.slice(marker + 1)) {
    if (/^Також .*\(ГОП\)/iu.test(line)) continue;
    const row = /^([1-6]\.[12])\s*:\s*(.+)$/.exec(line);
    if (!row || outages.has(row[1])) throw new Error('Unknown or duplicate outage row');
    const intervals = row[2].split(/\s*[,;]\s*/).map(range => {
      const match = /^(\d{1,2}:\d{2})\s*[-–—]\s*(\d{1,2}:\d{2})$/.exec(range);
      if (!match) throw new Error('Invalid outage interval');
      return match.slice(1);
    });
    outages.set(row[1], intervals);
  }
  if (!outages.size) throw new Error('Empty outage list');
  return Object.fromEntries(groups.map(group => [group, outageSlots(outages.get(group) ?? [])]));
}

export default function parse(html, schedule, now = Date.now()) {
  const { DomUtils, parseDocument } = schedule;
  const document = parseDocument(html, { withStartIndices: true, withEndIndices: true });
  const [today, tomorrow] = kyivDates(now);
  const latest = {};
  // Newest first. The clock alone cannot distinguish two revisions on either side of midnight.
  for (const article of DomUtils.getElementsByTagName('article', document)) {
    const heading = article.children.find(child => child.name === 'h2');
    if (!heading) continue;
    const title = DomUtils.textContent(heading).trim();
    if (!/ГПВ/iu.test(title) || /прогноз/iu.test(title)) continue;
    for (const date of [today, tomorrow]) {
      if (matchesDate(title, date)) latest[date] ??= article;
    }
  }
  const days = { [today]: readDay(latest[today], today, html, schedule) };
  const failedDays = [];
  if (latest[tomorrow]) {
    try {
      days[tomorrow] = readDay(latest[tomorrow], tomorrow, html, schedule);
    } catch {
      failedDays.push(tomorrow);
    }
  }
  return schedule.fromHalfHours({ today, days, failedDays });
}
