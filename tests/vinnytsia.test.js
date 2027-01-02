import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshot, validators } from '../plugins/regions/vinnytsia/index.js';
import { standardGroups } from '../scripts/lib/schedule.js';

import * as schedule from '../scripts/lib/schedule.js';
const { parseSnapshot } = validators(schedule);
const now = Date.parse('2026-12-30T12:00Z');
const date = '2026-12-30';
const config = JSON.stringify({ primary: 'a', reserve: 'b', key: 'local' });
const groups = (build) => Object.fromEntries(standardGroups.map((g) => [g, build()]));
function fixture() {
  const schedule = groups(() => ({
    [date]: Object.fromEntries(
      Array.from({ length: 48 }, (_, i) => [new Date(i * 1800000).toISOString().slice(11, 16), i ? 1 : 2])
    ),
  }));
  return {
    a: { date_today: date, regions: [{ cpu: 'local', emergency: false, schedule }] },
    b: {
      id: 'vinnytsia',
      status: 'ok',
      emergency: { active: false },
      possible: [],
      fetchedAt: new Date(now - 60000).toISOString(),
      days: [{ date, groups: groups(() => [{ from: '00:00', to: '00:30', type: 'off' }]) }],
    },
  };
}
test('vinnytsia selects current complete primary and protects it on repeated failures', async () => {
  const data = fixture();
  const calls = [];
  const read = async (_, key) => {
    calls.push(key);
    return JSON.stringify(data[key]);
  };
  const first = parseSnapshot(await snapshot(config, read, now), null, now);
  assert.deepEqual(calls, ['a']);
  assert.equal(Object.keys(first.fact.data[first.fact.today]).length, 12);
  delete data.a.regions[0].schedule['1.1'];
  const second = await snapshot(config, read, now);
  assert.ok(parseSnapshot(second, null, now).backup);
  assert.ok(parseSnapshot(second, null, now).attention);
  const held = parseSnapshot(second, first, now);
  assert.equal(held.backup, undefined);
  data.b.days[0].groups['1.1'][0].to = '01:00';
  const conflict = await snapshot(config, read, now);
  assert.throws(() => parseSnapshot(conflict, held, now), /conflicting/);
  assert.throws(() => parseSnapshot(second, null, now + 3600000));
});
test('vinnytsia rejects stale, future, ambiguous and incomplete reserves after primary failure', async () => {
  for (const change of [
    (d) => (d.fetchedAt = new Date(now - 3600000).toISOString()),
    (d) => (d.fetchedAt = new Date(now + 1).toISOString()),
    (d) => (d.days[0].date = '2026-12-29'),
    (d) => delete d.days[0].groups['1.1'],
    (d) => (d.days[0].groups['2.2'][0].to = '00:15'),
    (d) => (d.possible = d.days),
    (d) => (d.days[0].groups = groups(() => [])),
  ]) {
    const data = fixture();
    change(data.b);
    await assert.rejects(
      snapshot(
        config,
        async (_, key) => {
          if (key === 'a') throw Error();
          return JSON.stringify(data.b);
        },
        now
      )
    );
  }
});
