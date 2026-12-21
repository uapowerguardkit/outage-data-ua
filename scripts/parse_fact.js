#!/usr/bin/env node
// node scripts/parse_fact.js --region <id> --in outputs/<region>.html --out data/<region>.json [--pretty]

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRegion } from './lib/regions.js';
import * as schedule from './lib/schedule.js';

const schemaVersion = '1.0.0';

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--region') args.region = argv[++i];
    else if (a === '--in') args.input = argv[++i];
    else if (a === '--out') args.output = argv[++i];
    else if (a === '--upstream') args.upstream = argv[++i];
    else if (a === '--pretty') args.pretty = true;
    else if (a === '--strict') args.strict = true;
  }
  return args;
}

function writeFileAtomic(file, content) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

function loadExisting(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return null;
  }
}

function isObject(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }

// Validate once, at the plugin boundary. The midnight rollover can legitimately
// leave an empty array where there is normally a map of dates to queues.
function validateSchedule(parsed) {
  const { fact, preset, attention, failedDays, hashInput } = parsed ?? {};
  if (!isObject(fact) || !/^\d+$/.test(fact.today) ||
      !(isObject(fact.data) || (Array.isArray(fact.data) && fact.data.length === 0))) {
    throw new Error('Invalid factual schedule');
  }
  if (preset !== null && !isObject(preset)) throw new Error('Invalid weekly schedule');
  if (attention !== null && typeof attention !== 'string') throw new Error('Invalid attention text');
  if (!Array.isArray(failedDays) || !failedDays.every(day => /^\d+$/.test(day))) {
    throw new Error('Invalid failed schedule dates');
  }
  if (hashInput !== undefined && typeof hashInput !== 'string') throw new Error('Invalid schedule hash input');
}

function logFactSummary(regionId, fact) {
  const data = isObject(fact?.data) ? fact.data : {};
  const dayKeys = Object.keys(data).filter(day => /^\d+$/.test(day)).sort((a, b) => Number(a) - Number(b));
  const groupCounts = Object.fromEntries(dayKeys.map(day => [
    day,
    isObject(data[day]) ? Object.keys(data[day]).filter(key => /^GPV\d+\.\d+$/i.test(key)).length : 0,
  ]));
  const today = fact?.today ?? null;
  const update = /^[0-9.: /-]+$/.test(fact?.update) ? fact.update : null;
  const summary = { region: regionId, today, update, dayKeys, groupCounts };
  console.log(`[INFO] Fact summary ${JSON.stringify(summary)}`);
  if (!groupCounts[String(today)]) {
    console.warn(`[WARN] No fact groups for today ${JSON.stringify(summary)}`);
  }
}

function status(existing, code, message = null) {
  const previous = existing?.lastUpdateStatus?.attempt;
  return {
    status: code === 200 ? 'parsed' : 'error',
    ok: code === 200,
    code,
    message,
    at: new Date().toISOString(),
    attempt: typeof previous === 'number' ? previous + 1 : 1,
  };
}

function emptySchedule(regionId) {
  return {
    regionId,
    regionAffiliation: null,
    lastUpdated: null,
    fact: null,
    preset: null,
    attention: null,
    lastUpdateStatus: null,
    meta: { schemaVersion, contentHash: null, attentionHash: null },
  };
}

function buildOutput(regionId, affiliation, existing, parsed) {
  const { fact, preset, attention, failedDays, hashInput } = parsed;
  for (const day of failedDays) {
    const previous = existing?.fact?.data?.[day];
    if (previous) fact.data[day] = previous;
  }
  const lastUpdateStatus = status(existing, 200);
  const label = existing?.regionAffiliation;
  return {
    regionId,
    lastUpdated: lastUpdateStatus.at,
    fact,
    preset,
    attention: attention ? { text: attention } : null,
    lastUpdateStatus,
    meta: {
      schemaVersion,
      contentHash: sha256(hashInput ?? (JSON.stringify(fact) + '|' + JSON.stringify(preset))),
      attentionHash: attention ? sha256(attention) : null,
    },
    regionAffiliation: (typeof label === 'string' && label.trim()) || affiliation || null,
  };
}

export function parseFile({ region, input, output, pretty }) {
  const existing = loadExisting(output);
  function save(value) {
    const text = JSON.stringify(value, null, pretty ? 2 : undefined);
    writeFileAtomic(output, text);
    return text.length;
  }

  function fail(code, message, skipInitial = false) {
    console.warn(`[WARN] Parse failed for ${region} (${code})`);
    if (!existing && skipInitial) return;
    const base = existing || emptySchedule(region);
    base.lastUpdateStatus = status(existing, code, message);
    if (isObject(base.meta)) base.meta.schemaVersion ||= schemaVersion;
    save(base);
  }

  try {
    if (!fs.existsSync(input)) return fail(404, `Input not found: ${input}`);
    const plugin = getRegion(region);
    const html = fs.readFileSync(input, 'utf8');
    let parsed;
    try {
      parsed = plugin.parse(html, schedule);
      validateSchedule(parsed);
    } catch (error) {
      return fail(422, `${error.message} in ${input}`, plugin.skipInitialError);
    }
    const result = buildOutput(region, plugin.affiliation, existing, parsed);
    const bytes = save(result);
    logFactSummary(region, result.fact);
    console.log(`[OK] Parsed ${region} → ${output} (bytes=${bytes})`);
    return true;
  } catch (error) {
    fail(500, `parse_fact crashed: ${error.message}`);
  }
}

// Node 18 has no import.meta.main. Resolve symlinks so CLI launches still work.
const entry = process.argv[1];
if (entry && fs.existsSync(entry) && fs.realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv);
  if (!args.region || !args.input || !args.output) {
    console.error('[ERROR] Usage: --region <id> --in <input.html> --out <output.json> [--upstream <url>] [--pretty] [--strict]');
    process.exit(2);
  }
  const parsed = parseFile(args);
  if (args.strict && !parsed) process.exitCode = 1;
}
