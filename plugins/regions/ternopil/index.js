import parse from './parse.js';
import { fetchSchedule } from './source.js';

export default {
  id: 'ternopil',
  affiliation: 'Тернопільська область',
  browser: true,
  maxFetchAttempts: 1,
  skipInitialError: true,
  fetch: fetchSchedule,
  parse,
};
