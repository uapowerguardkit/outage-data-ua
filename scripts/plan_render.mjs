import { appendFile, copyFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { expectedImages, needsRender, renderStateFile, stampRender } from './lib/render-state.mjs';

const { REGION, REGION_SOURCES_JSON = '{}', GITHUB_OUTPUT, RENDER_HASH, RENDER_PLAN, RENDER_OUTPUT = 'rendered' } = process.env;
const action = process.argv[2];
const published = 'images';

async function renderInput(region) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(region)) throw new Error(`Invalid region: ${region}`);
  const data = JSON.parse(await readFile(path.join('data', `${region}.json`), 'utf8'));
  if (data.regionId && data.regionId !== region) throw new Error(`Unexpected region in ${region}.json`);
  const contentHash = data.meta?.contentHash;
  const files = expectedImages(data);
  if (!data.fact || !files.length || typeof contentHash !== 'string' || !contentHash) {
    console.warn(`[WARN] No valid render input for ${region}`);
    return null;
  }
  return { contentHash, files };
}

if (action === '--stamp') {
  const input = await renderInput(REGION);
  if (!input || input.contentHash !== RENDER_HASH) throw new Error(`Render input changed for ${REGION}`);
  await stampRender(path.join(RENDER_OUTPUT, REGION), input.contentHash, input.files);
} else if (action === '--apply') {
  for (const { region, contentHash } of JSON.parse(RENDER_PLAN)) {
    const input = await renderInput(region);
    const source = path.join('rendered-artifacts', region);
    if (!input || input.contentHash !== contentHash || await needsRender(source, contentHash, input.files)) {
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
  const regions = REGION ? [REGION] : Object.keys(JSON.parse(REGION_SOURCES_JSON));
  const plan = [];
  for (const region of regions) {
    const input = await renderInput(region).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      console.warn(`[WARN] No JSON available for ${region}`);
      return null;
    });
    if (input && await needsRender(path.join(published, region), input.contentHash, input.files)) {
      plan.push({ region, contentHash: input.contentHash });
    }
  }
  console.log(`[INFO] Render regions: ${plan.map(({ region }) => region).join(', ') || '(none)'}`);
  if (GITHUB_OUTPUT) await appendFile(GITHUB_OUTPUT, `regions=${JSON.stringify(plan)}\n`);
}
