import { kyivDates, pad2, partsAt } from '../../../scripts/lib/kyiv-time.js';

function timestamp(ms) {
  const { year, month, day, hour, minute } = partsAt(ms);
  return `${pad2(day)}.${pad2(month)}.${year} ${pad2(hour)}:${pad2(minute)}`;
}

const queueOrInterval = /^(?:Черга )?\d+(?:\.\d+|:\d+\s*[-–—])/u;
const leadingDate = /^\d{2}\.\d{2}\.\d{4}\b/;
const clock = /\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g;

function collectEditions(html, schedule, { dateOf, completeShort }, dates) {
  const { DomUtils: dom, parseDocument, textFromHtml } = schedule;
  const editions = new Map();
  const posts = dom.findAll(node => node.attribs['data-post'], parseDocument(html).children);
  for (const post of posts) {
    const body = dom.findOne(node => node.attribs.class?.split(/\s+/).includes('js-message_text'), post.children);
    if (!body) continue;
    const text = textFromHtml(dom.getOuterHTML(body));
    // A numeric date can start a heading line. Once the queue list starts,
    // reject any unexpected numeric line, including a second schedule.
    const lines = text.split('\n');
    const first = lines.findIndex(line => (queueOrInterval.test(line) && !leadingDate.test(line)) ||
      (completeShort && /^Черга(?:\s|$)/iu.test(line)));
    const heading = first < 0 ? text : lines.slice(0, first).join('\n');
    if (!heading.includes('ГПВ')) continue;
    const published = Date.parse(dom.findOne(node => node.name === 'time', post.children)?.attribs.datetime);
    if (!Number.isFinite(published)) throw new Error('Missing publication time');
    const possible = kyivDates(published);
    // A timestamp before a word can look like a day followed by a month.
    const date = dateOf(heading.replace(clock, ''), possible);
    if (!dates.includes(date) || !possible.includes(date)) continue;
    if (!editions.has(date)) editions.set(date, new Map());
    const day = editions.get(date);
    if (!day.has(published)) day.set(published, { published, text, rows: first < 0 ? [] : lines.slice(first) });
    else if (day.get(published).text !== text) day.get(published).conflict = true;
  }
  return editions;
}

function readQueues(edition, schedule, { row, separator, parseTime, completeShort }) {
  if (edition.conflict) throw new Error('Conflicting bulletin editions');
  const groups = {};
  for (const line of edition.rows) {
    const match = row.exec(line);
    if (!match) {
      if (/^(?:Черга )?\d+[.:]\d+/u.test(line) || (completeShort && /^Черга(?:\s|$)/iu.test(line))) {
        throw new Error('Unexpected bulletin line');
      }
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
  const count = Object.keys(groups).length;
  if (!count || (!completeShort && count !== 12)) throw new Error('Incomplete bulletin');
  return groups;
}

export function bulletinParser(format) {
  return (html, schedule, now) => {
    const dates = kyivDates(now);
    const editions = collectEditions(html, schedule, format, dates);
    const days = {};
    const failedDays = [];
    let updated = 0;
    let omittedGroups = 0;
    let mergedEditions = 0;
    for (const [date, versions] of editions) {
      const [edition, previous] = [...versions.values()].sort((a, b) => b.published - a.published);
      try {
        const groups = readQueues(edition, schedule, format);
        const missing = 12 - Object.keys(groups).length;
        if (missing) {
          const sameDay = kyivDates(edition.published)[0] === date;
          const prior = sameDay && previous && readQueues(previous, schedule, format);
          const merged = format.completeShort(groups, prior, schedule, edition.published);
          if (date === dates[0]) {
            omittedGroups = missing;
            if (merged) mergedEditions = 2;
          }
        }
        days[date] = groups;
        updated = Math.max(updated, edition.published);
      } catch (error) {
        if (date === dates[0]) throw error;
        failedDays.push(date);
      }
    }
    const result = schedule.fromHalfHours({ today: dates[0], days, update: timestamp(updated), failedDays });
    if (omittedGroups) result.omittedGroups = omittedGroups;
    if (mergedEditions) result.mergedEditions = mergedEditions;
    return result;
  };
}
