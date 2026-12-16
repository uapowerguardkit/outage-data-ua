#!/usr/bin/env node
// Extract list of regions from REGION_SOURCES_JSON secret
// Usage: node scripts/list_regions.mjs

import { regionSources } from './lib/region-sources.mjs';
try {
    const regions = regionSources();
    const regionIds = Object.keys(regions);
    // Output as JSON array for GitHub Actions matrix
    console.log(JSON.stringify(regionIds));
} catch {
    console.error('[ERROR] Failed to parse REGION_SOURCES_JSON.');
    process.exit(1);
}
