import { pad2, ukMonthNumber } from '../../../scripts/lib/kyiv-time.js';
import { bulletinParser } from '../shared/bulletins.js';
import { pageRegion } from '../shared/page.js';

function dateOf(heading, possibleDates) {
  const match = /(\d{1,2}) ([а-яіїєґ]+)(?: (\d{4}))?/iu.exec(heading);
  if (!match) return;
  const month = ukMonthNumber(match[2]);
  if (!month) return;
  const suffix = '-' + pad2(month) + '-' + pad2(match[1]);
  return possibleDates.find(date => date.endsWith(suffix) && (!match[3] || date.startsWith(match[3])));
}

export default pageRegion({
  id: 'kharkiv',
  affiliation: 'Харківська область',
  parse: bulletinParser({
    dateOf,
    row: /^(\d+\.\d+) (.*)$/,
    separator: /\s*;\s*/,
    parseTime: value => value,
  }),
});
