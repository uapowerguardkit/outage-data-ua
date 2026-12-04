import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { expectedImages, needsRender, renderStateFile, stampRender } from '../scripts/lib/render-state.mjs';

const planner = fileURLToPath(new URL('../scripts/plan_render.mjs', import.meta.url));
const fixture = JSON.parse(await readFile(new URL('./fixtures/kyiv-midnight.json', import.meta.url)));
const images = expectedImages(fixture);

async function writeImages(dir, data = 'png stub') {
  await mkdir(dir, { recursive: true });
  await Promise.all(images.map(file => writeFile(path.join(dir, file), data)));
}

test('reuse requires a matching hash and a complete set of public PNG paths', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-render-state-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.ok(images.includes('gpv-45-1.png'));
  assert.ok(images.includes('gpv-45-1-emergency.png'));
  assert.ok(images.includes('gpv-45-1-week.png'));
  assert.ok(images.includes('gpv-45-1-summary.png'));
  assert.ok(images.includes('gpv-all-today.png'));
  assert.ok(images.includes('gpv-all-tomorrow.png'));
  assert.equal(await needsRender(dir, 'previous', images), true);
  await assert.rejects(stampRender(dir, 'previous', images), /Incomplete render/);
  await writeImages(dir);
  await stampRender(dir, 'previous', images);
  assert.equal(await needsRender(dir, 'previous', images), false);
  assert.equal(await needsRender(dir, 'changed', images), true);
  await writeFile(path.join(dir, images[0]), '');
  assert.equal(await needsRender(dir, 'previous', images), true);
});

test('planner uses the last successfully published hash per region and retains PNGs when an artifact is missing', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-render-plan-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const output = path.join(dir, 'workflow-output');
  const sources = { kyiv: '', odesa: '' };
  await mkdir(path.join(dir, 'data'));
  const writeJson = (regionId, contentHash, lastUpdated) => writeFile(
    path.join(dir, 'data', `${regionId}.json`),
    JSON.stringify({ ...fixture, regionId, lastUpdated, meta: { ...fixture.meta, contentHash } }),
  );
  const run = (args = [], flags = {}) => execFileSync(process.execPath, [planner, ...args], {
    cwd: dir,
    env: { ...process.env, REGION: '', GITHUB_OUTPUT: output, REGION_SOURCES_JSON: JSON.stringify(sources), ...flags },
    stdio: 'pipe',
  });
  const plan = async () => {
    await writeFile(output, '');
    run();
    return JSON.parse((await readFile(output, 'utf8')).match(/^regions=(.*)$/m)[1]);
  };

  for (const region of Object.keys(sources)) {
    const published = path.join(dir, 'images', region);
    await writeImages(published, 'previous PNG');
    await stampRender(published, 'saved', images);
    await writeJson(region, 'saved', '2026-12-04T08:00:00Z');
  }
  await writeJson('kyiv', 'saved', '2026-12-04T08:05:00Z');
  assert.deepEqual(await plan(), []);
  await writeJson('odesa', 'changed', '2026-12-04T08:05:00Z');
  const changes = ['odesa'];
  assert.deepEqual(await plan(), changes);

  run(['--apply'], { RENDER_REGIONS: JSON.stringify(changes) });
  const odesa = path.join(dir, 'images', 'odesa');
  assert.equal(await readFile(path.join(odesa, images[0]), 'utf8'), 'previous PNG');
  assert.deepEqual(await plan(), changes);

  const rendered = path.join(dir, 'rendered-artifacts', 'odesa');
  await writeImages(rendered, 'new PNG');
  await stampRender(rendered, 'wrong', images);
  run(['--apply'], { RENDER_REGIONS: JSON.stringify(changes) });
  assert.equal(await readFile(path.join(odesa, images[0]), 'utf8'), 'previous PNG');

  run(['--stamp'], { REGION: 'odesa', RENDER_OUTPUT: 'rendered-artifacts' });
  run(['--apply'], { RENDER_REGIONS: JSON.stringify(changes) });
  assert.equal(await readFile(path.join(odesa, images[0]), 'utf8'), 'new PNG');
  assert.equal(JSON.parse(await readFile(path.join(odesa, renderStateFile), 'utf8')).contentHash, 'changed');
  assert.equal(await readFile(path.join(dir, 'images', 'kyiv', images[0]), 'utf8'), 'previous PNG');
  assert.deepEqual(await plan(), []);
});
