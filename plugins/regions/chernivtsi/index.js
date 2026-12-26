import { kyivDates } from '../../../scripts/lib/kyiv-time.js';
import parse, { dateLabel } from './parse.js';

async function fetchSchedule({ url, request }, now = Date.now()) {
  const { parseDocument, DomUtils: dom } = await import('htmlparser2');
  const { status, body } = await request(url, { route: 'proxy' });
  if (status !== 200 || !body) throw new Error('Schedule unavailable');
  const doc = parseDocument(body);
  const byId = id => dom.getElementById(id, doc.children);
  const [, tomorrow] = kyivDates(now);
  const snapshot = { page: body };
  if (byId('gsv_24h') || byId('gsv_24h_v2')) {
    const bulletin = new URLSearchParams(new URL(url).hash.slice(1)).get('bulletin');
    if (!bulletin) throw new Error('Missing confirmation channel');
    const response = await request(bulletin);
    if (response.status !== 200) throw new Error('Missing daily confirmation');
    snapshot.bulletin = response.body;
  }
  const link = dom.findOne(node => node.name === 'a' && dom.textContent(node).trim() === dateLabel(tomorrow),
    byId('gsv_t')?.children ?? []);
  if (link) {
    snapshot.next = null;
    if (link.attribs.href) {
      const response = await request(link.attribs.href, { route: 'proxy' }).catch(() => null);
      if (response?.status === 200) snapshot.next = response.body;
    }
  }
  return { ok: true, html: JSON.stringify(snapshot) };
}

export default {
  id: 'chernivtsi',
  affiliation: 'Чернівецька область',
  skipInitialError: true,
  usesProxy: true,
  maxFetchAttempts: 1,
  fetch: fetchSchedule,
  parse,
};
