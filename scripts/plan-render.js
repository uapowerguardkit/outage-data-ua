import { appendFile, copyFile, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { plannedRegions, snapshotRegions } from './lib/region-config.js';
import { matchesState, stampRender } from './lib/render-state.js';
import { outputFiles, regionUpdate } from './lib/render-update.js';
import { scheduleDiffPath } from './lib/schedule-diff.js';
import { writeStatus } from './lib/status.js';

const {
  REGION, GITHUB_OUTPUT, RENDER_OUTPUT = 'rendered', PUBLISHED_DATA_DIR,
  CANDIDATE_DATA_DIR, FORCE_RENDER, UPDATE_REGIONS, FETCH_MATRIX, PARSE_RESULTS, GITHUB_STEP_SUMMARY,
} = process.env;
const force = FORCE_RENDER === 'true';
const staged = {
  dataDir: CANDIDATE_DATA_DIR, previousDir: 'data', force,
};

async function reportSkipped(stage, skipped) {
  if (!skipped.length) return;
  const message = `${stage}: keeping published files for ${skipped.join(', ')}`;
  console.warn(`::warning::${message}`);
  if (GITHUB_STEP_SUMMARY) await appendFile(GITHUB_STEP_SUMMARY, `${message}\n`);
}

async function plan() {
  const regions = CANDIDATE_DATA_DIR ? await snapshotRegions(CANDIDATE_DATA_DIR, '.json')
    : REGION ? [REGION] : plannedRegions(process.env);
  const renders = [];
  const updates = [];
  const parsed = new Map();
  for (const region of regions) {
    const input = await regionUpdate(region, {
      dataDir: CANDIDATE_DATA_DIR || 'data',
      previousDir: CANDIDATE_DATA_DIR ? 'data' : PUBLISHED_DATA_DIR, prepare: true, force,
    });
    if (!input) {
      console.warn(`[WARN] No valid snapshot for ${region}. Keeping the published region.`);
      continue;
    }
    parsed.set(region, input.parsedAt);
    if (input.jobs.length) renders.push(region);
    if (input.update) updates.push(region);
    console.log(`[INFO] ${region}: ${outputFiles(input.jobs).length}/${input.files.length} PNGs to render`);
  }
  if (FETCH_MATRIX) {
    const expected = JSON.parse(FETCH_MATRIX).map(entry => entry.region);
    await reportSkipped('Fetch and parse', expected.filter(region => !parsed.has(region)));
    const results = Object.fromEntries(expected.map(region => [region, parsed.get(region) ?? null]));
    if (GITHUB_OUTPUT) await appendFile(GITHUB_OUTPUT, `parsed=${JSON.stringify(results)}\n`);
  }
  if (GITHUB_OUTPUT) {
    await appendFile(GITHUB_OUTPUT, `regions=${JSON.stringify(renders)}\n`);
    if (CANDIDATE_DATA_DIR) await appendFile(GITHUB_OUTPUT, `updates=${JSON.stringify(updates)}\n`);
  }
}

const pngHeader = Buffer.from('89504e470d0a1a0a', 'hex');
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');

// Check the downloaded files before writing anything for this region, including its JSON.
async function completeArtifact(source, input) {
  if (!await matchesState(source, input.contentHash, input.diffHash)) return false;
  for (const file of outputFiles(input.jobs)) {
    let bytes;
    try {
      bytes = await readFile(path.join(source, file));
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
    if (bytes.length < 57 || !bytes.subarray(0, 8).equals(pngHeader) ||
        !bytes.subarray(-12).equals(pngEnd)) return false;
  }
  return true;
}

async function apply(region) {
  const input = await regionUpdate(region, staged);
  if (!input?.update) return;
  const source = path.join('rendered-artifacts', region);
  if (input.jobs.length && !await completeArtifact(source, input)) {
    console.warn(`[WARN] Keeping all published files for ${region}: incomplete or stale render`);
    return;
  }
  await mkdir(input.published, { recursive: true });
  for (const file of outputFiles(input.jobs)) {
    await copyFile(path.join(source, file), path.join(input.published, file));
  }
  await stampRender(input.published, input.contentHash, input.files, input.diffHash);
  await copyFile(input.candidate, path.join('data', region + '.json'));
  const target = scheduleDiffPath('data', region);
  try {
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(input.diffFile, target);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await rm(target, { force: true });
  }
  console.log(`[INFO] Verified complete snapshot for ${region}`);
  return true;
}

const action = process.argv[2];
if (!action) {
  await plan();
} else {
  if (!CANDIDATE_DATA_DIR || path.resolve(CANDIDATE_DATA_DIR) === path.resolve('data')) {
    throw new Error('Set CANDIDATE_DATA_DIR to a separate staged snapshot');
  }
  if (action === '--stamp') {
    const input = await regionUpdate(REGION, staged);
    if (!input) throw new Error(`Invalid render input for ${REGION}`);
    await stampRender(path.join(RENDER_OUTPUT, REGION), input.contentHash, outputFiles(input.jobs), input.diffHash);
  } else if (action === '--apply') {
    const updates = JSON.parse(UPDATE_REGIONS);
    const skipped = [];
    for (const region of updates) {
      if (!await apply(region)) skipped.push(region);
    }
    await reportSkipped('Assembly', skipped);
    if (PARSE_RESULTS) {
      const parsed = JSON.parse(PARSE_RESULTS);
      await writeStatus({ parsed, skipped });
      const complete = Object.entries(parsed).some(([id, at]) => at && !skipped.includes(id));
      if (GITHUB_OUTPUT) await appendFile(GITHUB_OUTPUT, `complete=${complete}\n`);
    }
  } else {
    throw new Error(`Unknown action ${action}`);
  }
}
