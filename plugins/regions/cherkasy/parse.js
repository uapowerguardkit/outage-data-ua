import { forDate } from './source.js';

function publication(article) {
  const { date, title, updated, rows } = article;
  const stamp = updated.match(/^(\d{2})\.(\d{2})\.(\d{4}) ([01]\d|2[0-3]):([0-5]\d)$/);
  if (!stamp || !forDate(title, date) || !Array.isArray(rows) || !rows.length || rows.length > 12) {
    throw new Error('Incomplete announcement for ' + date);
  }
  const [, day, month, year, hour, minute] = stamp;
  const published = [year, month, day].join('-');
  const age = Date.parse(date) - Date.parse(published);
  if (age !== 0 && age !== 86400000) throw new Error('Unexpected publication date for ' + date);
  const revision = /оновл|змін|кориг/iu.test(title);
  const start = revision && !age ? Math.ceil((Number(hour) * 60 + Number(minute)) / 30) : 0;
  return { revision, start, updated, key: published + hour + minute, rows };
}

function parseDay(articles, schedule) {
  const posts = articles.map(publication).sort((a, b) => a.key.localeCompare(b.key));
  if (!posts.length || posts[0].revision) throw new Error('Missing initial schedule');
  const queues = {};
  for (const [index, post] of posts.entries()) {
    if (index && (!post.revision || posts[index - 1].key === post.key)) throw new Error('Ambiguous revision');
    const changes = new Map();
    for (const row of post.rows) {
      const match = row.match(/^([1-6]\.[12])(?:\s*:\s*|\s+)(.+)$/);
      if (!match || changes.has(match[1])) throw new Error('Unknown or duplicate queue');
      const [, group, ranges] = match;
      const intervals = ranges.split(/\s*[,;]\s*/).map(range => {
        const parts = range.match(/^(\d{1,2}:[03]0)\s*[-–—]\s*(\d{1,2}:[03]0)$/);
        if (!parts) throw new Error('Invalid interval for ' + group);
        return parts.slice(1);
      });
      changes.set(group, schedule.outageSlots(intervals));
    }
    // An omitted group has no planned outages in the new edition's window.
    for (const group of schedule.standardGroups) {
      const slots = changes.get(group) ?? schedule.outageSlots([]);
      queues[group] = post.start ? queues[group].slice(0, post.start).concat(slots.slice(post.start)) : slots;
    }
  }
  return { queues, latest: posts.at(-1) };
}

export default function parse(snapshot, schedule) {
  const { dates: [today, tomorrow], articles } = JSON.parse(snapshot);
  if (Date.parse(tomorrow) - Date.parse(today) !== 86400000) throw new Error('Invalid snapshot dates');
  const current = parseDay(articles.filter(item => item.date === today), schedule);
  const days = { [today]: current.queues };
  let latest = current.latest;
  const pending = articles.filter(item => item.date === tomorrow);
  const failedDays = [];
  if (pending.length) {
    try {
      const next = parseDay(pending, schedule);
      days[tomorrow] = next.queues;
      if (next.latest.key > latest.key) latest = next.latest;
    } catch {
      console.warn('[WARN] Cherkasy schedule for tomorrow could not be parsed');
      failedDays.push(tomorrow);
    }
  }
  const result = schedule.fromHalfHours({ today, days, update: latest.updated, failedDays });
  result.omittedGroups = 12 - current.latest.rows.length;
  return result;
}
