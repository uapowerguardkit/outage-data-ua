import { maxImageBytes } from './png.js';

async function imageBody(chunks) {
  const buffers = [];
  let size = 0;
  for await (const chunk of chunks) {
    size += chunk.length;
    if (size > maxImageBytes) throw new Error('Regional image too large');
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

export function createRegionalHttp({ source, proxyUrl, proxyEnabled = false, proxyPages }) {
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

  async function request(path, { method = 'GET', route = 'direct', timeoutMs = 15_000, headers = {}, form, encoding = 'utf-8' } = {}) {
    if (closed) throw new Error('Regional HTTP client closed');
    if (!['utf-8', 'windows-1251', 'base64'].includes(encoding)) throw new Error('Unsupported regional encoding');
    if (!['direct', 'proxy'].includes(route)) throw new Error('Unknown request route');
    if (!['GET', 'POST'].includes(method) || (form && method !== 'POST')) throw new Error('Invalid method');
    if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 60_000) throw new Error('Invalid timeout');
    if (Object.keys(headers).some(key => /^(host|proxy-authorization|proxy-connection)$/i.test(key.trim()))) {
      throw new Error('Restricted request header');
    }
    const url = resolveUrl(path, source);
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('Invalid regional destination');
    }
    const base = new URL(source);
    if (url.origin !== base.origin) {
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
    if (proxied && !proxyUrl) throw new Error('Regional proxy unavailable');
    url.hash = '';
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

    try {
      if (!proxied) return await direct(url, { method, headers, form, timeoutMs, encoding });
      // Cache the promise so requests started together share one isolated context.
      if (!client) {
        console.log('[INFO] Opening the regional proxy client');
        client = proxyContext(proxyUrl);
      }
      const context = await client;
      const response = await context[method.toLowerCase()](url.href, {
        headers, form, timeout: timeoutMs, maxRedirects: 0,
      });
      if (encoding === 'base64') {
        return { status: response.status(), body: await imageBody([await response.body()]) };
      }
      const body = encoding === 'utf-8' ? await response.text()
        : new TextDecoder(encoding).decode(await response.body());
      return { status: response.status(), body };
    } catch {
      // Browser errors can contain credentials. Never retry an unsuccessful proxy request directly.
      throw new Error(proxied ? 'Regional proxy request failed' : 'Regional HTTP request failed');
    }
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
