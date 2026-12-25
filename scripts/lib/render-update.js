import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { changedJobs } from './render-changes.js';
import { expectedImages, matchesState, missingImages } from './render-state.js';
import { compareSchedules, readJsonIfPresent, scheduleDiffHash, scheduleDiffPath } from './schedule-diff.js';
import { hasScheduleChanges } from './snapshot.js';

export function outputFiles(jobs) {
  return jobs.flatMap(job => [
    ...(job.skipBase ? [] : [job.file]), ...job.variants.map(variant => variant.file),
  ]);
}

// Planning, rendering, stamping and publication all compare against the same checkout.
// Only the initial planning step may normalize a staged snapshot or calculate its diff.
export async function regionUpdate(region, { dataDir, previousDir, prepare = false, force = false }) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(region)) throw new Error(`Invalid region: ${region}`);
  const file = region + '.json';
  const candidate = path.join(dataDir, file);
  const diffFile = scheduleDiffPath(dataDir, region);
  const published = path.join('images', region);
  let data = await readJsonIfPresent(candidate);
  if (data?.regionId && data.regionId !== region) throw new Error(`Unexpected region in ${file}`);
  if (data?.lastUpdateStatus?.ok === false || !data?.fact || !data?.meta?.contentHash) return null;
  // An unchanged candidate is replaced with the published bytes below.
  const parsedAt = data.lastUpdated;

  const previous = previousDir && await readJsonIfPresent(path.join(previousDir, file));
  const savedDiff = previousDir && await readJsonIfPresent(scheduleDiffPath(previousDir, region));
  const currentDiff = await readJsonIfPresent(diffFile);
  const changed = hasScheduleChanges(previous, data) || previous?.lastUpdateStatus?.ok === false;
  if (prepare && previousDir && !changed) {
    // Keep the exact published bytes, including the timestamp displayed by table templates.
    await copyFile(path.join(previousDir, file), candidate);
    data = previous;
  }
  const diff = prepare && previousDir ? compareSchedules(previous, data, savedDiff ?? {}) : currentDiff ?? {};
  if (prepare && (!isDeepStrictEqual(diff, currentDiff ?? {}) || (savedDiff && !currentDiff))) {
    await mkdir(path.dirname(diffFile), { recursive: true });
    await writeFile(diffFile, JSON.stringify(diff) + '\n');
  }

  const files = expectedImages(data);
  if (!files.length) return null;
  const contentHash = data.meta.contentHash;
  const diffHash = scheduleDiffHash(diff);
  const missing = await missingImages(published, files);
  const trusted = !force && previous?.meta?.contentHash &&
    await matchesState(published, previous.meta.contentHash, scheduleDiffHash(savedDiff));
  const same = !force && !missing.size && (previousDir
    ? trusted && !changed && isDeepStrictEqual(diff, savedDiff ?? {})
    : await matchesState(published, contentHash, diffHash));
  const jobs = same ? [] : changedJobs({
    data, previous: trusted ? previous : undefined, diff, savedDiff, missing,
  });
  return {
    region, candidate, diffFile, published, contentHash, diffHash, files, jobs, parsedAt,
    update: jobs.length > 0 || (previousDir && !same),
  };
}
