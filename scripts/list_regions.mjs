#!/usr/bin/env node
import { configuredSources, fetchMatrix } from './lib/region-config.mjs';

const regions = process.argv.includes('--matrix')
  ? fetchMatrix(process.env)
  : Object.keys(configuredSources(process.env, process.env.REGION));
console.log(JSON.stringify(regions));
