// Read a public message as plain text. A missing or ambiguous timestamp
// remains invalid until the caller decides whether this message is relevant.
export function* messages(html, { parseDocument, DomUtils: dom, textFromHtml }) {
  for (const node of dom.findAll(el => el.attribs['data-post'], parseDocument(html).children)) {
    const byClass = matches => dom.findAll(el =>
      el.attribs.class?.split(/\s+/).some(matches), node.children);
    const bodies = byClass(name => name === 'js-message_text').map(el => textFromHtml(dom.getOuterHTML(el)));
    const text = [...new Set(bodies)].join('\n');
    const times = dom.findAll(el => el.name === 'time', node.children);
    const published = times.length === 1 ? Date.parse(times[0].attribs.datetime) : NaN;
    yield { text, published, byClass };
  }
}
