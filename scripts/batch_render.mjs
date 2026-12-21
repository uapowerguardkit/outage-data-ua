// Batch render PNG schedules for all regions and all GPV groups using Playwright renderer
// Usage:
//   node scripts/batch_render.mjs                     # render all data/*.json, light theme, scale=1.5
//   node scripts/batch_render.mjs --theme dark        # dark theme
//   node scripts/batch_render.mjs --scale 2           # HiDPI export
//   node scripts/batch_render.mjs --region kyiv-region  # only one region (by regionId or by file stem)
//
// Requirements: Node.js 18+, Playwright installed (chromium).

import { readdir, readFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer, createBrowser, renderPage } from './lib/renderer.mjs';
import { renderPlan } from './lib/render-plan.mjs';
import { regionUpdate } from './lib/render-update.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    args[k] = v;
  }
  return args;
}

const args = parseArgs(process.argv);
const theme = (args.theme === 'dark') ? 'dark' : 'light';
// Match the single-image CLI's device scale limits and default.
const scale = Number(args.scale || NaN);
const onlyRegion = args.region || null; // regionId or file stem
// Support passing a comma-separated list of specific JSON files to process
const specificFiles = args.files ? args.files.split(',').map(f => f.trim()).filter(Boolean) : null;

const staged = process.env.CANDIDATE_DATA_DIR;
const dataDir = path.resolve(projectRoot, args['data-dir'] || staged || 'data');
const imagesDir = path.resolve(projectRoot, args['output-dir'] || 'images');
const concurrency = 10;
const maxQuality = args.max === true || String(args.quality || '').toLowerCase() === 'max';
const deviceScaleFactor = Number.isFinite(scale) && scale > 0 ? Math.min(scale, 4) : (maxQuality ? 4 : 1.5);

async function collectTasks() {
  const entries = await readdir(dataDir, { withFileTypes: true });
  let jsonFiles = entries.filter(e => e.isFile() && e.name.endsWith('.json')).map(e => path.join(dataDir, e.name));

  if (specificFiles && specificFiles.length > 0) {
    // Filter the list to only include files that match the basenames or full paths provided
    const allowed = new Set(specificFiles.map(f => path.basename(f)));
    jsonFiles = jsonFiles.filter(p => allowed.has(path.basename(p)));
    console.log(`[INFO] Filtering to ${jsonFiles.length} specific files from --files argument`);
  }

  const tasks = [];
  const templates = new Set();
  for (const jsonPath of jsonFiles) {
    const fileStem = path.basename(jsonPath, '.json');
    let data;
    try {
      data = JSON.parse(await readFile(jsonPath, 'utf8'));
    } catch (e) {
      console.warn(`[WARN] Failed to read ${jsonPath}: ${e.message}`);
      continue;
    }
    if (!data?.fact) continue;
    const regionId = (typeof data.regionId === 'string' && data.regionId.trim()) || fileStem;
    if (onlyRegion && onlyRegion !== regionId && onlyRegion !== fileStem) continue;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(regionId)) throw new Error(`Invalid region: ${regionId}`);

    const { jobs } = staged
      ? await regionUpdate(regionId, { dataDir, previousDir: 'data', force: process.env.FORCE_RENDER === 'true' })
      : renderPlan(data);
    if (!jobs.length) {
      console.warn(`[WARN] No render jobs for ${jsonPath} — skipping`);
      continue;
    }
    const outDir = path.join(imagesDir, regionId);
    await mkdir(outDir, { recursive: true });
    for (const { file, ...options } of jobs) {
      templates.add(options.htmlPath);
      tasks.push({
        ...options, jsonPath,
        outPath: path.join(outDir, file),
        previousBase: path.resolve(projectRoot, 'images', regionId, file),
      });
    }
  }
  for (const template of templates) {
    if (!(await stat(template)).isFile()) throw new Error(`Invalid HTML template: ${template}`);
  }
  return tasks;
}

async function run(tasks) {
  console.log(`[INFO] Found ${tasks.length} rendering tasks. Executing with concurrency=${concurrency}...`);
  if (!tasks.length) return;

  const { server, baseURL } = await startStaticServer(projectRoot);
  let browser;
  let failed = 0;
  try {
    browser = await createBrowser();
    const queue = tasks.values();
    async function worker() {
      for (const task of queue) {
        try {
          await renderPage({ ...task, browser, baseURL, theme, deviceScaleFactor, projectRoot });
          console.log(`[INFO] Rendered ${path.relative(imagesDir, task.outPath)}`);
        } catch (e) {
          console.error(`[ERROR] Task '${task.outPath}' failed: ${e.message}`);
          failed++;
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker));
  } finally {
    server.close();
    await browser?.close();
  }

  console.log(`[SUMMARY] Rendered: ${tasks.length - failed}/${tasks.length} succeeded, ${failed} failed. Theme=${theme} Scale=${deviceScaleFactor}`);
  if (failed) process.exitCode = 1;
}

await run(await collectTasks());
