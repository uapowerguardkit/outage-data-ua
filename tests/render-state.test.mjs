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
  assert.deepEqual(images.filter(name => name.endsWith('-diff.png')).sort(), [
    'gpv-45-1-diff.png', 'gpv-45-1-emergency-diff.png', 'gpv-all-today-diff.png', 'gpv-all-tomorrow-diff.png',
  ]);
  assert.equal(await needsRender(dir, 'previous', images), true);
  await assert.rejects(stampRender(dir, 'previous', images), /Incomplete render/);
  await writeImages(dir);
  await stampRender(dir, 'previous', images);
  assert.equal(await needsRender(dir, 'previous', images), false);
  assert.equal(await needsRender(dir, 'changed', images), true);
  await rm(path.join(dir, 'gpv-all-today-diff.png'));
  assert.equal(await needsRender(dir, 'previous', images), true);
  await assert.rejects(stampRender(dir, 'previous', images), /Incomplete render/);
  await writeFile(path.join(dir, 'gpv-all-today-diff.png'), 'png stub');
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
  const plan = async (flags = {}) => {
    await writeFile(output, '');
    run([], flags);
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
  assert.deepEqual(await plan({ REGION: 'kyiv', FORCE_RENDER: 'true' }), ['kyiv']);
  assert.deepEqual(await plan({ REGION: 'kyiv', FORCE_RENDER: 'false' }), []);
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

test('a diff from the published JSON survives a failed render and is required on the retried PNGs', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-render-diff-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const publishedData = path.join(dir, 'published');
  await mkdir(publishedData);
  await mkdir(path.join(dir, 'data'));
  const regionId = 'kyiv';
  const filename = `${regionId}.json`;
  const group = 'GPV45.1';
  const day = fixture.fact.today;
  const snapshot = (state, contentHash) => JSON.stringify({
    ...fixture, regionId, meta: { contentHash },
    fact: { today: day, data: { [day]: { [group]: { 1: state } } } },
    lastUpdateStatus: { ok: true },
  });
  const latest = snapshot('first', 'current');
  await writeFile(path.join(publishedData, filename), snapshot('yes', 'previous'));
  await writeFile(path.join(dir, 'data', filename), latest);
  const output = path.join(dir, 'workflow-output');
  const run = (...args) => execFileSync(process.execPath, [planner, ...args], {
    cwd: dir,
    env: {
      ...process.env, REGION: regionId, PUBLISHED_DATA_DIR: publishedData, GITHUB_OUTPUT: output,
      RENDER_REGIONS: JSON.stringify([regionId]), RENDER_OUTPUT: 'rendered-artifacts',
    },
    stdio: 'pipe',
  });

  run();
  const diffFile = path.join(dir, 'data', 'schedule-diffs', filename);
  const savedDiff = await readFile(diffFile, 'utf8');
  assert.deepEqual(JSON.parse(savedDiff), { '2026-10-30': { [group]: { 0: 'added' } } });

  // The current JSON and diff were published while the PNG artifact was missing.
  await writeFile(path.join(publishedData, filename), latest);
  await mkdir(path.join(publishedData, 'schedule-diffs'));
  await writeFile(path.join(publishedData, 'schedule-diffs', filename), savedDiff);
  await writeFile(output, '');
  run();
  assert.equal(await readFile(diffFile, 'utf8'), savedDiff);
  assert.equal(await readFile(output, 'utf8'), 'regions=["kyiv"]\n');

  const rendered = path.join(dir, 'rendered-artifacts', regionId);
  const destination = path.join(dir, 'images', regionId);
  await writeImages(rendered, 'new PNG');
  await writeImages(destination, 'previous PNG');
  await stampRender(rendered, 'current', images);
  run('--apply');
  assert.equal(await readFile(path.join(destination, images[0]), 'utf8'), 'previous PNG');
  run('--stamp');
  run('--apply');
  assert.equal(await readFile(path.join(destination, images[0]), 'utf8'), 'new PNG');
  await writeFile(output, '');
  run();
  assert.equal(await readFile(output, 'utf8'), 'regions=[]\n');
});

test('CI plans only downloaded snapshots, without requiring any source credentials', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-snapshots-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const output = path.join(dir, 'plan');
  const plan = async () => {
    await writeFile(output, '');
    execFileSync(process.execPath, [planner], {
      cwd: dir, env: { GITHUB_OUTPUT: output, PLAN_FROM_SNAPSHOTS: '1', FORCE_RENDER: 'true' },
    });
    return JSON.parse((await readFile(output, 'utf8')).trim().slice('regions='.length));
  };
  await mkdir(path.join(dir, 'data'));
  for (const regionId of ['kyiv', 'kyiv-region']) {
    const json = { ...fixture, regionId, meta: { contentHash: 'current' } };
    await writeFile(path.join(dir, 'data', regionId + '.json'), JSON.stringify(json));
  }
  assert.deepEqual(await plan(), []);
  await mkdir(path.join(dir, 'outputs'));
  await writeFile(path.join(dir, 'outputs', 'kyiv-region.html'), 'snapshot');
  assert.deepEqual(await plan(), ['kyiv-region']);
});
