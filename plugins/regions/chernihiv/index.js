import parse from './parse.js';
import { fetchSchedule } from './source.js';

export default {
  id: 'chernihiv',
  affiliation: 'Чернігівська область',
  browser: true,
  skipInitialError: true,
  maxFetchAttempts: 1,
  fetch: fetchSchedule,
  parse,
};
