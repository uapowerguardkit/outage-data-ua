import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { renderersFor, overlaysFor } from '../plugins/renderers/index.js';
import { bubbles } from '../plugins/renderers/bubbles/index.js';
import { diff } from '../plugins/renderers/diff/index.js';
import { full } from '../plugins/renderers/full/index.js';
import { week } from '../plugins/renderers/week/index.js';
import { renderPlan } from '../scripts/lib/render-plan.js';
import { expectedImages } from '../scripts/lib/render-state.js';

const schedule = { regionId: 'kyiv', preset: { data: { 'GPV45.1': {}, other: {} } } };
const htmlPath = fileURLToPath(new URL('./fixtures/render-card.html', import.meta.url));

test('default plugins use local templates and preserve groups, days and public PNG names', () => {
  const { jobs, files } = renderPlan(schedule);
  const template = id => fileURLToPath(new URL(`../plugins/renderers/${id}/template.html`, import.meta.url));
  for (const job of jobs) assert.ok(existsSync(job.htmlPath), job.htmlPath);
  assert.deepEqual(jobs.map(job => [
    job.htmlPath, job.file, job.variants.map(v => v.file), job.gpvKey, job.dayArg,
  ]), [
    [template('full'), 'gpv-45-1.png', ['gpv-45-1-diff.png'], 'GPV45.1', undefined],
    [template('emergency'), 'gpv-45-1-emergency.png', ['gpv-45-1-emergency-diff.png'], 'GPV45.1', undefined],
    [template('week'), 'gpv-45-1-week.png', [], 'GPV45.1', undefined],
    [template('summary'), 'gpv-45-1-summary.png', [], 'GPV45.1', undefined],
    [template('groups'), 'gpv-all-today.png', ['gpv-all-today-diff.png'], undefined, undefined],
    [template('groups'), 'gpv-all-tomorrow.png', ['gpv-all-tomorrow-diff.png'], undefined, 'tomorrow'],
    [template('bubbles'), 'gpv-45-1-bubbles.png', [], 'GPV45.1', undefined],
    [template('bubbles'), 'gpv-45-1-bubbles-tomorrow.png', [], 'GPV45.1', 'tomorrow'],
  ]);
  assert.deepEqual(files, jobs.flatMap(job => [job.file, ...job.variants.map(v => v.file)]));
  assert.deepEqual(expectedImages(schedule), files);
  assert.deepEqual(renderPlan({ preset: { data: { other: {} } } }), { jobs: [], files: [] });
});

test('bubbles plans both days independently for each group even before schedules arrive', () => {
  const data = { preset: { data: { 'GPV1001.2': {}, 'GPV2.1': {}, other: {} } } };
  const { jobs, files } = renderPlan(data, [bubbles]);
  assert.deepEqual(files, [
    'gpv-2-1-bubbles.png', 'gpv-2-1-bubbles-tomorrow.png',
    'gpv-1001-2-bubbles.png', 'gpv-1001-2-bubbles-tomorrow.png',
  ]);
  assert.deepEqual(jobs.map(job => job.gpvKey), ['GPV2.1', 'GPV2.1', 'GPV1001.2', 'GPV1001.2']);
  for (const job of jobs) assert.deepEqual(job.readySelectors, ['#bubbles']);
});

test('one template can run independently with or without its configured overlays', () => {
  assert.deepEqual(renderPlan(schedule, [full], overlaysFor(schedule)).files, [
    'gpv-45-1.png', 'gpv-45-1-diff.png',
  ]);
  assert.deepEqual(renderPlan(schedule, [full], []).files, ['gpv-45-1.png']);
  assert.deepEqual(renderPlan(schedule, [week]).files, ['gpv-45-1-week.png']);
  const plain = renderPlan(schedule, renderersFor(schedule), []);
  assert.deepEqual(plain.files, expectedImages(schedule).filter(file => !file.endsWith('-diff.png')));
  assert.ok(plain.jobs.every(job => job.variants.length === 0));
});

test('a custom template can receive both the diff plugin and an independent overlay', () => {
  const card = {
    id: 'card',
    plan: data => [{
      htmlPath, file: `${data.regionId}-card.png`,
      readySelectors: ['#card'], containerSelector: 'main',
    }],
  };
  const prepare = async () => null;
  const label = {
    id: 'label', targets: ['card'],
    variant: job => ({ file: job.file.replace('.png', '-label.png'), prepare }),
  };
  const { jobs, files } = renderPlan(schedule, [full, card], [diff({ targets: ['card'] }), label]);
  assert.deepEqual(files, ['gpv-45-1.png', 'kyiv-card.png', 'kyiv-card-diff.png', 'kyiv-card-label.png']);
  assert.deepEqual(jobs[0].variants, []);
  assert.equal(typeof jobs[1].variants[0].prepare, 'function');
  assert.equal(jobs[1].variants[1].prepare, prepare);
  assert.deepEqual(jobs[1].readySelectors, ['#card']);
  assert.equal(jobs[1].containerSelector, 'main');
});

test('planning rejects path traversal and collisions including generated overlay names', () => {
  const card = (file, template = htmlPath) => ({ id: 'card', plan: () => [{ htmlPath: template, file }] });
  for (const file of ['../card.png', '/card.png', 'card.html']) {
    assert.throws(() => renderPlan(schedule, [card(file)]), /Invalid PNG/);
  }
  assert.throws(() => renderPlan(schedule, [card('card.png', path.resolve('/outside/template.html'))]), /Invalid HTML/);
  for (const file of ['gpv-all-today.png', 'gpv-45-1-emergency-diff.png']) {
    assert.throws(() => renderPlan(schedule, [...renderersFor(schedule), card(file)]), /Duplicate PNG/);
  }
});

test('misconfigured overlays fail during planning, before Chromium starts', () => {
  const overlay = { id: 'mark', targets: ['full'], variant: () => ({ file: 'marked.png' }) };
  assert.throws(() => renderPlan(schedule, [full], [{ ...overlay, id: 'full' }]), /duplicate plugin ID/);
  assert.throws(() => renderPlan(schedule, [full], [overlay]), /Missing prepare hook/);
  const copy = { ...overlay, variant: job => ({ file: job.file, prepare: async () => null }) };
  assert.throws(() => renderPlan(schedule, [full], [copy]), /Duplicate PNG/);
});

test('whole queues retain their numbers without changing subqueue filenames', () => {
  const data = { preset: { data: { GPV12: {}, 'GPV2.1': {}, GPV2: {}, 'GPV1.': {}, 'GPV.2': {} } } };
  assert.deepEqual(renderPlan(data, [full], []).files, ['gpv-2.png', 'gpv-2-1.png', 'gpv-12.png']);
});
