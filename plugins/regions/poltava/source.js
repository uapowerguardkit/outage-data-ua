/**
 * Adapter for the Poltava region (regionId `poltava`).
 *
 * The source page does not embed `DisconSchedule.fact/preset`. It loads the hourly schedule separately as
 * an HTML fragment with `table.gpv-table`: one row per queue (1.1 … 6.2) and 48 half-hour cells, coloured
 * `gpv-s1` (power on), `gpv-s2` (power off) or `gpv-s3` (switching, power may be absent).
 *
 * The fetcher stores the raw responses for today and tomorrow in a JSON snapshot embedded in
 * outputs/poltava.html (see buildSnapshot). The parser converts that snapshot into the common
 * `fact`/`preset` shape used by the other regions, so consumers and rendering work unchanged.
 */

const SNAPSHOT_ID = 'poltava-schedule-snapshot';

// Requests made by the source page, relative to the URL configured in REGION_SOURCES_JSON.
const ENDPOINTS = { schedule: '/customs/newgpv-info.php', emergency: '/customs/unloading-info.php' };

const { partsAt } = require('../../../scripts/lib/kyiv-time');

function pad2(n) { return String(n).padStart(2, '0'); }

// "dd-MM-yyyy" request dates, for the Kyiv calendar day of `now` and the following one.
function requestDates(now = Date.now()) {
  const p = partsAt(now);
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  return [
    `${pad2(p.day)}-${pad2(p.month)}-${p.year}`,
    `${pad2(next.getUTCDate())}-${pad2(next.getUTCMonth() + 1)}-${next.getUTCFullYear()}`,
  ];
}

// Only the regional API client uses the proxy. Keep credentials out of the shared browser.
async function createProxyClient(proxyUrl) {
  const url = new URL(proxyUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid proxy protocol');
  return require('playwright').request.newContext({
    proxy: {
      server: url.origin,
      username: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
    },
  });
}

async function fetchDays({ baseUrl, dates = requestDates(), timeoutMs = 12_000, proxyUrl }) {
  let client;
  if (proxyUrl) {
    try {
      client = await createProxyClient(proxyUrl);
    } catch {
      console.warn('[WARN] Poltava proxy initialization failed');
      const failed = dates.map(date => ({ date, status: 0, body: '' }));
      return { days: failed, unloading: [] };
    }
  }

  async function post(endpoint, date) {
    let timer;
    let controller;
    try {
      const url = new URL(endpoint, baseUrl);
      const headers = { 'X-Requested-With': 'XMLHttpRequest', Referer: baseUrl };
      const form = { seldate: JSON.stringify({ date_in: date }) };
      if (client) {
        const res = await client.post(url.href, { form, headers, timeout: timeoutMs, maxRedirects: 0 });
        return { date, status: res.status(), body: await res.text() };
      }
      controller = new AbortController();
      timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch(url, {
        method: 'POST', body: new URLSearchParams(form), signal: controller.signal, headers,
      });
      return { date, status: res.status, body: await res.text() };
    } catch (error) {
      const timedOut = controller?.signal.aborted || error.name === 'TimeoutError';
      const reason = timedOut ? 'timeout' : client ? 'proxy request failed' : error.cause?.code || error.name;
      console.warn(`[WARN] Poltava ${endpoint === ENDPOINTS.schedule ? 'schedule' : 'notice'} ${date}: ${reason}`);
      return { date, status: 0, body: '' };
    } finally {
      clearTimeout(timer);
    }
  }
  const requestBothDays = endpoint => Promise.all(dates.map(date => post(endpoint, date)));
  try {
    const [days, unloading] = await Promise.all([requestBothDays(ENDPOINTS.schedule), requestBothDays(ENDPOINTS.emergency)]);
    return { days, unloading };
  } finally {
    await client?.dispose();
  }
}

/**
 * @param {{ days: Array<{ date: string, status: number, body: string }>, unloading?: Array<{ date: string, status: number, body: string }> }} snapshot
 */
function buildSnapshot(snapshot) {
  const json = JSON.stringify(snapshot).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>Poltava schedule snapshot</title></head><body>\n<script type="application/json" id="${SNAPSHOT_ID}">${json}</script>\n</body></html>\n`;
}

function readSnapshot(html) {
  const m = html.match(new RegExp(`<script[^>]*id="${SNAPSHOT_ID}"[^>]*>([\\s\\S]*?)</script>`));
  if (!m) throw new Error('Schedule snapshot not found');
  return JSON.parse(m[1]);
}

module.exports = { ENDPOINTS, fetchDays, requestDates, buildSnapshot, readSnapshot };
