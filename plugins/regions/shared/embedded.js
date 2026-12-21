import parse from './embedded-parse.js';

// The four regions share this page format. A region may override either hook.
async function fetch({ context, url, minBytes }) {
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 120_000 });
    await page.waitForTimeout(500);
    const html = await page.content();
    const missing = ['DisconSchedule.fact', 'DisconSchedule.preset'].filter(key => !html.includes(key));
    if (html.length < minBytes || missing.length) {
      return { html, ok: false, reason: missing.length ? 'Missing ' + missing.join(', ') : 'Page too small' };
    }
    return { html, ok: true };
  } finally {
    await page.close();
  }
}

export default { browser: true, fetch, parse };
