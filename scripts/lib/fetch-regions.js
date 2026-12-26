import { setTimeout as sleep } from 'node:timers/promises';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as regions from './regions.js';
import { proxyPolicy, secretKeys } from './region-config.js';
import { failureCode, logDiagnostic, scheduleCode } from './regional-diagnostics.js';
import { createRegionalHttp, ImageDownloadError } from './regional-http.js';

async function launchBrowser() {
  const { chromium } = await import('playwright');
  return chromium.launch({ headless: true });
}

async function fetchSnapshot(plugin, options, attempts, backoffMs) {
  let html = '';
  let failure;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const record = {
      region: plugin.id, stage: 'SNAPSHOT', started: performance.now(), attempt: attempt + '/' + attempts,
    };
    try {
      const result = await plugin.fetch(options);
      if (typeof result.html !== 'string') throw new TypeError('Invalid snapshot');
      html = result.html;
      if (result.ok && html) return { ok: true, html };
      const code = scheduleCode(result.reason, 'INVALID_RESPONSE');
      failure = 'response';
      logDiagnostic({ ...record, code, bytes: Buffer.byteLength(html) });
    } catch (error) {
      // Browser exceptions can include the full source URL.
      const code = error instanceof ImageDownloadError ? 'IMAGE_FAILED' : failureCode(error, 'SNAPSHOT_FAILED');
      failure = error instanceof ImageDownloadError ? 'image' : 'fetch';
      logDiagnostic({ ...record, code });
      if (error instanceof ImageDownloadError) break;
    }
    if (attempt < attempts) await sleep(backoffMs * attempt + Math.floor(Math.random() * 400));
  }
  // Keep the last response for diagnosis and let the parser record the failure.
  return { ok: false, html: html || '<!-- empty -->', failure };
}

export async function fetchRegions({
  sources, onlyRegion, env = process.env, outputDir = 'outputs', launch = launchBrowser,
}) {
  const proxies = new Map();
  const ids = new Set([...regions.plugins.map(plugin => plugin.id), ...Object.keys(sources)]);
  // Resolve every grant before clearing a credential shared by multiple clients.
  for (const id of ids) {
    const { proxyFlag } = secretKeys(id);
    const enabled = onlyRegion === id ? env.REGION_PROXY_ENABLED ?? env[proxyFlag] : env[proxyFlag];
    if (regions.getRegion(id).usesProxy && enabled === 'true') {
      proxies.set(id, (onlyRegion === id && env.REGION_PROXY_URL) || env[proxyPolicy(id).key]);
    }
  }
  // Clear inherited source and proxy variables before the first browser launch.
  for (const id of ids) {
    const { sourceKey, proxyKey, proxyFlag } = secretKeys(id);
    delete env[sourceKey];
    delete env[proxyKey];
    delete env[proxyFlag];
  }
  delete env.REGION_SOURCES_JSON;
  delete env.REGION_SOURCE;
  delete env.REGION_PROXY_URL;
  delete env.REGION_PROXY_ENABLED;
  const retries = Number(env.MAX_FETCH_RETRY || 3);
  const minBytes = Number(env.MIN_HTML_BYTES || 1500);
  const backoffMs = Number(env.FETCH_BACKOFF_MS || 2000);
  const selected = onlyRegion ? [onlyRegion] : Object.keys(sources);
  const plugins = selected.map(regions.getRegion);
  await mkdir(outputDir, { recursive: true });

  async function run(plugin, context) {
    const region = plugin.id;
    if (!Object.hasOwn(sources, region) || !sources[region]) {
      console.warn(`[WARN] No URL configured for region '${region}' — skipping`);
      return;
    }
    const url = sources[region];
    const enabled = proxies.has(region);
    const policy = proxyPolicy(region);
    const { pages: proxyPages, canFallback, timeoutRecoveryMs } = enabled ? policy : {};
    const http = createRegionalHttp({
      region, source: url, proxyPages, canFallback, timeoutRecoveryMs,
      canRetryPage: policy.canRetryPage,
      proxyEnabled: enabled, proxyUrl: proxies.get(region),
    });
    try {
      const options = { region, url, context, minBytes, request: http.request };
      const batch = !onlyRegion || env.FETCH_BATCH === '1';
      const once = Boolean(proxyPages || canFallback) || (batch && plugin.singleAttemptInBatch);
      const attempts = once ? 1 : Math.min(retries, plugin.maxFetchAttempts ?? retries);
      const { ok, html, failure } = await fetchSnapshot(plugin, options, attempts, backoffMs);
      if (!ok && env.FETCH_STRICT === '1') {
        if (env.GITHUB_OUTPUT && onlyRegion) await appendFile(env.GITHUB_OUTPUT, `failure=${failure}\n`);
        throw new Error('No valid snapshot for ' + region);
      }
      const file = path.join(outputDir, region + '.html');
      await writeFile(file, html);
      console.log(`[INFO] Saved ${file} (${Buffer.byteLength(html)} bytes)`);
    } finally {
      await http.close();
    }
  }

  async function runBrowserQueue() {
    const queue = plugins.filter(plugin => plugin.browser && Object.hasOwn(sources, plugin.id));
    if (!queue.length) return;
    const browser = await launch();
    try {
      const context = await browser.newContext({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
        locale: 'uk-UA',
        timezoneId: 'Europe/Kyiv',
      });
      for (const plugin of queue) await run(plugin, context);
    } finally {
      await browser.close();
    }
  }

  // HTTP plugins can work during browser startup. Browser pages run sequentially in one context.
  const independent = plugins.filter(plugin => !plugin.browser).map(plugin => run(plugin));
  await Promise.all([runBrowserQueue(), ...independent]);
}
