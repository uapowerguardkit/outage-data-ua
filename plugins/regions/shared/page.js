// A single public page can contain either HTML or JSON. Keep its body local
// until the region's parser has checked the dates and all expected queues.
export function pageRegion({ id, affiliation, parse, encoding = 'utf-8', usesProxy = false, fallback }) {
  return {
    id,
    affiliation,
    usesProxy: usesProxy || fallback === 'proxy',
    skipInitialError: true,
    async fetch({ url, request }) {
      const options = { encoding };
      if (fallback) options.fallback = fallback;
      else if (usesProxy) options.route = 'proxy';
      const { status, body } = await request(url, options);
      const ok = status === 200 && Boolean(body.trim());
      return { ok, html: ok ? body : '' };
    },
    parse,
  };
}
