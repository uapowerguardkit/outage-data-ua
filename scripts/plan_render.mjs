import { plannedRegions, snapshotRegions } from './lib/region-config.mjs';
import { appendFile, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expectedImages, needsRender, renderStateFile, stampRender } from './lib/render-state.mjs';
import { compareSchedules, readJsonIfPresent, scheduleDiffHash, scheduleDiffPath } from './lib/schedule-diff.mjs';

const {
  REGION, GITHUB_OUTPUT, RENDER_REGIONS, RENDER_OUTPUT = 'rendered',
  PUBLISHED_DATA_DIR, FORCE_RENDER,
} = process.env;
const action = process.argv[2];
const published = 'images';
const dataDir = 'data';

async function renderInput(region, publishedDataDir) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(region)) throw new Error(`Invalid region: ${region}`);
  const file = `${region}.json`;
  const data = JSON.parse(await readFile(path.join(dataDir, file), 'utf8'));
  if (data.regionId && data.regionId !== region) throw new Error(`Unexpected region in ${region}.json`);
  const contentHash = data.meta?.contentHash;
  const files = expectedImages(data);
  if (!data.fact || !files.length || typeof contentHash !== 'string' || !contentHash) {
    console.warn(`[WARN] No valid render input for ${region}`);
    return null;
  }
  const diffFile = scheduleDiffPath(dataDir, region);
  const candidateDiff = await readJsonIfPresent(diffFile) ?? {};
  let diff = candidateDiff;
  if (publishedDataDir) {
    const [previous, savedDiff] = await Promise.all([
      readJsonIfPresent(path.join(publishedDataDir, file)),
      readJsonIfPresent(scheduleDiffPath(publishedDataDir, region)),
    ]);
    diff = compareSchedules(previous, data, savedDiff ?? {});
    if (JSON.stringify(diff) !== JSON.stringify(candidateDiff)) {
      await mkdir(path.dirname(diffFile), { recursive: true });
      await writeFile(diffFile, JSON.stringify(diff) + '\n');
    }
  }
  return { contentHash, files, diffHash: scheduleDiffHash(diff) };
}

if (action === '--stamp') {
  const input = await renderInput(REGION);
  if (!input) throw new Error(`Invalid render input for ${REGION}`);
  await stampRender(path.join(RENDER_OUTPUT, REGION), input.contentHash, input.files, input.diffHash);
} else if (action === '--apply') {
  for (const region of JSON.parse(RENDER_REGIONS)) {
    const input = await renderInput(region);
    const source = path.join('rendered-artifacts', region);
    if (!input || await needsRender(source, input.contentHash, input.files, input.diffHash)) {
      console.warn(`[WARN] Keeping the previous PNGs for ${region}`);
      continue;
    }
    const destination = path.join(published, region);
    await mkdir(destination, { recursive: true });
    for (const file of [...input.files, renderStateFile]) {
      await copyFile(path.join(source, file), path.join(destination, file));
    }
  }
} else {
  const regions = process.env.PLAN_FROM_SNAPSHOTS === '1'
    ? await snapshotRegions()
    : REGION ? [REGION] : plannedRegions(process.env);
  const plan = [];
  for (const region of regions) {
    const input = await renderInput(region, PUBLISHED_DATA_DIR).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      console.warn(`[WARN] No JSON available for ${region}`);
      return null;
    });
    if (input && (FORCE_RENDER === 'true' ||
        await needsRender(path.join(published, region), input.contentHash, input.files, input.diffHash))) {
      plan.push(region);
    }
  }
  console.log(`[INFO] Render regions: ${plan.join(', ') || '(none)'}`);
  if (GITHUB_OUTPUT) await appendFile(GITHUB_OUTPUT, `regions=${JSON.stringify(plan)}\n`);
}
