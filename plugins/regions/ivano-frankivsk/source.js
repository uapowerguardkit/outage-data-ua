export const groups = Array.from({ length: 12 }, (_, i) => `${Math.floor(i / 2) + 1}.${i % 2 + 1}`);
const batchSize = 3;

export async function fetchQueues({ url, request }) {
  async function fetchQueue(group) {
    const target = new URL(url);
    target.searchParams.set('queue', group);
    const { status, body } = await request(target.href);
    if (status !== 200) throw new Error('Queue request failed');
    let days;
    try {
      days = JSON.parse(body);
    } catch {
      throw new Error('Invalid queue response');
    }
    if (!Array.isArray(days)) throw new Error('Missing queue schedule');
    return [group, days];
  }

  const rows = [];
  for (let i = 0; i < groups.length; i += batchSize) {
    rows.push(...await Promise.all(groups.slice(i, i + batchSize).map(fetchQueue)));
  }
  const empty = rows.filter(([, days]) => !days.length).length;
  if (empty && empty !== groups.length) throw new Error('Missing queue schedule');
  return { ok: true, html: JSON.stringify(Object.fromEntries(rows)) };
}
