// Only reviewed, local modules can be loaded. Never build a require path from a region ID.
const embedded = require('../../plugins/regions/shared/embedded');
const plugins = [
  require('../../plugins/regions/cherkasy'),
  require('../../plugins/regions/kyiv'),
  require('../../plugins/regions/kyiv-region'),
  require('../../plugins/regions/odesa'),
  require('../../plugins/regions/dnipro'),
  require('../../plugins/regions/poltava'),
];

function validateId(id) {
  if (typeof id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    throw new Error(`Invalid region: ${id}`);
  }
}

const registry = new Map();
for (const plugin of plugins) {
  validateId(plugin.id);
  if (registry.has(plugin.id)) throw new Error(`Duplicate region: ${plugin.id}`);
  if (typeof plugin.fetch !== 'function' || typeof plugin.parse !== 'function') {
    throw new Error(`Expected fetch and parse hooks for ${plugin.id}`);
  }
  registry.set(plugin.id, plugin);
}

function getRegion(id) {
  validateId(id);
  // Previously a source could be added through REGION_SOURCES_JSON alone.
  return registry.get(id) ?? { id, ...embedded };
}

module.exports = { getRegion, plugins };
