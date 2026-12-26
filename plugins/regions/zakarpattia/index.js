import { validateLabels } from './labels.js';
import { makeParser } from './parse.js';
import { fetchSchedule } from './source.js';

export default {
  id: 'zakarpattia',
  affiliation: 'Закарпатська область',
  skipInitialError: true,
  fetch: fetchSchedule,
  parse: makeParser(validateLabels),
};
