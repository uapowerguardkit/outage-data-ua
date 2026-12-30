#!/usr/bin/env node
// node scripts/parse-fact.js --region <id> --in outputs/<region>.html --out data/<region>.json [--pretty] [--strict]

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBackup } from '../plugins/regions/shared/backup.js';
import { groupPattern } from './lib/queue.js';
import { failureCode, logDiagnostic } from './lib/regional-diagnostics.js';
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

// Check only the fields we publish, including unfamiliar keys and nested values.
// Source HTML and the original literals used for hashing never leave the runner.
function validatePublication({ fact, preset, attention, regionAffiliation }) {
  const invalidLabel = value => value != null && typeof value !== 'string';
  if (!['string', 'number'].includes(typeof fact.today) ||
      !Number.isFinite(new Date(Number(fact.today) * 1000).getTime()) ||
      [fact.update, preset?.updateFact, preset?.update, regionAffiliation].some(invalidLabel)) {
    throw new Error('Invalid schedule header');
  }
  for (const labels of [preset?.sch_names, preset?.days, preset?.time_type]) {
    if (labels != null && (!isObject(labels) || Object.values(labels).some(invalidLabel))) {
      throw new Error('Invalid schedule labels');
    }
  }
  const times = preset?.time_zone;
  if (times != null && (!isObject(times) || Object.values(times).some(row =>
    !Array.isArray(row) || typeof row[0] !== 'string' || invalidLabel(row[1])))) {
    throw new Error('Invalid time columns');
  }

  const normalize = text => text.normalize('NFKC').toLowerCase().replace(/\p{Cf}/gu, '');
  const text = normalize(JSON.stringify([fact, preset, attention, regionAffiliation]));
  const link = /https?:|\/\/[^\s/]|(?:mailto|tel):|<\s*(?:a|link)\b[^>]*\bhref\s*=/;
  const host = /[\p{L}\d][\p{L}\d-]{0,62}\.(?:[a-z]{2,63}|xn--[a-z\d-]+|укр)(?![\p{L}\d-])/u;
  const address = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;
  const terms = normalize(process.env.RESTRICTED_SOURCE_TERMS || '').split(/[,\n]/).map(s => s.trim());
  if (link.test(text) || host.test(text) || address.test(text) || terms.some(term => term && text.includes(term))) {
    throw new Error('Restricted publication content');
  }
}

function logFactSummary(regionId, fact) {
  const data = isObject(fact?.data) ? fact.data : {};
  const dayKeys = Object.keys(data).filter(day => /^\d+$/.test(day)).sort((a, b) => Number(a) - Number(b));
  const groupCounts = Object.fromEntries(dayKeys.map(day => [
    day,
    isObject(data[day]) ? Object.keys(data[day]).filter(key => groupPattern.test(key)).length : 0,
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
  if (parsed.pending && Object.keys(existing?.fact?.data ?? {}).some(day => Number(day) >= fact.today && !Object.hasOwn(fact.data, day))) {
    throw new Error('Pending schedule would replace published data');
  }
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
      ...(parsed.backup && { fallback: true, ...parsed.backup }),
      contentHash: sha256(hashInput ?? (JSON.stringify(fact) + '|' + JSON.stringify(preset))),
      attentionHash: attention ? sha256(attention) : null,
    },
    regionAffiliation: (typeof label === 'string' && label.trim()) || affiliation || null,
  };
}

export function parseFile({ region, input, output, pretty, strict = false }) {
  const existing = loadExisting(output);
  function save(value) {
    const text = JSON.stringify(value, null, pretty ? 2 : undefined);
    writeFileAtomic(output, text);
    return text.length;
  }

  function fail(code, message, skipInitial = false) {
    if (strict) {
      console.warn('[WARN] Regional schedule rejected (' + code + ')');
      return false;
    }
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
    const started = performance.now();
    let stage = 'PARSE';
    let result, parsed;
    try {
      parsed = plugin.parse(html, schedule, undefined, existing);
      stage = 'VALIDATE';
      validateSchedule(parsed);
      result = buildOutput(region, plugin.affiliation, existing, parsed);
      if (strict) {
        stage = 'PUBLICATION';
        validatePublication(result);
      }
    } catch (error) {
      // Parsing exceptions can quote arbitrary input, even from JSON.parse.
      logDiagnostic({
        region: plugin.id, stage, started, code: failureCode(error, 'REJECTED'), bytes: Buffer.byteLength(html),
      });
      return fail(422, 'Invalid regional schedule', plugin.skipInitialError);
    }
    const bytes = save(result);
    if (strict && process.env.GITHUB_OUTPUT && Number.isInteger(parsed.omittedGroups) &&
        parsed.omittedGroups > 0 && parsed.omittedGroups < 12) {
      const mode = parsed.mergedEditions === 2 ? 'merged' : 'short';
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `coverage=${mode}:${parsed.omittedGroups}\n`);
    }
    logFactSummary(region, result.fact);
    console.log(`[OK] Parsed ${region} → ${output} (bytes=${bytes})`);
    return true;
  } catch (error) {
    fail(500, `Schedule parser failed: ${error.message}`);
  }
}

export async function normalizeWithBackup(args, config, load = loadBackup) {
  const { region, input, output } = args;
  if (fs.existsSync(input) && parseFile({ ...args, strict: true })) return true;
  try {
    const parsed = await load(region, config);
    validateSchedule(parsed);
    const existing = loadExisting(output);
    const result = buildOutput(region, getRegion(region).affiliation, existing, parsed);
    validatePublication(result);
    writeFileAtomic(output, JSON.stringify(result, null, args.pretty ? 2 : undefined));
    logFactSummary(region, result.fact);
    return true;
  } catch {
    console.warn('[WARN] Backup unavailable or invalid');
    return false;
  }
}

// Resolve symlinks for CLI launches on all supported Node.js versions.
const entry = process.argv[1];
if (entry && fs.existsSync(entry) && fs.realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv);
  if (!args.region || !args.input || !args.output) {
    console.error('[ERROR] Usage: --region <id> --in <input.html> --out <output.json> [--pretty] [--strict]');
    process.exit(2);
  }
  const parsed = args.strict && process.env.REGIONAL_BACKUP_CONFIG
    ? await normalizeWithBackup(args, process.env.REGIONAL_BACKUP_CONFIG)
    : parseFile(args);
  if (args.strict && !parsed) process.exitCode = 1;
}
