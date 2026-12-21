import { kyivDates, pad2, partsAt } from '../../../scripts/lib/kyiv-time.js';

function timestamp(ms) {
  const { year, month, day, hour, minute } = partsAt(ms);
  return `${pad2(day)}.${pad2(month)}.${year} ${pad2(hour)}:${pad2(minute)}`;
}

const queueOrInterval = /^(?:Черга )?\d+(?:\.\d+|:\d+\s*[-–—])/u;
const leadingDate = /^\d{2}\.\d{2}\.\d{4}\b/;
const clock = /\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g;

// Pick the latest edition before parsing its rows. A damaged correction must
// never turn an older edition into a newly confirmed schedule.
function latestEditions(html, schedule, dateOf, dates) {
  const { DomUtils: dom, parseDocument, textFromHtml } = schedule;
  const latest = new Map();
  const posts = dom.findAll(node => node.attribs['data-post'], parseDocument(html).children);
  for (const post of posts) {
    const body = dom.findOne(node => node.attribs.class?.split(/\s+/).includes('js-message_text'), post.children);
    if (!body) continue;
    const text = textFromHtml(dom.getOuterHTML(body));
    // A numeric date can start a heading line. Once the queue list starts,
    // reject any unexpected numeric line, including a second schedule.
    const lines = text.split('\n');
    const first = lines.findIndex(line => queueOrInterval.test(line) && !leadingDate.test(line));
    const heading = first < 0 ? text : lines.slice(0, first).join('\n');
    if (!heading.includes('ГПВ')) continue;
    const published = Date.parse(dom.findOne(node => node.name === 'time', post.children)?.attribs.datetime);
    if (!Number.isFinite(published)) throw new Error('Missing publication time');
    const possible = kyivDates(published);
    // A timestamp before a word can look like a day followed by a month.
    const date = dateOf(heading.replace(clock, ''), possible);
    if (!dates.includes(date) || !possible.includes(date)) continue;
    if (!latest.has(date) || published > latest.get(date).published) {
      latest.set(date, { published, text, rows: first < 0 ? [] : lines.slice(first) });
    } else if (published === latest.get(date).published && text !== latest.get(date).text) {
      latest.get(date).conflict = true;
    }
  }
  return latest;
}

function readQueues(lines, schedule, { row, separator, parseTime }) {
  const groups = {};
  for (const line of lines) {
    const match = row.exec(line);
    if (!match) {
      if (/^(?:Черга )?\d+[.:]\d+/u.test(line)) throw new Error('Unexpected bulletin line');
      continue;
    }
    const [, group, value] = match;
    if (!/^[1-6]\.[12]$/.test(group) || Object.hasOwn(groups, group)) throw new Error('Invalid bulletin queue');
    const intervals = /^[-–—]$/.test(value) ? [] : value.split(separator).map(range => {
      const times = range.split(/\s*[-–—]\s*/);
      if (times.length !== 2) throw new Error('Invalid bulletin interval');
      return times.map(parseTime);
    });
    groups[group] = schedule.outageSlots(intervals);
  }
  if (Object.keys(groups).length !== 12) throw new Error('Incomplete bulletin');
  return groups;
}

export function bulletinParser(format) {
  return (html, schedule, now) => {
    const dates = kyivDates(now);
    const editions = latestEditions(html, schedule, format.dateOf, dates);
    const days = {};
    const failedDays = [];
    let updated = 0;
    for (const [date, edition] of editions) {
      try {
        if (edition.conflict) throw new Error('Conflicting bulletin editions');
        days[date] = readQueues(edition.rows, schedule, format);
        updated = Math.max(updated, edition.published);
      } catch (error) {
        if (date === dates[0]) throw error;
        failedDays.push(date);
      }
    }
    return schedule.fromHalfHours({ today: dates[0], days, update: timestamp(updated), failedDays });
  };
}
