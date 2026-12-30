import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, latestBulletin } from '../plugins/regions/shared/emergency-status.js';
import { convertBackup, loadBackup } from '../plugins/regions/shared/backup.js';
import { standardGroups } from '../scripts/lib/schedule.js';

const now = Date.parse('2026-05-01T08:00:00Z');

test('city and adjacent districts have separate scopes', () => {
  const text = 'Київ, а також Бучанський та Броварський райони області: застосовано екстрені відключення';
  assert.equal(classify(text, 'kyiv'), 'active');
  assert.equal(classify(text, 'kyiv-region'), 'partial');
  assert.equal(classify(text, 'odesa'), null);
  assert.equal(classify('Київщина: у частині області екстрені відключення скасовані', 'kyiv-region'), null);
  assert.equal(classify('Дніпро та Дніпровський район: тривають екстрені відключення', 'dnipro'), 'partial');
  assert.equal(classify('Одещина: сталися масові відключення', 'odesa'), 'disruption');
});

test('latest relevant bulletin wins, regardless of order, without inferring a cancellation from silence', () => {
  const post = (offset, text) => '<div data-post="1"><time datetime="' + new Date(now + offset).toISOString() +
    '"></time><div class="js-message_text">Київ: ' + text + '</div></div>';
  const active = 'введені екстрені відключення';
  const html = post(-1000, 'екстрені відключення скасовані') + post(-2000, active) + post(1000, active);
  assert.equal(latestBulletin(html, 'kyiv', now), 'cleared');
  assert.equal(latestBulletin(html, 'kyiv', now + 2000), 'active');
  assert.equal(latestBulletin(html, 'kyiv', now + 86402000), 'unknown');
  assert.equal(latestBulletin(html, 'kyiv-region', now), 'unknown');
});

test('backup requires the exact day, groups and half-hours and rejects ambiguous regional records', () => {
  const slots = Object.fromEntries(Array.from({ length: 48 }, (_, i) =>
    [String(Math.floor(i / 2)).padStart(2, '0') + (i % 2 ? ':30' : ':00'), i % 2 + 1]));
  const schedule = Object.fromEntries(standardGroups.map(g => [g, { '2026-05-01': { ...slots } }]));
  const row = { cpu: 'area', schedule, emergency: false };
  const source = { date_today: '2026-05-01', regions: [row] };
  const parse = () => convertBackup('odesa', ['area'], source, 'active', now);
  const result = parse();
  assert.equal(result.backup.emergency, true);
  assert.equal(result.fact.data[result.fact.today]['GPV1.1'][1], 'second');
  source.regions.push(row);
  assert.throws(parse);
  source.regions.pop();
  source.date_today = '2026-04-30';
  assert.throws(parse);
  source.date_today = '2026-05-01';
  schedule['1.1']['2026-05-01']['00:30'] = 3;
  assert.throws(parse);
  delete schedule['1.1']['2026-05-01']['00:30'];
  assert.throws(parse);
  delete schedule['1.1'];
  assert.throws(parse);
});

test('historical Dnipro groups have empty weeks and no factual hours', () => {
  const slots = Object.fromEntries(Array.from({ length: 48 }, (_, i) =>
    [String(Math.floor(i / 2)).padStart(2, '0') + (i % 2 ? ':30' : ':00'), 2]));
  const schedule = Object.fromEntries(Array.from({ length: 18 }, (_, i) =>
    [`${i + 1}.1`, { '2026-05-01': slots }]));
  const keys = ['area', 'city'];
  const source = { date_today: '2026-05-01', regions: keys.map(cpu => ({ cpu, schedule, emergency: false })) };
  const { fact, preset } = convertBackup('dnipro', keys, source, 'unknown', now);
  assert.equal(Object.keys(fact.data[fact.today]).length, 18);
  assert.equal(fact.data[fact.today]['GPV1.1'][1], 'no');
  assert.equal(Object.keys(preset.data).length, 36);
  for (let i = 1; i <= 6; i++) {
    for (const key of [`GPV${i}.2`, `GPV${1000 + i}.1`, `GPV${1000 + i}.2`]) {
      assert.equal(fact.data[fact.today][key], undefined);
      assert.deepEqual(preset.data[key], { 1: {}, 2: {}, 3: {}, 4: {}, 5: {}, 6: {}, 7: {} });
    }
  }
});

test('Khmelnytskyi reads only its own backup and keeps the emergency flag', async t => {
  t.mock.method(Date, 'now', () => now);
  const slots = Object.fromEntries(Array.from({ length: 48 }, (_, i) =>
    [String(Math.floor(i / 2)).padStart(2, '0') + (i % 2 ? ':30' : ':00'), i === 0 ? 2 : 1]));
  const schedule = Object.fromEntries(standardGroups.map(g => [g, { '2026-05-01': slots }]));
  const source = { date_today: '2026-05-01', regions: [{ cpu: 'area', schedule, emergency: true }] };
  const config = JSON.stringify({ schedule: 'daily', keys: { khmelnytskyi: ['area'] } });
  const read = t.mock.fn(async () => JSON.stringify(source));
  const load = () => loadBackup('khmelnytskyi', config, read);
  const result = await load();
  assert.deepEqual(read.mock.calls.map(call => call.arguments), [['khmelnytskyi', 'daily']]);
  assert.deepEqual(result.backup, { emergency: true, bulletin: 'unknown' });
  assert.equal(result.fact.data[result.fact.today]['GPV6.2'][1], 'first');
  assert.equal(Object.keys(result.preset.data).length, 12);
  delete schedule['6.2'];
  await assert.rejects(load(), /Invalid backup schedule/);
});
