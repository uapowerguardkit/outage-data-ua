import { setTimeout as sleep } from 'node:timers/promises';
import { maxImageBytes, validatePng } from './png.js';
import { failureCode, isTimeout, isTransient, logDiagnostic, responseCode } from './regional-diagnostics.js';

// A failed image has spent its own retry budget. Do not fetch the whole archive again.
export class ImageDownloadError extends Error {}
class OversizedImage extends Error {}

const retryablePng = new Set(['INVALID_PNG_SIZE', 'INCOMPLETE_PNG', 'INVALID_PNG_SIGNATURE']);

async function imageBody(chunks) {
  const buffers = [];
  let size = 0;
  for await (const chunk of chunks) {
    size += chunk.length;
    if (size > maxImageBytes) throw new OversizedImage();
    buffers.push(chunk);
  }
  return Buffer.concat(buffers, size).toString('base64');
}

// The plugin receives only request(). Keep the proxy credentials and client lifetime in the runner.
async function proxyContext(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid proxy protocol');
  const { request } = await import('playwright');
  return request.newContext({
    proxy: {
      server: url.origin,
      username: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
    },
  });
}

async function direct(url, { method, headers, form, timeoutMs, encoding }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method, headers, redirect: 'error', signal: controller.signal,
      body: form && new URLSearchParams(form),
    });
    if (encoding === 'base64') {
      const body = response.body ? await imageBody(response.body) : '';
      return { status: response.status, body };
    }
    const body = encoding === 'utf-8' ? await response.text()
      : new TextDecoder(encoding).decode(await response.arrayBuffer());
    return { status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}

// Only a maintainer can grant access to separate image hosts in the source secret.
// No wildcards, credentials, custom ports, forwarded headers or proxy privileges.
function allowedImage(base, url) {
  if (!/^#images=[a-z0-9.,-]+$/i.test(base.hash)) return false;
  return /\.[a-z]+$/.test(url.hostname) && base.hash.slice(8).toLowerCase().split(',').includes(url.hostname);
}

export function createRegionalHttp({
  region, source, proxyUrl, proxyEnabled = false, proxyPages, canFallback, canRetryPage, timeoutRecoveryMs,
}) {
  const name = typeof region === 'string' && /^[a-z0-9-]+$/.test(region) ? region : 'region';
  let fallbackUsed = false;
  let client;
  let closed = false;
  let remainingImages = 2;
  let bulletinRequested = false;
  const pages = proxyPages && new Set(proxyPages.map(path => {
    const url = resolveUrl(path, source);
    if (!url) throw new Error('Invalid proxy page configuration');
    return url.href;
  }));
  const requested = new Set();
  let remaining = 16; // Per region, including concurrent calls and retries.

  async function viaProxy(url, { method, headers, form, timeoutMs, encoding }) {
    // Concurrent calls share a single context, never its credentials.
    if (!client) {
      console.log('[INFO] Opening the regional proxy client');
      client = proxyContext(proxyUrl);
    }
    const context = await client;
    const response = await context[method.toLowerCase()](url.href, {
      headers, form, timeout: timeoutMs, maxRedirects: 0,
    });
    const status = response.status();
    if (encoding === 'base64') return { status, body: await imageBody([await response.body()]) };
    const body = encoding === 'utf-8' ? await response.text()
      : new TextDecoder(encoding).decode(await response.body());
    return { status, body };
  }

  async function attempt(url, options, route, action) {
    const { encoding, png, method } = options;
    const stage = png ? 'PNG' : encoding === 'base64' ? 'IMAGE' : method;
    const started = performance.now();
    let response, code, bytes, status;
    try {
      if (route === 'proxy' && !proxyUrl) {
        code = 'PROXY_UNAVAILABLE';
      } else {
        response = await (route === 'proxy' ? viaProxy : direct)(url, options);
        status = response.status;
        code = responseCode(status);
        bytes = encoding === 'windows-1251' ? response.body.length
          : Buffer.byteLength(response.body, encoding === 'base64' ? 'base64' : 'utf8');
        if (png && status === 200) validatePng(response.body, png);
      }
    } catch (error) {
      response = undefined;
      code = error instanceof OversizedImage ? 'IMAGE_TOO_LARGE' : failureCode(error, 'REQUEST_FAILED');
    }
    logDiagnostic({ region: name, stage, route, attempt: action, started, code, status, bytes });
    return { response, code, route };
  }

  async function download(url, options, route, eligible) {
    let result = await attempt(url, options, route, 'initial');
    let finalDirect;
    if (eligible && isTransient(result.code) && !fallbackUsed && !closed) {
      // Reserve the one regional grant synchronously, before the next await.
      fallbackUsed = true;
      const recoverTimeout = options.timeoutRecoveryMs && isTimeout(result.code);
      const retry = recoverTimeout ? { ...options, timeoutMs: options.timeoutRecoveryMs } : options;
      result = await attempt(url, retry, 'proxy', 'fallback');
      if (recoverTimeout && isTimeout(result.code)) finalDirect = retry;
    } else if (options.png && (isTransient(result.code) || retryablePng.has(result.code))) {
      // Give a partial upload time to finish. Never switch to another edition.
      await sleep(200);
      if (!closed) result = await attempt(url, options, 'direct', 'retry');
    }
    // A previous page may already have consumed the region's only proxy request.
    if (options.retryPage && isTransient(result.code)) finalDirect = options;
    if (finalDirect && !closed) {
      await sleep(1000);
      if (!closed) result = await attempt(url, finalDirect, 'direct', 'retry');
    }
    if (options.png && result.code !== 'OK') throw new ImageDownloadError('Schedule image request failed');
    if (result.code === 'PROXY_UNAVAILABLE') throw new Error('Regional proxy unavailable');
    if (!result.response) {
      throw new Error(result.route === 'proxy' ? 'Regional proxy request failed' : 'Regional HTTP request failed');
    }
    return result.response;
  }

  async function request(path, {
    method = 'GET', route = 'direct', fallback, timeoutMs, headers = {}, form, encoding = 'utf-8', png,
  } = {}) {
    if (closed) throw new Error('Regional HTTP client closed');
    if (!['utf-8', 'windows-1251', 'base64'].includes(encoding)) throw new Error('Unsupported regional encoding');
    if (!['direct', 'proxy'].includes(route)) throw new Error('Unknown request route');
    if (!['GET', 'POST'].includes(method) || (form !== undefined && method !== 'POST')) throw new Error('Invalid method');
    if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 60_000)) {
      throw new Error('Invalid timeout');
    }
    if (fallback !== undefined && (fallback !== 'proxy' || route !== 'direct' ||
        method !== 'GET' || Object.keys(headers).length)) throw new Error('Invalid fallback request');
    if (png && (method !== 'GET' || encoding !== 'base64' || route !== 'direct')) {
      throw new Error('Invalid PNG request');
    }
    if (Object.keys(headers).some(key => /^(host|proxy-authorization|proxy-connection)$/i.test(key.trim()))) {
      throw new Error('Restricted request header');
    }
    const url = resolveUrl(path, source);
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('Invalid regional destination');
    }
    const base = new URL(source);
    if (url.origin !== base.origin) {
      if (png || fallback) throw new Error('Invalid regional destination');
      if (method !== 'GET' || route !== 'direct' || Object.keys(headers).length ||
          base.protocol !== 'https:' || url.protocol !== 'https:' || url.port) {
        throw new Error('Invalid regional destination');
      }
      if (!pages && encoding === 'base64' && allowedImage(base, url)) {
        if (remainingImages-- <= 0) throw new Error('Regional image request limit reached');
      } else if (encoding === 'utf-8' && base.hash.startsWith('#bulletin=') &&
          url.href === new URLSearchParams(base.hash.slice(1)).get('bulletin')) {
        if (bulletinRequested) throw new Error('Regional bulletin request limit reached');
        bulletinRequested = true;
      } else {
        throw new Error('Invalid regional destination');
      }
      headers = {};
    }
    const proxied = route === 'proxy' && proxyEnabled === true;
    if (proxied && canFallback) throw new Error('Regional proxy is fallback only');
    url.hash = base.hash = '';
    if (proxied && pages) {
      if (method !== 'GET' || !pages.has(url.href) || Object.keys(headers).length) {
        throw new Error('Only a configured page may use this proxy');
      }
      // Reserve before awaiting any I/O, including concurrent or failed attempts.
      if (requested.has(url.href)) throw new Error('Regional proxy request limit reached');
      requested.add(url.href);
      headers = {};
    } else if (proxied && remaining-- <= 0) {
      throw new Error('Regional proxy request limit reached');
    }

    const eligible = fallback === 'proxy' && proxyEnabled === true && !fallbackUsed &&
      canFallback?.(base, url, encoding) === true;
    // Only authorized fallback requests get the shorter timeout. Keep normal direct
    // retries and the legacy proxy routes unchanged when no fallback is granted.
    const options = {
      method, headers: fallback ? {} : headers, form, encoding, png,
      retryPage: fallback === 'proxy' && canRetryPage?.(base, url, encoding) === true,
      timeoutMs: timeoutMs ?? (eligible ? 6_000 : 15_000),
      timeoutRecoveryMs: timeoutRecoveryMs ? timeoutMs ?? timeoutRecoveryMs : undefined,
    };
    return download(url, options, proxied ? 'proxy' : 'direct', eligible);
  }

  async function close() {
    if (closed) return;
    closed = true;
    const context = await client?.catch(() => null);
    await context?.dispose();
  }

  return { request, close };
}

function resolveUrl(path, source) {
  try { return new URL(path, source); } catch { return null; }
}
