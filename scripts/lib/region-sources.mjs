// Allow a new region to be enabled without replacing the existing shared secret.
export function regionSources(env = process.env) {
  const sources = JSON.parse(env.REGION_SOURCES_JSON || '{}');
  if (env.POLTAVA_SOURCE_URL) sources.poltava = env.POLTAVA_SOURCE_URL;
  return sources;
}
