export async function fetchSchedule({ url, request }) {
  async function read(path) {
    const { status, body } = await request(path);
    if (status !== 200) throw new Error('Schedule request failed');
    try {
      return JSON.parse(body);
    } catch {
      throw new Error('Invalid schedule response');
    }
  }

  const [days, queues, slots] = await Promise.all([
    read(url),
    read('/api/outage-queue/by-type/3'),
    read('/api/schedule/time-series'),
  ]);
  return { ok: true, html: JSON.stringify({ days, queues, slots }) };
}
