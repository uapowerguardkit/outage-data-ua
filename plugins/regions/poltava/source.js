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

import { kyivDates } from '../../../scripts/lib/kyiv-time.js';

const SNAPSHOT_ID = 'poltava-schedule-snapshot';

// Paths are relative to the configured regional source.
export const ENDPOINTS = { schedule: '/customs/newgpv-info.php', emergency: '/customs/unloading-info.php' };

// "dd-MM-yyyy" request dates, for the Kyiv calendar day of `now` and the following one.
export function requestDates(now) {
  return kyivDates(now).map(date => date.split('-').reverse().join('-'));
}

export async function fetchDays({ baseUrl, request, dates = requestDates(), timeoutMs = 12_000 }) {
  const headers = { 'X-Requested-With': 'XMLHttpRequest', Referer: baseUrl };

  async function post(endpoint, date) {
    const form = { seldate: JSON.stringify({ date_in: date }) };
    try {
      const { status, body } = await request(endpoint, { method: 'POST', route: 'proxy', headers, form, timeoutMs });
      return { date, status, body };
    } catch {
      console.warn(`[WARN] Poltava ${endpoint === ENDPOINTS.schedule ? 'schedule' : 'notice'} request failed for ${date}`);
      return { date, status: 0, body: '' };
    }
  }

  const requestBothDays = endpoint => Promise.all(dates.map(date => post(endpoint, date)));
  const [days, unloading] = await Promise.all([requestBothDays(ENDPOINTS.schedule), requestBothDays(ENDPOINTS.emergency)]);
  return { days, unloading };
}

/**
 * @param {{ days: Array<{ date: string, status: number, body: string }>, unloading?: Array<{ date: string, status: number, body: string }> }} snapshot
 */
export function buildSnapshot(snapshot) {
  const json = JSON.stringify(snapshot).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>Poltava schedule snapshot</title></head><body>\n<script type="application/json" id="${SNAPSHOT_ID}">${json}</script>\n</body></html>\n`;
}

export function readSnapshot(html) {
  const m = html.match(new RegExp(`<script[^>]*id="${SNAPSHOT_ID}"[^>]*>([\\s\\S]*?)</script>`));
  if (!m) throw new Error('Schedule snapshot not found');
  return JSON.parse(m[1]);
}
