import { partsAt } from '../../../scripts/lib/kyiv-time.js';
import { bulletinParser } from '../shared/bulletins.js';
import { pageRegion } from '../shared/page.js';

function dateOf(heading) {
  // The timestamp after the target date describes this revision.
  const match = /(\d{2,})\.(\d{2})\.(\d{4,})/.exec(heading);
  if (!match) return;
  if (match[1].length !== 2 || match[3].length !== 4) throw new Error('Invalid bulletin date');
  return [match[3], match[2], match[1]].join('-');
}

function completeShort(groups, previous, schedule, published) {
  for (const key of schedule.standardGroups) groups[key] ??= schedule.outageSlots([]);
  if (!previous || Object.keys(previous).length !== 12) return false;

  // Only restore the prefix if the new edition is an exact suffix of the
  // previous plan for every group, including those missing from the list.
  const starts = Object.values(groups).map(slots => slots.indexOf('off')).filter(start => start >= 0);
  if (!starts.length) return false;
  const { hour, minute } = partsAt(published);
  const start = Math.min(...starts, hour * 2 + Math.ceil(minute / 30));
  if (start && schedule.standardGroups.every(key => groups[key].every((state, i) => i < start || state === previous[key][i]))) {
    for (const key of schedule.standardGroups) groups[key] = previous[key].slice(0, start).concat(groups[key].slice(start));
    return true;
  }
  return false;
}

export default pageRegion({
  id: 'kirovohrad',
  affiliation: 'Кіровоградська область',
  parse: bulletinParser({
    dateOf,
    completeShort,
    row: /^Черга (\d+\.\d+):\s*(.*)$/u,
    separator: /\s*,\s*/,
    parseTime: value => /^\d{1,2}$/.test(value) ? value + ':00' : value,
  }),
});
