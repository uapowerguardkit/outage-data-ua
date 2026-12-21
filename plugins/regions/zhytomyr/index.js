import { pageRegion } from '../shared/page.js';
import parse from './parse.js';

export default pageRegion({
  id: 'zhytomyr',
  usesProxy: true,
  affiliation: 'Житомирська область',
  encoding: 'windows-1251',
  parse,
});
