import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderersFor, overlaysFor } from '../../plugins/renderers/index.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

// Reserve names once for the batch runner, cache checks and publication.
export function renderPlan(data, renderers = renderersFor(data), overlays = overlaysFor(data)) {
  const jobs = [];
  const files = new Set();
  const ids = new Set();
  function reserve(file) {
    if (typeof file !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*\.png$/.test(file)) {
      throw new Error(`Invalid PNG filename: ${file}`);
    }
    if (files.has(file)) throw new Error(`Duplicate PNG filename: ${file}`);
    files.add(file);
  }

  for (const { id } of [...renderers, ...overlays]) {
    if (!id || ids.has(id)) throw new Error(`Missing or duplicate plugin ID: ${id}`);
    ids.add(id);
  }
  for (const renderer of renderers) {
    const selected = overlays.filter(overlay => overlay.targets.includes(renderer.id));
    for (const { htmlPath, file, gpvKey, dayArg, readySelectors, containerSelector } of renderer.plan(data)) {
      if (!path.isAbsolute(htmlPath) || !path.resolve(htmlPath).startsWith(root) || !htmlPath.endsWith('.html')) {
        throw new Error(`Invalid HTML template: ${htmlPath}`);
      }
      reserve(file);
      const job = { htmlPath, file, gpvKey, dayArg, readySelectors, containerSelector, inputs: renderer.inputs };
      const variants = selected.map(overlay => {
        const variant = overlay.variant(job);
        reserve(variant.file);
        if (typeof variant.prepare !== 'function') throw new Error(`Missing prepare hook for ${overlay.id}`);
        return { ...variant, inputs: overlay.inputs };
      });
      jobs.push({ ...job, variants });
    }
  }
  return { jobs, files: [...files] };
}
