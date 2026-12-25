import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { expectedImages, matchesState, missingImages, renderStateFile, stampRender } from '../scripts/lib/render-state.js';

const planner = fileURLToPath(new URL('../scripts/plan-render.js', import.meta.url));
const fixture = JSON.parse(await readFile(new URL('./fixtures/kyiv-midnight.json', import.meta.url)));
const images = expectedImages(fixture);

function image(color) {
  const png = new PNG({ width: 128, height: 128 });
  png.data.fill(255);
  png.data.fill(Buffer.from(color), 0, png.data.length / 2);
  return PNG.sync.write(png);
}

const previousPng = image([30, 120, 60, 255]);
const newPng = image([190, 45, 35, 255]);

async function writeImages(dir, data = previousPng, files = images) {
  await mkdir(dir, { recursive: true });
  await Promise.all(files.map(file => writeFile(path.join(dir, file), data)));
}

async function workflow(t, regions) {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-render-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stage = path.join(dir, 'parse');
  const candidate = path.join(stage, 'data');
  const published = path.join(dir, 'data');
  const output = path.join(dir, 'workflow-output');
  await mkdir(candidate, { recursive: true });
  await mkdir(published);
  const run = (cwd, args, env) => execFileSync(process.execPath, [planner, ...args], { cwd, env, stdio: 'pipe' });
  const plan = async (flags = {}) => {
    await cp(path.join(dir, 'images'), path.join(stage, 'images'), { recursive: true });
    await writeFile(output, '');
    run(stage, [], {
      GITHUB_OUTPUT: output, PUBLISHED_DATA_DIR: published,
      REGION_SOURCES_JSON: JSON.stringify(Object.fromEntries(regions.map(id => [id, '']))), ...flags,
    });
    return JSON.parse((await readFile(output, 'utf8')).match(/^regions=(.*)$/m)[1]);
  };
  const stamp = region => run(dir, ['--stamp'], {
    CANDIDATE_DATA_DIR: candidate, REGION: region, RENDER_OUTPUT: 'rendered-artifacts',
  });
  const apply = updates => run(dir, ['--apply'], {
    CANDIDATE_DATA_DIR: candidate, UPDATE_REGIONS: JSON.stringify(updates),
  });
  return { dir, candidate, published, plan, stamp, apply };
}

test('reuse requires a matching hash and a complete set of public PNG paths', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-render-state-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.ok(images.includes('gpv-45-1.png'));
  assert.ok(images.includes('gpv-45-1-emergency.png'));
  assert.ok(images.includes('gpv-45-1-week.png'));
  assert.ok(images.includes('gpv-45-1-summary.png'));
  assert.ok(images.includes('gpv-45-1-bubbles.png'));
  assert.ok(images.includes('gpv-45-1-bubbles-tomorrow.png'));
  assert.ok(images.includes('gpv-all-today.png'));
  assert.ok(images.includes('gpv-all-tomorrow.png'));
  assert.deepEqual(images.filter(name => name.endsWith('-diff.png')).sort(), [
    'gpv-45-1-diff.png', 'gpv-45-1-emergency-diff.png', 'gpv-all-today-diff.png', 'gpv-all-tomorrow-diff.png',
  ]);
  assert.equal(await matchesState(dir, 'previous'), false);
  await assert.rejects(stampRender(dir, 'previous', images), /Incomplete render/);
  await writeImages(dir);
  await stampRender(dir, 'previous', images);
  assert.equal(await matchesState(dir, 'previous'), true);
  assert.deepEqual(await missingImages(dir, images), new Set());
  assert.equal(await matchesState(dir, 'changed'), false);
  assert.equal(await matchesState(dir, 'previous', 'different-diff'), false);
  for (const file of images) {
    await rm(path.join(dir, file));
    assert.deepEqual(await missingImages(dir, images), new Set([file]));
    await assert.rejects(stampRender(dir, 'previous', images), /Incomplete render/);
    await writeFile(path.join(dir, file), previousPng);
  }
  await writeFile(path.join(dir, images[0]), '');
  assert.deepEqual(await missingImages(dir, images), new Set([images[0]]));
});

test('missing or stale artifacts leave the published region intact until a complete retry', async t => {
  const regions = ['kyiv', 'odesa'];
  const { dir, candidate, published, plan, stamp, apply } = await workflow(t, regions);
  const snapshot = regionId => ({
    ...fixture, regionId, lastUpdated: '2026-12-04T08:00:00Z', meta: { contentHash: 'saved' },
  });
  for (const region of regions) {
    const destination = path.join(dir, 'images', region);
    await writeImages(destination);
    await stampRender(destination, 'saved', images);
    const json = JSON.stringify(snapshot(region));
    await writeFile(path.join(published, region + '.json'), json);
    await writeFile(path.join(candidate, region + '.json'), json);
  }

  await writeFile(path.join(candidate, 'kyiv.json'), JSON.stringify({
    ...snapshot('kyiv'), lastUpdated: '2026-12-04T08:05:00Z',
  }));
  assert.deepEqual(await plan(), []);
  assert.deepEqual(await plan({ REGION: 'kyiv', FORCE_RENDER: 'true' }), ['kyiv']);
  assert.deepEqual(await plan({ REGION: 'kyiv', FORCE_RENDER: 'false' }), []);

  const latest = JSON.stringify({
    ...snapshot('odesa'), regionAffiliation: 'Одеська область', meta: { contentHash: 'changed' },
  });
  await writeFile(path.join(candidate, 'odesa.json'), latest);
  const changes = await plan();
  assert.deepEqual(changes, ['odesa']);
  const destination = path.join(dir, 'images', 'odesa');
  const json = path.join(published, 'odesa.json');
  async function checkPrevious() {
    assert.equal(await readFile(json, 'utf8'), JSON.stringify(snapshot('odesa')));
    assert.deepEqual(await readFile(path.join(destination, images[0])), previousPng);
    assert.deepEqual(await plan(), changes);
  }
  apply(changes);
  await checkPrevious();

  const rendered = path.join(dir, 'rendered-artifacts', 'odesa');
  await writeImages(rendered, newPng);
  await stampRender(rendered, 'wrong', images);
  apply(changes);
  await checkPrevious();

  const missing = path.join(rendered, images[0]);
  await rm(missing);
  assert.throws(() => stamp('odesa'), /Incomplete render/);
  await writeFile(missing, newPng);
  stamp('odesa');
  apply(changes);
  assert.equal(await readFile(json, 'utf8'), latest);
  for (const file of images) assert.deepEqual(await readFile(path.join(destination, file)), newPng, file);
  assert.equal(JSON.parse(await readFile(path.join(destination, renderStateFile))).contentHash, 'changed');
  assert.deepEqual(await readFile(path.join(dir, 'images', 'kyiv', images[0])), previousPng);
  assert.deepEqual(await plan(), []);
});

test('retry uses the last published schedule and requires the matching diff on changed PNGs', async t => {
  const changes = ['kyiv'];
  const { dir, candidate, published, plan, stamp, apply } = await workflow(t, changes);
  const group = 'GPV45.1';
  const day = fixture.fact.today;
  const snapshot = (state, contentHash) => JSON.stringify({
    ...fixture, meta: { contentHash },
    fact: { today: day, data: { [day]: { [group]: { 1: state } } } },
    lastUpdateStatus: { ok: true },
  });
  const previous = snapshot('yes', 'previous');
  const latest = snapshot('first', 'current');
  const json = path.join(published, 'kyiv.json');
  const diff = path.join('schedule-diffs', 'kyiv.json');
  const destination = path.join(dir, 'images', 'kyiv');
  await writeImages(destination);
  await stampRender(destination, 'previous', images);
  await writeFile(json, previous);
  await writeFile(path.join(candidate, 'kyiv.json'), latest);

  assert.deepEqual(await plan(), changes);
  const savedDiff = await readFile(path.join(candidate, diff), 'utf8');
  assert.deepEqual(JSON.parse(savedDiff), { '2026-10-30': { [group]: { 0: 'added' } } });
  const rendered = path.join(dir, 'rendered-artifacts', 'kyiv');
  const changed = images.filter(file => !file.includes('tomorrow') && !file.includes('week'));
  await writeImages(rendered, newPng, changed);

  // A matching content hash alone cannot certify the highlights.
  await stampRender(rendered, 'current', changed);
  apply(changes);
  assert.equal(await readFile(json, 'utf8'), previous);
  await assert.rejects(readFile(path.join(published, diff)), { code: 'ENOENT' });
  assert.deepEqual(await readFile(path.join(destination, images[0])), previousPng);

  await rm(path.join(candidate, diff));
  assert.deepEqual(await plan(), changes);
  assert.equal(await readFile(path.join(candidate, diff), 'utf8'), savedDiff);
  stamp('kyiv');
  apply(changes);
  assert.equal(await readFile(json, 'utf8'), latest);
  assert.equal(await readFile(path.join(published, diff), 'utf8'), savedDiff);
  for (const file of images) {
    assert.deepEqual(await readFile(path.join(destination, file)), changed.includes(file) ? newPng : previousPng, file);
  }
  assert.deepEqual(await plan(), []);
});

test('CI plans only downloaded JSON candidates and never selects failed snapshots', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-snapshots-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const output = path.join(dir, 'plan');
  const plan = async (flags = {}) => {
    await writeFile(output, '');
    execFileSync(process.execPath, [planner], {
      cwd: dir, stdio: 'pipe',
      env: { GITHUB_OUTPUT: output, CANDIDATE_DATA_DIR: 'candidate-data', FORCE_RENDER: 'true', ...flags },
    });
    const lines = (await readFile(output, 'utf8')).trim().split('\n');
    return Object.fromEntries(lines.map(line => {
      const [key, value] = line.split('=');
      return [key, JSON.parse(value)];
    }));
  };
  await mkdir(path.join(dir, 'data'));
  const candidate = path.join(dir, 'candidate-data');
  const snapshot = regionId => ({ ...fixture, regionId, meta: { contentHash: 'current' } });
  await writeFile(path.join(dir, 'data/kyiv.json'), JSON.stringify(snapshot('kyiv')));
  assert.deepEqual(await plan(), { regions: [], updates: [] });
  const batch = { FETCH_MATRIX: JSON.stringify([{ region: 'kyiv' }, { region: 'kyiv-region' }]) };
  await assert.rejects(plan(batch), /No verified regional schedules/);
  await mkdir(candidate);
  await writeFile(path.join(candidate, 'kyiv-region.json'), JSON.stringify(snapshot('kyiv-region')));
  const expected = { regions: ['kyiv-region'], updates: ['kyiv-region'] };
  assert.deepEqual(await plan(), expected);
  const summary = path.join(dir, 'summary');
  assert.deepEqual(await plan({ ...batch, GITHUB_STEP_SUMMARY: summary }), { ...expected, unchanged: 0 });
  assert.match(await readFile(summary, 'utf8'), /keeping published files for kyiv\n$/);
  const apply = unchanged => execFileSync(process.execPath, [planner, '--apply'], {
    cwd: dir, stdio: 'pipe', env: {
      CANDIDATE_DATA_DIR: 'candidate-data', UPDATE_REGIONS: JSON.stringify(expected.updates),
      UNCHANGED_REGIONS: String(unchanged), GITHUB_STEP_SUMMARY: summary,
    },
  });
  assert.throws(() => apply(0), /No complete regional snapshots/);
  apply(1);
  assert.match(await readFile(summary, 'utf8'), /Assembly: keeping published files for kyiv-region/);
  await assert.rejects(readFile(path.join(dir, 'data/kyiv-region.json')), { code: 'ENOENT' });
  await writeFile(path.join(candidate, 'kyiv.json'), JSON.stringify({
    ...snapshot('kyiv'), lastUpdateStatus: { ok: false },
  }));
  assert.deepEqual(await plan(), expected);
});
