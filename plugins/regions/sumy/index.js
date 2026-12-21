import parse from './parse.js';
import { fetchSchedule } from './source.js';

export default {
  id: 'sumy',
  affiliation: 'Сумська область',
  skipInitialError: true,
  maxFetchAttempts: 1,
  fetch: fetchSchedule,
  parse,
};
