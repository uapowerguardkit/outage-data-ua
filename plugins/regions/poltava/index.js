const { buildSnapshot, fetchDays } = require('./source');

async function fetch({ url, proxyUrl }) {
  const snapshot = await fetchDays({ baseUrl: url, proxyUrl });
  const html = buildSnapshot(snapshot);
  const [today] = snapshot.days;
  if (today.status !== 200 || !today.body.trim()) {
    return { html, ok: false, reason: `Empty schedule for ${today.date} (HTTP ${today.status})` };
  }
  return { html, ok: true };
}

module.exports = {
  id: 'poltava',
  affiliation: 'Полтава та обл.',
  skipInitialError: true,
  singleAttemptInBatch: true,
  usesProxy: true,
  fetch,
  parse: require('./parse'),
};
