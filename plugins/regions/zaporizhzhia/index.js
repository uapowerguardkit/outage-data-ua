import { pageRegion } from '../shared/page.js';
import parse from './parse.js';

export default pageRegion({
  id: 'zaporizhzhia',
  usesProxy: true,
  affiliation: 'Запорізька область',
  parse,
});
