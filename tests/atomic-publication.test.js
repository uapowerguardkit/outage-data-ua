import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { expectedImages, renderStateFile, stampRender } from '../scripts/lib/render-state.js';
import { scheduleDiffHash } from '../scripts/lib/schedule-diff.js';

const planner = fileURLToPath(new URL('../scripts/plan-render.js', import.meta.url));
const publish = fileURLToPath(new URL('../scripts/publish-schedules.sh', import.meta.url));
const regions = ['kyiv', 'kyiv-region', 'odesa', 'dnipro', 'poltava', 'cherkasy'];
const group = 'GPV1.1';
const day = Date.parse('2026-12-21T00:00:00+02:00') / 1000;

function run(cwd, command, args, flags = {}) {
  const env = {
    PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_ALLOW_PROTOCOL: 'file', ...flags,
  };
  return execFileSync(command, args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();
}

function image(color) {
  const png = new PNG({ width: 128, height: 128 });
  png.data.fill(255);
  png.data.fill(Buffer.from(color), 0, png.data.length / 2);
  return PNG.sync.write(png);
}

async function writeSet(work, dataDir, output, fresh) {
  const diff = { '2026-12-21': { [group]: { 0: fresh ? 'added' : 'removed' } } };
  await mkdir(path.join(work, dataDir, 'schedule-diffs'), { recursive: true });
  for (const [index, regionId] of regions.entries()) {
    const png = image([fresh ? 190 : 30, 120, 30 * index, 255]);
    const data = {
      regionId, lastUpdated: '2026-12-21T08:00:00Z', lastUpdateStatus: { ok: true, attempt: 1 },
      fact: { today: day, data: { [day]: { [group]: { 1: fresh ? 'first' : 'yes' } } } },
      preset: { data: { [group]: {} }, time_zone: { 1: ['00-01', '00:00', '01:00'] } },
      meta: { schemaVersion: '1.0.0', contentHash: regionId + (fresh ? '-new' : '-old') },
    };
    await writeFile(path.join(work, dataDir, regionId + '.json'), JSON.stringify(data));
    await writeFile(path.join(work, dataDir, 'schedule-diffs', regionId + '.json'), JSON.stringify(diff) + '\n');
    const dir = path.join(work, output, regionId);
    await mkdir(dir, { recursive: true });
    const images = expectedImages(data);
    await Promise.all(images.map(file => writeFile(path.join(dir, file), png)));
    if (!fresh) {
      await stampRender(dir, data.meta.contentHash, images, scheduleDiffHash(diff));
      continue;
    }
    run(work, process.execPath, [planner, '--stamp'], {
      CANDIDATE_DATA_DIR: dataDir, RENDER_OUTPUT: output, REGION: regionId, FORCE_RENDER: 'true',
    });
  }
}

test('one commit publishes five regions, keeps the sixth after PNG damage and skips an unchanged poll', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-atomic-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const origin = path.join(dir, 'origin.git');
  const work = path.join(dir, 'work');
  const git = (cwd, ...args) => run(cwd, 'git', args);
  git(dir, 'init', '--bare', '--initial-branch=main', origin);
  git(dir, 'clone', origin, work);
  await writeSet(work, 'data', 'images', false);
  git(work, 'add', 'data', 'images');
  git(work, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'Published schedules');
  git(work, 'push', 'origin', 'HEAD:main');
  const initial = git(origin, 'rev-parse', 'main');

  await writeSet(work, 'candidate-data', 'rendered-artifacts', true);
  // Simulate a partial download after the render worker verified and stamped its output.
  const damaged = 'odesa';
  await truncate(path.join(work, 'rendered-artifacts', damaged, 'gpv-all-tomorrow.png'), 32);
  run(work, process.execPath, [planner, '--apply'], {
    CANDIDATE_DATA_DIR: 'candidate-data', UPDATE_REGIONS: JSON.stringify(regions), FORCE_RENDER: 'true',
    UNCHANGED_REGIONS: '0',
  });
  run(work, 'bash', [publish], { GITHUB_RUN_ID: '101' });
  const head = git(origin, 'rev-parse', 'main');
  assert.equal(git(origin, 'rev-list', 'main'), `${head}\n${initial}`);
  assert.equal(git(work, 'status', '--porcelain', '--', 'data', 'images'), '');

  const stage = path.join(dir, 'next-poll');
  git(dir, 'clone', origin, stage);
  const expected = [];
  for (const region of regions.filter(id => id !== damaged)) {
    const json = region + '.json';
    const candidate = JSON.parse(await readFile(path.join(work, 'candidate-data', json), 'utf8'));
    for (const file of [json, 'schedule-diffs/' + json]) {
      expected.push('data/' + file);
      assert.deepEqual(JSON.parse(await readFile(path.join(stage, 'data', file), 'utf8')),
        JSON.parse(await readFile(path.join(work, 'candidate-data', file), 'utf8')));
    }
    for (const file of [...expectedImages(candidate), renderStateFile]) {
      const target = `images/${region}/${file}`;
      expected.push(target);
      assert.deepEqual(await readFile(path.join(stage, target)),
        await readFile(path.join(work, 'rendered-artifacts', region, file)), target);
    }
  }
  // The exact tree diff also excludes every JSON, diff, state and PNG for the damaged region.
  assert.deepEqual(git(origin, 'diff', '--name-only', initial, head).split('\n').sort(), expected.sort());

  // A new parse runs in its own checkout. Only polling bookkeeping changes.
  const candidates = path.join(stage, 'candidate-data');
  await mkdir(candidates);
  for (const region of regions) {
    const file = path.join(stage, 'data', region + '.json');
    const data = JSON.parse(await readFile(file, 'utf8'));
    data.lastUpdated = '2026-12-21T08:05:00Z';
    data.lastUpdateStatus.attempt++;
    await writeFile(path.join(candidates, region + '.json'), JSON.stringify(data));
  }
  const output = path.join(dir, 'workflow-output');
  run(stage, process.execPath, [planner], {
    CANDIDATE_DATA_DIR: candidates, GITHUB_OUTPUT: output, FORCE_RENDER: 'false',
    FETCH_MATRIX: JSON.stringify(regions.map(region => ({ region }))),
  });
  const plan = await readFile(output, 'utf8');
  assert.match(plan, /^unchanged=6$/m);
  assert.match(plan, /^regions=\[\]$/m);
  const updates = plan.match(/^updates=(.*)$/m)?.[1];
  assert.equal(updates, '[]');
  run(work, process.execPath, [planner, '--apply'], {
    CANDIDATE_DATA_DIR: candidates, UPDATE_REGIONS: updates, FORCE_RENDER: 'false',
  });
  run(work, 'bash', [publish], { GITHUB_RUN_ID: '102' });
  assert.equal(git(origin, 'rev-parse', 'main'), head);
  assert.equal(git(work, 'rev-parse', 'HEAD'), head);
});
