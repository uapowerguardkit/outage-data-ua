import parse from './parse.js';
import { fetchNews } from './source.js';

export default {
  id: 'cherkasy',
  affiliation: 'Черкаська область',
  skipInitialError: true,
  fetch: fetchNews,
  parse,
};
