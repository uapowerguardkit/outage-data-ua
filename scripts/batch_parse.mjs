#!/usr/bin/env node
// Parse local snapshots in one process. A failed region must not block its neighbours.
import { snapshotRegions } from './lib/region-config.mjs';
import path from 'node:path';
import parser from './parse_fact.js';

const outputs = path.resolve('outputs');
let processed = 0;
let failed = 0;
for (const region of await snapshotRegions()) {
  if (process.env.REGION && process.env.REGION !== region) continue;
  processed++;
  try {
    parser.parseFile({
      region,
      input: path.join(outputs, region + '.html'),
      output: path.resolve('data', region + '.json'),
      pretty: true,
    });
  } catch (error) {
    failed++;
    console.warn(`[WARN] Failed to process ${region}: ${error.message}`);
  }
}
if (!processed) console.warn('[WARN] No HTML files to parse in outputs/. Nothing to do.');
console.log(`[INFO] Processed: ${processed}, unhandled failures: ${failed}`);
