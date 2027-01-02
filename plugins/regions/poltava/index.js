import parse from './parse.js';
import { buildSnapshot, fetchDays } from './source.js';

async function fetch({ url, request }) {
  const snapshot = await fetchDays({ baseUrl: url, request });
  const html = buildSnapshot(snapshot);
  const [today] = snapshot.days;
  if (today.status !== 200 || !today.body.trim()) {
    return { html, ok: false, reason: `Empty schedule for ${today.date} (HTTP ${today.status})` };
  }
  return { html, ok: true };
}

export default {
  id: 'poltava',
  affiliation: 'Полтава та обл.',
  skipInitialError: true,
  singleAttemptInBatch: true,
  usesProxy: true,
  fetch,
  parse,
};
