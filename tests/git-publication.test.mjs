import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const squash = fileURLToPath(new URL('../scripts/squash-main.sh', import.meta.url));
const publish = fileURLToPath(new URL('../scripts/publish-schedules.sh', import.meta.url));
const planner = fileURLToPath(new URL('../scripts/plan_render.mjs', import.meta.url));
const testEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: testEnv, encoding: 'utf8', stdio: 'pipe' }).trim();
const shell = (cwd, env, ...args) => execFileSync('bash', args, {
  cwd, env: { ...testEnv, ...env }, encoding: 'utf8', stdio: 'pipe',
});

async function repository(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-publication-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const origin = path.join(dir, 'origin.git');
  const work = path.join(dir, 'work');
  git(dir, 'init', '--bare', '--initial-branch=main', origin);
  git(dir, 'clone', origin, work);
  git(work, 'config', 'user.name', 'Local test');
  git(work, 'config', 'user.email', 'test@example.invalid');
  await mkdir(path.join(work, 'data'));
  await mkdir(path.join(work, 'images', 'kyiv'), { recursive: true });
  const write = (name, data) => writeFile(path.join(work, name), data);
  await write('README.md', 'initial');
  await write('data/kyiv.json', '{}');
  await write('data/odesa.json', '{}');
  await write('images/kyiv/gpv-all-today.png', 'initial PNG');
  git(work, 'add', '.');
  git(work, 'commit', '-m', 'Initial commit');
  git(work, 'push', 'origin', 'HEAD:main');
  return { dir, origin, work, initial: git(work, 'rev-parse', 'HEAD'), write };
}

test('a pipeline publication writes the changed JSON and PNG in one commit', async t => {
  const { origin, work, initial, write } = await repository(t);
  await write('data/kyiv.json', '{"contentHash":"new"}');
  await write('data/odesa.json', '{"lastUpdated":"new"}');
  await write('images/kyiv/gpv-all-today.png', 'new PNG');
  await write('README.md', 'unrelated');
  shell(work, { GITHUB_RUN_ID: '42' }, publish);
  const head = git(origin, 'rev-parse', 'main');
  assert.equal(git(origin, 'rev-list', 'main'), `${head}\n${initial}`);
  assert.deepEqual(git(origin, 'diff', '--name-only', initial, head).split('\n'), [
    'data/kyiv.json', 'data/odesa.json', 'images/kyiv/gpv-all-today.png',
  ]);
  assert.equal(git(origin, 'show', 'main:README.md'), 'initial');
  shell(work, { GITHUB_RUN_ID: '43' }, publish);
  assert.equal(git(origin, 'rev-parse', 'main'), head);
});

test('weekly squash accepts a shallow checkout, previews safely, and preserves the complete tree', async t => {
  const { dir, origin, work, initial, write } = await repository(t);
  await write('README.md', 'updated code and docs');
  await write('data/kyiv.json', '{"schedule":"updated"}');
  git(work, 'commit', '-am', 'Update code and JSON');
  await write('images/kyiv/gpv-all-today.png', 'latest PNG');
  git(work, 'commit', '-am', 'Publish images');
  git(work, 'push', 'origin', 'HEAD:main');
  const head = git(origin, 'rev-parse', 'main');
  const tree = git(origin, 'rev-parse', 'main^{tree}');
  const checkout = path.join(dir, 'shallow');
  git(dir, 'clone', '--no-local', '--depth=1', origin, checkout);
  assert.match(shell(checkout, { INITIAL_COMMIT: initial }, squash), /3 commits → 2/);
  assert.equal(git(origin, 'rev-parse', 'main'), head);
  shell(checkout, { INITIAL_COMMIT: initial }, squash, '--apply');
  const snapshot = git(origin, 'rev-parse', 'main');
  assert.equal(git(origin, 'rev-list', 'main'), `${snapshot}\n${initial}`);
  assert.equal(git(origin, 'rev-parse', 'main^{tree}'), tree);
  assert.match(shell(checkout, { INITIAL_COMMIT: initial }, squash, '--apply'), /No squash needed/);
  assert.equal(git(origin, 'rev-parse', 'main'), snapshot);
});

test('a shallow scheduled run compares against the squashed snapshot and publishes the new diff', async t => {
  const { dir, origin, work, initial, write } = await repository(t);
  const day = Date.parse('2026-12-04T00:00:00+02:00') / 1000;
  const group = 'GPV1.2';
  const diffPath = 'data/schedule-diffs/kyiv.json';
  const pngPath = 'images/kyiv/gpv-all-today.png';
  const schedule = (secondHour, contentHash) => JSON.stringify({
    regionId: 'kyiv',
    fact: { today: day, data: { [day]: { [group]: { 1: 'yes', 2: secondHour } } } },
    preset: { data: { [group]: {} }, time_zone: { 1: ['00-01'], 2: ['01-02'] } },
    meta: { contentHash },
  });
  const savedDiff = JSON.stringify({ '2026-12-04': { [group]: { 30: 'removed' } } });
  await write('README.md', 'updated code');
  git(work, 'commit', '-am', 'Update checkout');
  await mkdir(path.join(work, 'data/schedule-diffs'));
  await write('data/kyiv.json', schedule('no', 'published'));
  await write(diffPath, savedDiff);
  await write(pngPath, 'published PNG');
  shell(work, { GITHUB_RUN_ID: '44' }, publish);
  shell(work, { INITIAL_COMMIT: initial }, squash, '--apply');
  const snapshot = git(origin, 'rev-parse', 'main');
  assert.equal(git(origin, 'show', `main:${diffPath}`), savedDiff);
  assert.equal(git(origin, 'show', `main:${pngPath}`), 'published PNG');

  const checkout = path.join(dir, 'scheduled');
  git(dir, 'clone', '--no-local', '--depth=1', origin, checkout);
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), snapshot);
  assert.equal(git(checkout, 'rev-list', '--count', 'HEAD'), '1');
  const publishedData = path.join(dir, 'published-data');
  await cp(path.join(checkout, 'data'), publishedData, { recursive: true });
  await writeFile(path.join(checkout, 'data/kyiv.json'), schedule('second', 'fresh'));
  execFileSync(process.execPath, [planner], {
    cwd: checkout, env: { ...testEnv, REGION: 'kyiv', PUBLISHED_DATA_DIR: publishedData }, stdio: 'pipe',
  });
  assert.deepEqual(JSON.parse(await readFile(path.join(checkout, diffPath), 'utf8')), {
    '2026-12-04': { [group]: { 60: 'removed' } },
  });
  await writeFile(path.join(checkout, pngPath), 'updated PNG');
  shell(checkout, { GITHUB_RUN_ID: '45' }, publish);
  assert.equal(git(origin, 'rev-parse', 'main^'), snapshot);
  assert.equal(git(origin, 'show', `main:${pngPath}`), 'updated PNG');
  assert.deepEqual(git(origin, 'diff', '--name-only', snapshot, 'main').split('\n'), [
    'data/kyiv.json', diffPath, pngPath,
  ]);
});

test('weekly squash rejects a wrong root or a main that moved before the push', async t => {
  const { dir, origin, work, initial, write } = await repository(t);
  await write('data/kyiv.json', '{"version":2}');
  git(work, 'commit', '-am', 'Update data');
  await write('data/kyiv.json', '{"version":3}');
  git(work, 'commit', '-am', 'Update data again');
  git(work, 'push', 'origin', 'HEAD:main');
  const oldHead = git(origin, 'rev-parse', 'main');
  assert.throws(() => shell(work, { INITIAL_COMMIT: oldHead }, squash, '--apply'), /not rooted/);

  const advanced = path.join(dir, 'advanced.git');
  git(dir, 'clone', '--bare', origin, advanced);
  await write('README.md', 'parallel update');
  git(work, 'commit', '-am', 'Parallel update');
  git(work, 'push', advanced, 'HEAD:main');
  const newHead = git(advanced, 'rev-parse', 'main');
  git(work, 'remote', 'set-url', '--push', 'origin', advanced);
  assert.throws(() => shell(work, { INITIAL_COMMIT: initial }, squash, '--apply'), /stale info/);
  assert.equal(git(advanced, 'rev-parse', 'main'), newHead);
  assert.equal(git(origin, 'rev-parse', 'main'), oldHead);
});
