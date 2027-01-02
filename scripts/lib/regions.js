// The workflow reads this registry before npm ci. Keep imports local and static.
import cherkasy from '../../plugins/regions/cherkasy/index.js';
import kyiv from '../../plugins/regions/kyiv/index.js';
import kyivRegion from '../../plugins/regions/kyiv-region/index.js';
import odesa from '../../plugins/regions/odesa/index.js';
import dnipro from '../../plugins/regions/dnipro/index.js';
import poltava from '../../plugins/regions/poltava/index.js';
import rivne from '../../plugins/regions/rivne/index.js';
import zhytomyr from '../../plugins/regions/zhytomyr/index.js';
import khmelnytskyi from '../../plugins/regions/khmelnytskyi/index.js';
import lviv from '../../plugins/regions/lviv/index.js';
import zaporizhzhia from '../../plugins/regions/zaporizhzhia/index.js';
import ivanoFrankivsk from '../../plugins/regions/ivano-frankivsk/index.js';
import kharkiv from '../../plugins/regions/kharkiv/index.js';
import kirovohrad from '../../plugins/regions/kirovohrad/index.js';
import mykolaiv from '../../plugins/regions/mykolaiv/index.js';
import volyn from '../../plugins/regions/volyn/index.js';
import zakarpattia from '../../plugins/regions/zakarpattia/index.js';
import sumy from '../../plugins/regions/sumy/index.js';
import ternopil from '../../plugins/regions/ternopil/index.js';
import chernivtsi from '../../plugins/regions/chernivtsi/index.js';
import chernihiv from '../../plugins/regions/chernihiv/index.js';
import vinnytsia from '../../plugins/regions/vinnytsia/index.js';
import embedded from '../../plugins/regions/shared/embedded.js';

export const plugins = [
  cherkasy, kyiv, kyivRegion, odesa, dnipro, poltava,
  rivne, zhytomyr, khmelnytskyi, lviv, zaporizhzhia, ivanoFrankivsk, kharkiv, kirovohrad, mykolaiv,
  volyn, zakarpattia, sumy, ternopil, chernivtsi, chernihiv, vinnytsia,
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

export function getRegion(id) {
  validateId(id);
  // Previously a source could be added through REGION_SOURCES_JSON alone.
  return registry.get(id) ?? { id, ...embedded };
}
