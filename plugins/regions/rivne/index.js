import { pageRegion } from '../shared/page.js';
import parse from './parse.js';

export default pageRegion({
  id: 'rivne',
  fallback: 'proxy',
  affiliation: 'Рівненська область',
  parse,
});
