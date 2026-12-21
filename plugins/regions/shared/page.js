// A single public page can contain either HTML or JSON. Keep its body local
// until the region's parser has checked the dates and all expected queues.
export function pageRegion({ id, affiliation, parse, encoding = 'utf-8', usesProxy = false }) {
  return {
    id,
    affiliation,
    usesProxy,
    skipInitialError: true,
    async fetch({ url, request }) {
      const { status, body } = await request(url, usesProxy ? { encoding, route: 'proxy' } : { encoding });
      const ok = status === 200 && Boolean(body.trim());
      return { ok, html: ok ? body : '' };
    },
    parse,
  };
}
