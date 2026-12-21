import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { renderersFor, overlaysFor } from '../plugins/renderers/index.mjs';
import { diff } from '../plugins/renderers/diff/index.mjs';
import { full } from '../plugins/renderers/full/index.mjs';
import { week } from '../plugins/renderers/week/index.mjs';
import { renderPlan } from '../scripts/lib/render-plan.mjs';
import { expectedImages } from '../scripts/lib/render-state.mjs';

const schedule = { regionId: 'kyiv', preset: { data: { 'GPV45.1': {}, other: {} } } };
const htmlPath = fileURLToPath(new URL('./fixtures/render-card.html', import.meta.url));

test('default plugins preserve templates, groups, days and public PNG names', () => {
  const { jobs, files } = renderPlan(schedule);
  assert.deepEqual(jobs.map(job => [
    path.basename(job.htmlPath), job.file, job.variants.map(v => v.file), job.gpvKey, job.dayArg,
  ]), [
    ['full-template.html', 'gpv-45-1.png', ['gpv-45-1-diff.png'], 'GPV45.1', undefined],
    ['emergency-template.html', 'gpv-45-1-emergency.png', ['gpv-45-1-emergency-diff.png'], 'GPV45.1', undefined],
    ['week-template.html', 'gpv-45-1-week.png', [], 'GPV45.1', undefined],
    ['summary-item.html', 'gpv-45-1-summary.png', [], 'GPV45.1', undefined],
    ['groups-template.html', 'gpv-all-today.png', ['gpv-all-today-diff.png'], undefined, undefined],
    ['groups-template.html', 'gpv-all-tomorrow.png', ['gpv-all-tomorrow-diff.png'], undefined, 'tomorrow'],
  ]);
  assert.deepEqual(files, jobs.flatMap(job => [job.file, ...job.variants.map(v => v.file)]));
  assert.deepEqual(expectedImages(schedule), files);
  assert.deepEqual(renderPlan({ preset: { data: { other: {} } } }), { jobs: [], files: [] });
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
