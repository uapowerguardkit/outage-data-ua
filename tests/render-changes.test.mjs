import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupRenderer } from '../plugins/renderers/shared.mjs';
import { full } from '../plugins/renderers/full/index.mjs';
import { changedJobs } from '../scripts/lib/render-changes.mjs';
import { renderPlan } from '../scripts/lib/render-plan.mjs';
import { outputFiles } from '../scripts/lib/render-update.mjs';
import { fromHalfHours } from '../scripts/lib/schedule.js';

const rows = () => ({ '1.1': Array(48).fill('on'), '2.1': Array(48).fill('on') });
const previous = {
  ...fromHalfHours({
    today: '2026-03-29', update: '29.03.2026 09:00',
    days: { '2026-03-29': rows(), '2026-03-30': rows() },
  }),
  regionId: 'kyiv', regionAffiliation: 'Київ', lastUpdated: '2026-03-29T06:01:00Z',
};
const today = previous.fact.today;
const tomorrow = today + 23 * 3600;

function selectedFiles(data, options = {}) {
  return outputFiles(changedJobs({ data, previous, ...options }));
}

const pair = name => [name + '.png', name + '-diff.png'];

test('an absent or unrelated snapshot requires every image', () => {
  const plan = renderPlan(previous);
  for (const snapshot of [undefined, null, {}, { ...previous, regionId: 'odesa' }]) {
    assert.deepEqual(changedJobs({ data: previous, previous: snapshot }), plan.jobs);
  }
  assert.deepEqual(selectedFiles(structuredClone(previous)), []);
});

test('one changed group affects the matching day and both two-day tables across Kyiv DST', () => {
  const data = structuredClone(previous);
  const bothDays = [...pair('gpv-2-1'), ...pair('gpv-2-1-emergency')];
  data.fact.data[today]['GPV2.1'][1] = 'first';
  assert.deepEqual(selectedFiles(data), [
    ...bothDays, 'gpv-2-1-summary.png', ...pair('gpv-all-today'), 'gpv-2-1-bubbles.png',
  ]);
  data.fact.data[today]['GPV2.1'][1] = 'yes';
  data.fact.data[tomorrow]['GPV2.1'][1] = 'no';
  assert.deepEqual(selectedFiles(data), [
    ...bothDays, ...pair('gpv-all-tomorrow'), 'gpv-2-1-bubbles-tomorrow.png',
  ]);
});

test('the first tomorrow schedule adds a visible row even for groups without data', () => {
  const before = structuredClone(previous);
  delete before.fact.data[tomorrow];
  const data = structuredClone(previous);
  delete data.fact.data[tomorrow]['GPV1.1'];
  assert.deepEqual(selectedFiles(data, { previous: before }), [
    ...pair('gpv-1-1'), ...pair('gpv-2-1'), ...pair('gpv-1-1-emergency'), ...pair('gpv-2-1-emergency'),
    ...pair('gpv-all-tomorrow'), 'gpv-2-1-bubbles-tomorrow.png',
  ]);
});

test('weekly changes stay within one group and the templates showing its week', () => {
  const data = structuredClone(previous);
  data.preset.data['GPV1.1'][3][12] = 'maybe';
  assert.deepEqual(selectedFiles(data), [...pair('gpv-1-1'), 'gpv-1-1-week.png']);
});

test('only tables depend on the visible source and receipt timestamps', () => {
  const tables = renderPlan(previous).files.filter(file => !/summary|bubbles/.test(file));
  const data = structuredClone(previous);
  data.lastUpdated = '2026-03-29T06:01:59Z';
  data.preset.updateFact = 'ignored while fact.update is present';
  data.attention = { text: 'updated' };
  assert.deepEqual(selectedFiles(data), []);
  data.lastUpdated = '2026-03-29T06:02:00Z';
  assert.deepEqual(selectedFiles(data), tables);
  data.lastUpdated = previous.lastUpdated;
  data.fact.update = '29.03.2026 09:01';
  assert.deepEqual(selectedFiles(data), tables);
  // Both instants are 03:15 in Kyiv during the autumn clock change.
  assert.deepEqual(selectedFiles({ ...previous, lastUpdated: '2026-10-25T01:15:00Z' }, {
    previous: { ...previous, lastUpdated: '2026-10-25T00:15:00Z' },
  }), []);
});

test('adding or clearing highlights only selects affected variants', () => {
  const marks = { '2026-03-30': { 'GPV2.1': { 30: 'added' } } };
  for (const options of [{ diff: marks }, { savedDiff: marks }]) {
    const jobs = changedJobs({ data: previous, previous, ...options });
    assert.ok(jobs.every(job => job.skipBase === true));
    assert.deepEqual(jobs.flatMap(job => job.variants.map(v => v.file)), [
      'gpv-2-1-diff.png', 'gpv-2-1-emergency-diff.png', 'gpv-all-tomorrow-diff.png',
    ]);
  }
  assert.deepEqual(selectedFiles(previous, { savedDiff: marks, diff: structuredClone(marks) }), []);
});

test('a missing file can be restored without rendering unchanged siblings', () => {
  const files = ['gpv-1-1.png', 'gpv-2-1-emergency-diff.png', 'gpv-2-1-bubbles.png'];
  assert.deepEqual(selectedFiles(previous, { missing: new Set(files) }), files);
});

test('new groups regenerate even if stale files still exist from earlier publications', () => {
  const before = structuredClone(previous);
  delete before.preset.data['GPV2.1'];
  const files = selectedFiles(previous, { previous: before });
  assert.deepEqual(files, renderPlan(previous).files.filter(file => file.startsWith('gpv-2-1')));
});

test('plugins without inputs opt out of reuse independently', () => {
  const card = groupRenderer({ id: 'card' });
  const label = {
    id: 'label', targets: ['full'],
    variant: job => ({ file: job.file.replace('.png', '-label.png'), prepare: async () => null }),
  };
  assert.deepEqual(selectedFiles(previous, { renderers: [full, card], overlays: [label] }), [
    'gpv-1-1-label.png', 'gpv-2-1-label.png', 'gpv-1-1-card.png', 'gpv-2-1-card.png',
  ]);
});
