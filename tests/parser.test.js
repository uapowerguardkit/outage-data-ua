import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { getRegion } from '../scripts/lib/regions.js';
import * as schedule from '../scripts/lib/schedule.js';
import { parseFile } from '../scripts/parse-fact.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const incident = JSON.parse(await readFile(new URL('fixtures/kyiv-midnight.json', import.meta.url), 'utf8'));

test('pending publication keeps the queue plan and cannot erase a confirmed schedule', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pending-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'input.json');
  const output = path.join(dir, 'output.json');
  const options = { input, output, strict: true, region: 'ivano-frankivsk' };
  await writeFile(input, JSON.stringify(Object.fromEntries(schedule.standardGroups.map(group => [group, []]))));
  assert.equal(parseFile(options), true);
  const data = JSON.parse(await readFile(output, 'utf8'));
  assert.deepEqual(data.fact.data, {});
  assert.equal(Object.keys(data.preset.data).length, 12);
  data.fact.data[data.fact.today] = { 'GPV1.1': { 1: 'no' } };
  await writeFile(output, JSON.stringify(data));
  assert.equal(parseFile(options), false);
  assert.deepEqual(JSON.parse(await readFile(output, 'utf8')), data);
});

test('a missing first snapshot records an error without inventing schedule data', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-empty-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'missing.html');
  const output = path.join(dir, 'kyiv.json');
  parseFile({ region: 'kyiv', input, output });
  const { lastUpdateStatus, ...data } = JSON.parse(await readFile(output, 'utf8'));
  assert.deepEqual(data, {
    regionId: 'kyiv', regionAffiliation: null, lastUpdated: null,
    fact: null, preset: null, attention: null,
    meta: { schemaVersion: '1.0.0', contentHash: null, attentionHash: null },
  });
  assert.deepEqual(lastUpdateStatus, {
    status: 'error', ok: false, code: 404, message: `Input not found: ${input}`,
    at: new Date(lastUpdateStatus.at).toISOString(), attempt: 1,
  });
});

test('parser preserves source facts and reports missing current-day data', async t => {
  const today = incident.fact.today;
  const cases = [
    ['midnight rollover', [], true],
    ['empty object', {}, true],
    ['only yesterday remains', { [today - 86400]: { 'GPV45.1': { '1': 'no' } } }, true],
    ['today is published', { [today]: { 'GPV45.1': { '1': 'yes' } } }, false],
  ];
  for (const [name, data, warning] of cases) {
    await t.test(name, async () => {
      const dir = await mkdtemp(path.join(tmpdir(), 'outage-parser-'));
      try {
        const fact = { ...incident.fact, data };
        const input = path.join(dir, 'source.html');
        const output = path.join(dir, 'kyiv.json');
        // A new empty day must not silently inherit yesterday's factual schedule.
        await writeFile(output, JSON.stringify({ ...incident, fact: { ...fact, data: { [today - 86400]: { 'GPV45.1': { '1': 'no' } } } } }));
        await writeFile(input, `<script>DisconSchedule.fact = ${JSON.stringify(fact)};\nDisconSchedule.preset = ${JSON.stringify(incident.preset)};</script>`);
        const result = spawnSync(process.execPath, [path.join(root, 'scripts/parse-fact.js'), '--region', 'kyiv', '--in', input, '--out', output], { encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(JSON.parse(await readFile(output, 'utf8')).fact, fact);
        assert.equal(result.stderr.includes('No fact groups for today'), warning);
        const summary = JSON.parse(result.stdout.split('\n').find(line => line.startsWith('[INFO] Fact summary ')).slice('[INFO] Fact summary '.length));
        assert.equal(summary.today, today);
        assert.equal(summary.update, '28.10.2026 23:35');
        assert.deepEqual(summary.dayKeys, Object.keys(data));
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  }
});

test('parser stores the attention banner without changing contentHash', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-parser-'));
  try {
    const parse = async banner => {
      const input = path.join(dir, 'source.html');
      const output = path.join(dir, 'kyiv.json');
      await writeFile(input, `${banner}<script>DisconSchedule.fact = ${JSON.stringify(incident.fact)};\nDisconSchedule.preset = ${JSON.stringify(incident.preset)};</script>`);
      const result = spawnSync(process.execPath, [path.join(root, 'scripts/parse-fact.js'), '--region', 'kyiv', '--in', input, '--out', output], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(await readFile(output, 'utf8'));
    };
    // Shortened regional banner from 09.11.2026
    const withBanner = await parse('<div class="m-attention__body"><div class="m-attention__text"><p>В <strong>Білоцерківському та Обухівському районах</strong> введені <strong>екстрені відключення.</strong>&nbsp;</p>\n<p>В інших районах області&nbsp; діють стабілізаційні відключення.<br>Дякуємо за ваше розуміння!&nbsp;&nbsp;</p>\n<p>&nbsp;</p></div></div>');
    const text = 'В Білоцерківському та Обухівському районах введені екстрені відключення.\nВ інших районах області діють стабілізаційні відключення.\nДякуємо за ваше розуміння!';
    assert.deepEqual(withBanner.attention, { text });
    assert.equal(withBanner.meta.attentionHash, createHash('sha256').update(text).digest('hex'));

    const withoutBanner = await parse('');
    assert.equal(withoutBanner.attention, null);
    assert.equal(withoutBanner.meta.attentionHash, null);
    assert.equal(withBanner.meta.contentHash, withoutBanner.meta.contentHash);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('embedded notices read only the first complete block of visible text', () => {
  const parse = html => getRegion('kyiv').parse(
    `<script>DisconSchedule.fact = ${JSON.stringify(incident.fact)};</script>${html}`, schedule,
  ).attention;
  const banner = `<div class="m-attention__text">Інше повідомлення</div>`;
  assert.equal(parse(`
    <!-- ${banner} -->
    <script>${banner}</script><template>${banner}</template>
    <div class="m-attention__text-extra">Сторонній текст</div>
    <div class='dialog m-attention__text active'>
      <p data-extra="1 > 0">Перший&nbsp;<strong>рядок</strong> &amp; &#50;</p>
      <div>Другий<br/>третій<noscript>Пропустити</noscript></div>
      <style>Прихований текст</style><script>Додатковий текст</script>
      <template><div>Приховано</div></template>
    </div>${banner}`), 'Перший рядок & 2\nДругий\nтретій');
  assert.equal(parse('<div class="m-attention__text"><p>Обрізане повідомлення</p>'), null);
  assert.equal(parse('<div class="m-attention__text"><br>&nbsp;</div>'), null);
  assert.equal(parse('<div class="m-attention__text">1 &lt; 2 &amp;lt; 3</div>'), '1 < 2 &lt; 3');
});

test('embedded literals keep their exact hash and executable expressions are rejected', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-literals-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'source.html');
  const output = path.join(dir, 'kyiv.json');
  async function parse(fact, preset = '') {
    const weekly = preset ? `DisconSchedule.preset = ${preset};` : '';
    await writeFile(input, `<script>DisconSchedule.fact = ${fact}; ${weekly}</script>`);
    const result = spawnSync(process.execPath, [path.join(root, 'scripts/parse-fact.js'), '--region', 'kyiv', '--in', input, '--out', output], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(await readFile(output, 'utf8'));
  }
  const literal = "{ today: 123, data: {}, update: 'literal }', /* ] */ }";
  const weekly = '{ "data" : {} }';
  const good = await parse(literal, weekly);
  assert.deepEqual(good.fact, { today: 123, data: {}, update: 'literal }' });
  assert.deepEqual(good.preset, { data: {} });
  assert.equal(good.meta.contentHash, createHash('sha256').update(literal + '|' + weekly).digest('hex'));

  const rejected = await parse('{today: 1 + 1}');
  assert.equal(rejected.lastUpdateStatus.code, 422);
  assert.equal(rejected.lastUpdateStatus.attempt, 2);
  assert.deepEqual({ ...rejected, lastUpdateStatus: good.lastUpdateStatus }, good);

  for (const raw of ['', '{broken:}']) {
    const optional = await parse(literal, raw);
    assert.equal(optional.preset, null);
    assert.equal(optional.meta.contentHash, createHash('sha256').update(literal + '|' + raw).digest('hex'));
  }
});

test('invalid plugin output never replaces a published schedule', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-contract-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'source.html');
  const output = path.join(dir, 'kyiv.json');
  await writeFile(input, 'fixture');
  await writeFile(output, JSON.stringify(incident));
  let result;
  t.mock.method(getRegion('kyiv'), 'parse', () => result);
  const valid = { fact: incident.fact, preset: null, attention: null, failedDays: [] };
  for (result of [undefined, {}, { ...valid, fact: {} }, { ...valid, preset: 'broken' }, { ...valid, failedDays: [null] }]) {
    parseFile({ region: 'kyiv', input, output });
    const { lastUpdateStatus, ...kept } = JSON.parse(await readFile(output, 'utf8'));
    assert.equal(lastUpdateStatus.code, 422);
    assert.deepEqual(kept, incident);
  }
});

async function strictParser(t, region = 'kyiv') {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-strict-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'snapshot.html');
  const output = path.join(dir, region + '.json');
  const args = [path.join(root, 'scripts/parse-fact.js'), '--strict', '--region', region, '--in', input, '--out', output];
  const parse = (terms = '') => spawnSync(process.execPath, args, {
    encoding: 'utf8', env: { RESTRICTED_SOURCE_TERMS: terms },
  });
  return { input, output, parse };
}

test('strict parsing identifies missing dates and unconfirmed supply without printing input', async t => {
  for (const [region, body, code] of [
    ['rivne', '<p>private marker</p>', 'MISSING_CURRENT_DAY'],
    ['chernivtsi', JSON.stringify({ page: '<div id="gsv_24h"></div>', bulletin: 'private marker' }), 'UNCONFIRMED_SUPPLY'],
  ]) {
    const { input, output, parse } = await strictParser(t, region);
    await writeFile(input, body);
    const result = parse();
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(`${region} | PARSE | ${code} |`));
    assert.doesNotMatch(result.stderr, /private marker|Missing schedule for|Unconfirmed full-day supply/);
    await assert.rejects(readFile(output), { code: 'ENOENT' });
  }
});

test('strict parsing prevents a failed or missing schedule from becoming a CI artifact', async t => {
  const { input, output, parse } = await strictParser(t);
  await writeFile(input, 'Invalid response');
  const rejected = parse();
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /kyiv \| PARSE \| REJECTED \| \d+ms \| bytes=16/);
  assert.doesNotMatch(rejected.stderr, /Invalid response/);
  await assert.rejects(readFile(output), { code: 'ENOENT' });
  await writeFile(input, `DisconSchedule.fact = ${JSON.stringify(incident.fact)};
    DisconSchedule.preset = ${JSON.stringify(incident.preset)};`);
  assert.equal(parse().status, 0);
  assert.equal(JSON.parse(await readFile(output, 'utf8')).lastUpdateStatus.ok, true);
});

test('strict parsing rejects external references and unusable labels without exposing the payload', async t => {
  const { input, output, parse } = await strictParser(t);
  const published = JSON.stringify(incident);
  await writeFile(output, published);
  for (const { fact, preset, banner = '', terms } of [
    { banner: 'Сайт https://example.invalid/private' },
    { banner: 'Докладніше на News.Example.Invalid.' },
    { fact: { extra: [{ note: '//example.invalid' }] } },
    { preset: { 'example.invalid': 'value' } },
    { preset: { extra: '<a href="/private">link</a>' } },
    { fact: { note: 'Private Marker' }, terms: 'other,\nprivate marker' },
    { fact: { update: 123456789 } },
    { fact: { today: [123] } },
    { preset: { updateFact: {} } },
    { preset: { update: 123 } },
    { preset: { sch_names: { 'GPV45.1': 7 } } },
    { preset: { time_zone: { 1: null } } },
  ]) {
    await writeFile(input, `<div class="m-attention__text">${banner}</div>
      DisconSchedule.fact = ${JSON.stringify({ ...incident.fact, ...fact })};
      DisconSchedule.preset = ${JSON.stringify({ ...incident.preset, ...preset })};`);
    const result = parse(terms);
    assert.equal(result.status, 1);
    if (terms) assert.match(result.stderr, /kyiv \| PUBLICATION \| REJECTED/);
    assert.doesNotMatch(result.stdout + result.stderr, /example|private|123456789|snapshot\.html/i);
    assert.equal(await readFile(output, 'utf8'), published);
  }
});

test('strict parsing accepts free text, dates and new fields while ignoring links outside the output', async t => {
  const { input, output, parse } = await strictParser(t);
  const fact = { ...incident.fact, extra: { message: 'Група 45.1, м.Українка', active: true } };
  const banner = 'Розклад на 21.12.2026 з 09:30 до 12:00. Дякуємо за розуміння!';
  await writeFile(input, `<a href="https://example.invalid">Деталі</a>
    <div class="m-attention__text">${banner}</div>
    DisconSchedule.fact = ${JSON.stringify(fact)};
    DisconSchedule.preset = ${JSON.stringify(incident.preset)};`);
  const result = parse();
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(await readFile(output, 'utf8'));
  assert.deepEqual(data.fact, fact);
  assert.equal(data.attention.text, banner);
});

test('local parse errors never persist excerpts of a malformed input', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'outage-redaction-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'response.html');
  const output = path.join(dir, 'saved.json');
  await writeFile(input, '<private-marker>bad response');
  for (const region of ['lviv', 'ivano-frankivsk', 'mykolaiv']) {
    await writeFile(output, JSON.stringify({ ...incident, regionId: region }));
    parseFile({ region, input, output });
    const saved = await readFile(output, 'utf8');
    assert.equal(JSON.parse(saved).lastUpdateStatus.code, 422);
    assert.doesNotMatch(saved, /private-marker/);
  }
});
