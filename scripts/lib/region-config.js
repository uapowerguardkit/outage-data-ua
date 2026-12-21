import { readdir } from 'node:fs/promises';
import { plugins, getRegion } from './regions.js';

function legacySources(env) {
  let data;
  try {
    data = JSON.parse(env.REGION_SOURCES_JSON || '{}');
  } catch {
    throw new Error('Invalid REGION_SOURCES_JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected a region map');
  return data;
}

export function secretKeys(region) {
  const prefix = region.toUpperCase().replaceAll('-', '_');
  if (!/^[A-Z][A-Z0-9_]*$/.test(prefix) || /^GITHUB(_|$)/.test(prefix)) {
    throw new Error('Invalid regional secret prefix');
  }
  return { sourceKey: prefix + '_SOURCE', proxyKey: prefix + '_PROXY_URL', proxyFlag: prefix + '_PROXY_ENABLED' };
}

// Only these two pages may share the existing proxy credential. Permissions
// stay regional, and the client restricts each one to a single exact GET.
const sharedPages = new Set(['zhytomyr', 'zaporizhzhia']);

export function proxyPolicy(region) {
  const singlePage = sharedPages.has(region);
  return { singlePage, key: secretKeys(singlePage ? 'poltava' : region).proxyKey };
}

function regionIds(legacy) {
  return new Set([...plugins.map(p => p.id), ...Object.keys(legacy)]);
}

// Emit only metadata, never values. Reject unregistered workflow inputs before secret lookup.
export function fetchMatrix(env) {
  const legacy = legacySources(env);
  const ids = regionIds(legacy);
  if (env.REGION && !ids.has(env.REGION)) throw new Error('Unknown region');
  return [...ids].filter(id => !env.REGION || env.REGION === id).map(region => {
    const plugin = getRegion(region);
    return {
      region, browser: Boolean(plugin.browser), usesProxy: Boolean(plugin.usesProxy),
      hasLegacy: Object.hasOwn(legacy, region) && Boolean(legacy[region]),
      ...secretKeys(region), proxyKey: proxyPolicy(region).key,
    };
  });
}

export function configuredSources(env, onlyRegion) {
  const legacy = legacySources(env);
  const ids = onlyRegion ? [onlyRegion] : regionIds(legacy);
  const sources = {};
  for (const id of ids) {
    getRegion(id);
    const { sourceKey } = secretKeys(id);
    const value = (onlyRegion && env.REGION_SOURCE) || env[sourceKey] || (Object.hasOwn(legacy, id) && legacy[id]);
    if (typeof value === 'string' && value.trim()) sources[id] = value.trim();
  }
  return sources;
}

// Local planning also accepts a legacy map containing just placeholders for IDs.
export function plannedRegions(env) {
  return [...new Set([...Object.keys(legacySources(env)), ...Object.keys(configuredSources(env))])];
}

export async function snapshotRegions(dir = 'outputs', suffix = '.html') {
  const files = await readdir(dir, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return files.filter(file => file.isFile() && file.name.endsWith(suffix))
    .map(file => file.name.slice(0, -suffix.length)).sort();
}
