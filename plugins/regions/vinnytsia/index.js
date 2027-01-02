import { isDeepStrictEqual } from 'node:util';
import { kyivDates, pad2 } from '../../../scripts/lib/kyiv-time.js';

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}
export function validators({ standardGroups, fromHalfHours, outageSlots }) {
  function groups(map) {
    check(
      map && Object.keys(map).length === 12 && standardGroups.every((g) => Object.hasOwn(map, g)),
      'invalid group set'
    );
  }
  function normalize(today, rows, emergency) {
    check(
      Object.values(rows).some((row) => row.includes('off')),
      'unconfirmed all-day supply'
    );
    return fromHalfHours({
      today,
      days: { [today]: rows },
      attention: emergency ? 'Екстрені відключення. Графік може не діяти.' : null,
    });
  }
  function primary(data, now) {
    const [today] = kyivDates(now);
    check(data.date_today === today, 'wrong date');
    const matches = data.regions.filter((r) => r.cpu === 'vinnytsia');
    check(matches.length === 1 && typeof matches[0].emergency === 'boolean', 'invalid region');
    const { schedule, emergency } = matches[0];
    groups(schedule);
    const rows = {};
    for (const g of standardGroups) {
      const slots = schedule[g][today];
      check(slots && Object.keys(slots).length === 48, 'incomplete day');
      rows[g] = Array.from({ length: 48 }, (_, i) => {
        const value = slots[pad2(Math.floor(i / 2)) + (i % 2 ? ':30' : ':00')];
        check(value === 1 || value === 2, 'unknown state');
        return value === 1 ? 'on' : 'off';
      });
    }
    return normalize(today, rows, emergency);
  }
  function reserve(data, now) {
    const [today] = kyivDates(now);
    const fetched = Date.parse(data.fetchedAt);
    check(
      data.id === 'vinnytsia' && data.status === 'ok' && typeof data.emergency?.active === 'boolean',
      'invalid status'
    );
    check(fetched <= now && now - fetched < 3600000, 'unverified or stale fetch');
    check(
      Array.isArray(data.possible) &&
        !data.possible.some((d) => d.date === today && Object.values(d.groups).some((a) => a.length)),
      'possible outages need review'
    );
    const dates = data.days.filter((d) => d.date === today);
    check(dates.length === 1, 'missing or duplicate date');
    const map = dates[0].groups;
    groups(map);
    const rows = {};
    for (const g of standardGroups) {
      let prev = '00:00';
      rows[g] = outageSlots(
        map[g].map(({ type, from, to }) => {
          check(
            type === 'off' && /^\d\d:(00|30)$/.test(from) && /^\d\d:(00|30)$/.test(to) && from >= prev,
            'invalid interval'
          );
          prev = to;
          return [from, to];
        })
      );
    }
    return {
      ...normalize(today, rows, data.emergency.active),
      backup: { emergency: data.emergency.active, bulletin: 'unknown' },
    };
  }
  function parseSnapshot(html, existing, now = Date.now()) {
    const { kind, payload } = JSON.parse(html);
    if (kind === 'primary') return primary(payload, now);
    check(kind === 'reserve', 'invalid snapshot');
    const parsed = reserve(payload, now);
    const day = parsed.fact.today;
    const prior = existing?.fact?.data?.[day];
    if (prior && !existing.meta?.fallback) {
      check(
        isDeepStrictEqual(prior, parsed.fact.data[day]) &&
          (existing.attention?.text ?? null) === (parsed.attention ?? null),
        'conflicting reserve'
      );
      // Keep primary provenance through successive failed refreshes.
      delete parsed.backup;
    } else {
      parsed.attention ??= 'Плановий графік із резервного джерела.';
    }
    return parsed;
  }

  return { primary, reserve, parseSnapshot };
}
export async function snapshot(url, read, now = Date.now()) {
  if (!read) ({ download: read } = await import('../shared/backup.js'));
  const { primary, reserve } = validators(await import('../../../scripts/lib/schedule.js'));
  const config = JSON.parse(url);
  check(typeof config.key === 'string' && config.key.length, 'missing region');
  try {
    const data = JSON.parse(await read('vinnytsia', config.primary));
    const regions = data.regions
      .filter((r) => r.cpu === config.key)
      .map(({ schedule, emergency }) => ({ cpu: 'vinnytsia', schedule, emergency }));
    const payload = { date_today: data.date_today, regions };
    primary(payload, now);
    return JSON.stringify({ kind: 'primary', payload });
  } catch {
    if (!config.reserve) throw new Error('No primary schedule');
    const payload = JSON.parse(await read('vinnytsia', config.reserve));
    reserve(payload, now);
    return JSON.stringify({ kind: 'reserve', payload });
  }
}

export default {
  id: 'vinnytsia',
  affiliation: 'Вінницька область',
  skipInitialError: true,
  maxFetchAttempts: 1,
  async fetch({ url }) {
    return { ok: true, html: await snapshot(url) };
  },
  parse(html, schedule, now, existing) {
    return validators(schedule).parseSnapshot(html, existing, now);
  },
};
