// node scripts/fetch-regions.js [region] — writes outputs/<region>.html
import { fetchRegions } from './lib/fetch-regions.js';
import { configuredSources } from './lib/region-config.js';

const onlyRegion = process.argv[2] || process.env.REGION;
const sources = configuredSources(process.env, onlyRegion);
await fetchRegions({ sources, onlyRegion });
