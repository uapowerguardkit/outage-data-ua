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

test('one commit publishes five regions, keeps the sixth after PNG damage and reports unchanged polls', async t => {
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
  const output = path.join(dir, 'workflow-output');
  const parsed = Object.fromEntries(regions.map(id => [id, '2026-06-21T21:30:00Z']));
  run(work, process.execPath, [planner, '--apply'], {
    CANDIDATE_DATA_DIR: 'candidate-data', UPDATE_REGIONS: JSON.stringify(regions), FORCE_RENDER: 'true',
    PARSE_RESULTS: JSON.stringify(parsed), GITHUB_OUTPUT: output, GITHUB_RUN_ID: '101',
  });
  assert.match(await readFile(output, 'utf8'), /^complete=true$/m);
  run(work, 'bash', [publish], { GITHUB_RUN_ID: '101' });
  const head = git(origin, 'rev-parse', 'main');
  assert.equal(git(origin, 'rev-list', 'main'), `${head}\n${initial}`);
  assert.equal(git(work, 'status', '--porcelain', '--', 'data', 'images'), '');

  const stage = path.join(dir, 'next-poll');
  git(dir, 'clone', origin, stage);
  const expected = ['STATUS.md'];
  const report = await readFile(path.join(stage, 'STATUS.md'), 'utf8');
  assert.match(report, /images\/odesa\/\) \| 22\.06\.2026 00:30:00 \| \d+ \| 0 \| ❌ Не оновлено: рендер/);
  assert.match(report, /images\/kyiv\/\) \| 22\.06\.2026 00:30:00 \| (\d+) \| \1 \| ✅ Оновлено/);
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
  run(stage, process.execPath, [planner], {
    CANDIDATE_DATA_DIR: candidates, GITHUB_OUTPUT: output, FORCE_RENDER: 'false',
    FETCH_MATRIX: JSON.stringify(regions.map(region => ({ region }))),
  });
  const plan = await readFile(output, 'utf8');
  const results = plan.match(/^parsed=(.*)$/m)[1];
  assert.equal(JSON.parse(results).kyiv, '2026-12-21T08:05:00Z');
  assert.match(plan, /^regions=\[\]$/m);
  const updates = plan.match(/^updates=(.*)$/m)?.[1];
  assert.equal(updates, '[]');
  run(work, process.execPath, [planner, '--apply'], {
    CANDIDATE_DATA_DIR: candidates, UPDATE_REGIONS: updates, FORCE_RENDER: 'false', PARSE_RESULTS: results,
    GITHUB_RUN_ID: '102',
  });
  run(work, 'bash', [publish], { GITHUB_RUN_ID: '102' });
  assert.equal(git(origin, 'diff', '--name-only', head, 'main'), 'STATUS.md');
  const latest = await readFile(path.join(work, 'STATUS.md'), 'utf8');
  assert.match(latest, /images\/kyiv\/\) \| 21\.12\.2026 10:05:00 \| \d+ \| 0 \| ✅ Без змін/);
  assert.match(latest, /runs\/101\) \| 6 \| 5 \| 1 \|/);
  assert.match(latest, /runs\/102\) \| 6 \| 6 \| 0 \|/);

  // A failed single-region run reports the failure before CI exits nonzero.
  await writeFile(output, '');
  run(work, process.execPath, [planner, '--apply'], {
    CANDIDATE_DATA_DIR: candidates, UPDATE_REGIONS: '[]', PARSE_RESULTS: '{"kyiv":null}', GITHUB_OUTPUT: output,
  });
  assert.equal((await readFile(output, 'utf8')).trim(), 'complete=false');
  const failed = await readFile(path.join(work, 'STATUS.md'), 'utf8');
  assert.match(failed, /images\/kyiv\/\) \| 21\.12\.2026 10:05:00 \| \d+ \| 0 \| ❌ Не оновлено: завантаження/);
  assert.match(failed, /images\/odesa\/\) \| 21\.12\.2026 10:05:00 \| \d+ \| 0 \| Не перевірявся/);
});

test('status limits history, counts new PNGs and never republishes arbitrary diagnostic text', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-status-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  run(dir, 'git', ['init', '--initial-branch=main']);
  run(dir, 'git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'Base']);
  await mkdir(path.join(dir, 'images/kyiv'), { recursive: true });
  await writeFile(path.join(dir, 'images/kyiv/new.png'), image([100, 100, 100, 255]));
  await mkdir(path.join(dir, 'regional-status'));
  await writeFile(path.join(dir, 'regional-status/odesa.txt'), 'parse\n');
  await writeFile(path.join(dir, 'regional-status/sumy.txt'), 'private marker\n');
  await writeFile(path.join(dir, 'regional-status/kirovohrad.txt'), 'merged:4\n');
  await mkdir(path.join(dir, 'data'));
  await writeFile(path.join(dir, 'data/kyiv.json'), JSON.stringify({ fact: { data: {} }, preset: { data: {} } }));
  const status = path.join(dir, 'STATUS.md');
  await writeFile(status, 'private marker\n');
  for (let id = 1; id <= 7; id++) {
    run(dir, process.execPath, [planner, '--apply'], {
      CANDIDATE_DATA_DIR: 'candidate-data', UPDATE_REGIONS: '[]', GITHUB_RUN_ID: String(id),
      PARSE_RESULTS: JSON.stringify({ kyiv: '2026-12-31T22:00:00Z', odesa: null, sumy: null,
        kirovohrad: '2026-12-31T22:00:00Z', 'old-region': '2026-12-31T22:00:00Z' }),
    });
  }
  const report = await readFile(status, 'utf8');
  assert.doesNotMatch(report, /private marker|runs\/1\)/);
  assert.equal(report.match(/actions\/runs\//g).length, 6);
  assert.match(report, /runs\/7\) \| 5 \| 3 \| 2 \|/);
  assert.match(report, /підчерг у публікації: 8\/12, доповнено за правилом `yes`: 4 · об’єднано 2 редакції/);
  assert.match(report, /images\/old-region\/\) \| 01\.01\.2027 00:00:00/);
  assert.match(report, /images\/kyiv\/\) \| 01\.01\.2027 00:00:00 \| 1 \| 1 \| ✅ Оновлено · розкладу на сьогодні немає/);
  assert.match(report, /парсинг \| 1 \| Одеська область/);
  assert.match(report, /завантаження або парсинг \| 1 \| Сумська область/);
});
