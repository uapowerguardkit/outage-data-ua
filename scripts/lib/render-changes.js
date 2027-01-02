import { isDeepStrictEqual } from 'node:util';
import { renderPlan } from './render-plan.js';

// The caller verifies that the published PNGs match previous and savedDiff.
// Without a trusted snapshot or an explicit inputs hook, always render.
export function changedJobs({ data, previous, diff, savedDiff, missing = new Set(), renderers, overlays }) {
  const { jobs } = renderPlan(data, renderers, overlays);
  if (!previous?.fact || !previous?.preset?.data || data.regionId !== previous.regionId) return jobs;
  if ((data.meta?.fallback || previous.meta?.fallback) &&
      (data.meta?.fallback !== previous.meta?.fallback || data.attention?.text !== previous.attention?.text ||
        data.meta?.emergency !== previous.meta?.emergency)) return jobs;
  const published = new Set(renderPlan(previous, renderers, overlays).files);

  function changed(job, { file, inputs } = job) {
    return !published.has(file) || typeof inputs !== 'function' ||
      !isDeepStrictEqual(inputs(data, job, diff), inputs(previous, job, savedDiff));
  }

  const selected = [];
  for (const job of jobs) {
    if (changed(job)) {
      // Every overlay draws on top of the base image.
      selected.push(job);
      continue;
    }
    const variants = job.variants.filter(variant => missing.has(variant.file) || changed(job, variant));
    if (missing.has(job.file)) selected.push({ ...job, variants });
    else if (variants.length) selected.push({ ...job, variants, skipBase: true });
  }
  return selected;
}
