import parse from './parse.js';
import { fetchSchedule } from './source.js';

export default {
  id: 'mykolaiv',
  affiliation: 'Миколаївська область',
  skipInitialError: true,
  fetch: fetchSchedule,
  parse,
};
