import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasScheduleChanges } from '../scripts/lib/snapshot.mjs';

const snapshot = {
  regionId: 'kyiv',
  regionAffiliation: 'Київ',
  fact: { today: 123, update: '10:00', data: { 123: { 'GPV1.1': { 1: 'yes' }, 'GPV2.1': { 1: 'no' } } } },
  preset: { updateFact: '10:00', time_zone: { 1: ['00-01', '00:00', '01:00'] } },
  attention: { text: 'Оголошення' },
  lastUpdated: '2026-12-21T08:00:00Z',
  lastUpdateStatus: { ok: true, attempt: 1, at: '2026-12-21T08:00:00Z' },
  meta: { schemaVersion: '1.0.0', contentHash: 'raw', attentionHash: 'banner' },
};

test('unchanged content ignores polling metadata, derived hashes and object key order', () => {
  const previous = structuredClone(snapshot);
  const next = {
    ...snapshot,
    fact: { data: { 123: { 'GPV2.1': { 1: 'no' }, 'GPV1.1': { 1: 'yes' } } }, update: '10:00', today: 123 },
    lastUpdated: '2026-12-21T08:05:00Z',
    lastUpdateStatus: { ok: true, attempt: 2, at: '2026-12-21T08:05:00Z', code: 200 },
    meta: { contentHash: 'reformatted', schemaVersion: '1.0.0' },
  };
  assert.equal(hasScheduleChanges(previous, next), false);
  assert.deepEqual(previous, snapshot);
});

test('published values and source clocks count even when hashes are unchanged', () => {
  const changes = {
    region: { regionId: 'odesa' },
    affiliation: { regionAffiliation: null },
    schema: { meta: { ...snapshot.meta, schemaVersion: '1.1.0' } },
    banner: { attention: { text: 'Новий текст' } },
    date: { fact: { ...snapshot.fact, today: 456 } },
    hours: { fact: { ...snapshot.fact, data: { 123: { ...snapshot.fact.data[123], 'GPV1.1': { 1: 'no' } } } } },
    update: { fact: { ...snapshot.fact, update: '10:05' } },
    updateFact: { preset: { ...snapshot.preset, updateFact: '10:05' } },
    columns: { preset: { ...snapshot.preset, time_zone: { 1: ['00-01', '01:00', '00:00'] } } },
  };
  for (const [name, change] of Object.entries(changes)) {
    assert.equal(hasScheduleChanges(snapshot, { ...snapshot, ...change }), true, name);
  }
});

test('first publication and added or removed fields count, including future metadata', () => {
  assert.equal(hasScheduleChanges(null, snapshot), true);
  assert.equal(hasScheduleChanges(undefined, snapshot), true);
  for (const extension of [
    { alerts: [] },
    { meta: { ...snapshot.meta, revision: 2 } },
    { fact: { ...snapshot.fact, extra: null } },
  ]) {
    const extended = { ...snapshot, ...extension };
    assert.equal(hasScheduleChanges(snapshot, extended), true);
    assert.equal(hasScheduleChanges(extended, snapshot), true);
  }
});
