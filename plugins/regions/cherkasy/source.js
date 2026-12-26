import { kyivDates, ukMonthNumber } from '../../../scripts/lib/kyiv-time.js';

export function forDate(title, date) {
  const [, month, day] = date.split('-').map(Number);
  const match = title.match(/\(ГПВ\)\s+на\s+(\d{1,2})\s+([а-яіїєґ]+)/iu);
  return match && Number(match[1]) === day && ukMonthNumber(match[2]) === month;
}

// Keep the DOM dependency local to this source. Archive only visible schedule text,
// not page scripts, tracking parameters, social links or source addresses.
export async function fetchNews({ url, request }) {
  async function getPage(target) {
    const { status, body } = await request(target);
    if (status < 200 || status >= 300) throw new Error('News request failed');
    return body;
  }

  const { parseDocument, DomUtils: dom } = await import('htmlparser2');
  const hasClass = name => node => node.attribs.class?.split(/\s+/).includes(name);
  const text = node => node ? dom.textContent(node).replace(/\s+/g, ' ').trim() : '';
  const field = (root, name) => dom.findOne(hasClass(name), root.children);
  const dates = kyivDates();
  const origin = new URL(url).origin;
  const index = parseDocument(await getPage(url));
  const entries = dom.findAll(hasClass('media-news-item'), index.children);
  const selected = new Map();
  for (const item of entries) {
    const link = field(item, 'media-news-title');
    const title = text(link);
    const date = dates.find(day => forDate(title, day));
    if (!date) continue;
    const target = new URL(link.attribs.href, url);
    if (target.origin !== origin || !target.pathname.startsWith('/media/')) {
      throw new Error('Unexpected article link');
    }
    selected.set(target.href, { date, title, updated: text(field(item, 'media-news-date')) });
  }
  if (selected.size > 12) throw new Error('Unexpected number of schedule announcements');
  const articles = await Promise.all([...selected].map(async ([href, item]) => {
    try {
      const article = parseDocument(await getPage(href));
      const title = text(dom.findOne(node => node.name === 'h1', article.children));
      const updated = text(field(article, 'post-meta-date'));
      const body = field(article, 'post-article-body');
      if (!body || title !== item.title || updated !== item.updated) return item;
      const rows = dom.findAll(node => node.name === 'p', body.children)
        .map(text).filter(line => /^(?:підчерга|черга|\d+\s*[.,:–—-])/iu.test(line));
      return { ...item, rows };
    } catch {
      return item;
    }
  }));
  const today = articles.filter(item => item.date === dates[0]);
  const ok = today.length > 0 && today.every(item => item.rows?.length > 0 && item.rows.length <= 12);
  return {
    html: JSON.stringify({ dates, articles }),
    ok,
    reason: ok ? undefined : 'Incomplete daily schedule',
  };
}
