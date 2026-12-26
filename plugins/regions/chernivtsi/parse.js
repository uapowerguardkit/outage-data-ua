import { kyivDates, pad2 } from '../../../scripts/lib/kyiv-time.js';
import { messages } from '../shared/messages.js';

const queues = Array.from({ length: 12 }, (_, index) => String(index + 1));
const marker = new Map([['u:з', 'on'], ['o:в', 'off'], ['s:мз', 'maybe']]);
const elements = (parent, tag) => parent?.children?.filter(el => el.name === tag) ?? [];
export const dateLabel = date => date.split('-').reverse().join('.');

function readTable(doc, date, dom) {
  const text = el => el && dom.textContent(el).replace(/\s+/g, '');
  const tables = dom.findAll(el => el.attribs.id === 'gsv', doc.children);
  const [labels] = elements(tables[0], 'ul');
  const [matrix] = elements(tables[0], 'div');
  const groups = elements(labels, 'li');
  const rows = elements(matrix, 'div');
  if (tables.length !== 1 || text(elements(labels, 'p')[0]) !== dateLabel(date) ||
      groups.length !== queues.length || rows.length !== queues.length) {
    throw new Error('Unexpected day or queue count');
  }
  const hours = elements(elements(matrix, 'p')[0], 'u');
  if (hours.length !== 24 || hours.some((column, i) => {
    // The last column also prints the closing midnight between its labels.
    const label = text(column);
    const start = pad2(i) + ':00';
    const half = pad2(i) + ':30';
    return label !== start + half && !(i === 23 && label === start + '00:00' + half);
  })) throw new Error('Invalid half-hour scale');

  const result = {};
  for (const [i, queue] of queues.entries()) {
    if (groups[i].attribs['data-id'] !== queue || text(elements(groups[i], 'b')[0]) !== queue ||
        rows[i].attribs['data-id'] !== queue) throw new Error('Mismatched queue');
    const cells = rows[i].children.filter(el => el.name);
    if (cells.length !== 48) throw new Error('Incomplete day');
    const halves = cells.map(cell => {
      const state = marker.get(cell.name + ':' + text(cell).toLowerCase());
      if (!state) throw new Error('Unknown half-hour marker');
      return state;
    });
    // There is no public hourly status for an outage and an uncertain half.
    for (let j = 0; j < halves.length; j += 2) {
      const pair = halves.slice(j, j + 2);
      if (pair.includes('off') && pair.includes('maybe')) throw new Error('Ambiguous hour');
    }
    result[queue] = halves;
  }
  return result;
}

// Only a dated confirmation for every queue can explain a hidden current table.
// Any newer announcement without a clear, different date invalidates the claim.
function confirmUnrestricted(html, date, now, schedule) {
  let latest = -Infinity;
  let confirmed = false;
  let historical = false;
  for (const { text, published } of messages(html, schedule)) {
    const dates = [...new Set(text.match(/\b\d{2}\.\d{2}\.\d{4}\b/g))];
    if (dates.length === 1 && dates[0] !== dateLabel(date)) {
      const target = dates[0].split('.').reverse().join('-');
      if (target < date && Number.isFinite(published) && kyivDates(published).includes(target)) historical = true;
      continue;
    }
    if (!Number.isFinite(published) || published > now) throw new Error('Invalid announcement time');
    if (published < latest) continue;
    const [title, notice, ...footer] = text.split('\n');
    confirmed = published > latest && kyivDates(published).includes(date) && dates.length === 1 &&
      title.replace(/^✨\s*/u, '') === 'На ' + dateLabel(date) &&
      /^Електропостачання без обмежень для всіх груп споживачів[!.]$/u.test(notice) &&
      footer.every(line => /^(?:☝️?\s*Дізнатись номер|❗️?\s*(?:У години пікового|Передати показники))/u.test(line)) &&
      !/крім|винят|зміни|аварійн|відключенн|обмеженн[яю]|\d{1,2}:\d{2}/iu.test(footer.join(' '));
    latest = published;
  }
  if (latest === -Infinity && historical) return null;
  if (!confirmed) throw new Error('Unconfirmed full-day supply');
  return Object.fromEntries(queues.map(queue => [queue, Array(48).fill('on')]));
}

export default function parse(html, schedule, now = Date.now()) {
  const { page, bulletin, next } = JSON.parse(html);
  const { parseDocument, DomUtils: dom } = schedule;
  const doc = parseDocument(page);
  const [today, tomorrow] = kyivDates(now);
  const byId = id => dom.getElementById(id, doc.children);
  const days = {};
  const failedDays = [];
  const inlineTomorrow = byId('gsv_24h_v2');
  if (byId('gsv_24h') || inlineTomorrow) {
    const current = confirmUnrestricted(bulletin, today, now, schedule);
    if (current) days[today] = current;
  } else {
    days[today] = readTable(doc, today, dom);
  }
  if (inlineTomorrow) {
    days[tomorrow] = readTable(doc, tomorrow, dom);
  } else if (next !== undefined) {
    try {
      const other = parseDocument(next);
      if (dom.getElementById('gsv_24h', other.children) || dom.getElementById('gsv_24h_v2', other.children)) {
        throw new Error('Hidden next-day table');
      }
      days[tomorrow] = readTable(other, tomorrow, dom);
    } catch {
      failedDays.push(tomorrow);
    }
  }
  return schedule.fromHalfHours({ today, days, failedDays, pendingGroups: days[today] ? undefined : queues });
}
