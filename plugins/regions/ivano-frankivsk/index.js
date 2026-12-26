import parse from './parse.js';
import { fetchQueues } from './source.js';

export default {
  id: 'ivano-frankivsk',
  affiliation: 'Івано-Франківська область',
  skipInitialError: true,
  maxFetchAttempts: 1,
  fetch: fetchQueues,
  parse,
};
