// node scripts/fetch_regions_playwright.mjs [region] — writes outputs/<region>.html
import { fetchRegions } from './lib/fetch-regions.mjs';
import { configuredSources } from './lib/region-config.mjs';

const onlyRegion = process.argv[2] || process.env.REGION;
const sources = configuredSources(process.env, onlyRegion);
await fetchRegions({ sources, onlyRegion });
