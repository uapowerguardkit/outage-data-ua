import { isDeepStrictEqual } from 'node:util';
import { fromHalfHours, standardGroups } from '../../../scripts/lib/schedule.js';
import { kyivDates, pad2 } from '../../../scripts/lib/kyiv-time.js';
import { createRegionalHttp } from '../../../scripts/lib/regional-http.js';
import { latestBulletin } from './emergency-status.js';

const numbered = n => Array.from({ length: n }, (_, i) => (i + 1) + '.1');
const expected = { kyiv: numbered(60), 'kyiv-region': standardGroups, dnipro: numbered(18), odesa: standardGroups, khmelnytskyi: standardGroups };

function requireValid(condition) {
  if (!condition) throw new Error('Invalid backup schedule');
}

function readDay(schedule, groups, date) {
  return Object.fromEntries(groups.map(group => {
    const slots = schedule[group][date];
    requireValid(slots && Object.keys(slots).length === 48);
    const halves = Array.from({ length: 48 }, (_, i) => {
      const value = slots[pad2(Math.floor(i / 2)) + (i % 2 ? ':30' : ':00')];
      requireValid(value === 1 || value === 2);
      return value === 2 ? 'off' : 'on';
    });
    return [group, halves];
  }));
}

function warning(status, flag) {
  if (status === 'active') return [true, 'Екстрені відключення. Плановий графік не діє.'];
  if (status === 'partial') return [null, 'На частині території діють екстрені відключення. Графік може не діяти.'];
  if (status === 'disruption') return [null, 'Повідомлено про аварію або масові відключення. Графік може не діяти.'];
  if (flag === null || (status === 'cleared' && flag)) return [null, 'Статус екстрених відключень суперечливий. Графік може не діяти.'];
  if (flag) return [true, 'Екстрені відключення. Плановий графік не діє.'];
  return [false, status === 'cleared' ? 'Відновлено планові графіки. Резервні дані.' : 'Плановий графік із резервного джерела.'];
}

export function convertBackup(region, keys, source, bulletin, now) {
  const groups = expected[region];
  const [today, tomorrow] = kyivDates(now);
  requireValid(Array.isArray(groups) && source.date_today === today && Array.isArray(keys) &&
    keys.length === (region === 'dnipro' ? 2 : 1) && new Set(keys).size === keys.length);
  const rows = keys.map(key => {
    const matches = source.regions.filter(r => r.cpu === key);
    requireValid(typeof key === 'string' && key && matches.length === 1 && typeof matches[0].emergency === 'boolean');
    return matches[0];
  });
  const { schedule, emergency } = rows[0];
  requireValid(rows.every(r => isDeepStrictEqual(schedule, r.schedule)));
  requireValid(Object.keys(schedule).length === groups.length && groups.every(g => schedule[g]));
  const days = { [today]: readDay(schedule, groups, today) };
  if (groups.some(g => Object.hasOwn(schedule[g], tomorrow))) {
    requireValid(source.date_tomorrow === tomorrow);
    days[tomorrow] = readDay(schedule, groups, tomorrow);
  }
  const flag = rows.every(r => r.emergency === emergency) ? emergency : null;
  const [resolved, attention] = warning(bulletin, flag);
  const parsed = fromHalfHours({ today, days, attention });
  // Keep historical image paths without inventing any weekly or daily intervals.
  if (region === 'kyiv' || region === 'dnipro') {
    const historical = standardGroups.filter(g => g.endsWith('.2'));
    if (region === 'dnipro') historical.push(...standardGroups.map(g => String(1000 + Number(g))));
    for (const group of historical) {
      parsed.preset.data['GPV' + group] = Object.fromEntries(Object.keys(parsed.preset.days).map(day => [day, {}]));
      parsed.preset.sch_names['GPV' + group] = 'Черга ' + group;
    }
  }
  return { ...parsed, backup: { emergency: resolved, bulletin } };
}

export async function download(region, source) {
  requireValid(new URL(source).protocol === 'https:');
  const http = createRegionalHttp({ region, source });
  try {
    const { status, body } = await http.request(source);
    requireValid(status === 200 && body.length <= 8_000_000);
    return body;
  } finally {
    await http.close();
  }
}

export async function loadBackup(region, config, read = download) {
  requireValid(Object.hasOwn(expected, region));
  const { schedule, notices, keys } = JSON.parse(config);
  const [body, html] = await Promise.all([
    read(region, schedule),
    region === 'khmelnytskyi' ? '' : read(region, notices).catch(() => ''),
  ]);
  const now = Date.now();
  return convertBackup(region, keys[region], JSON.parse(body), latestBulletin(html, region, now), now);
}
