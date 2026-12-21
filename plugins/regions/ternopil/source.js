import { mainGroups } from './parse.js';

// The fragment is local configuration. Only the public form sees the selected
// towns and, where necessary, streets. Never select an individual building.
function configuration(url) {
  const page = new URL(url);
  if (page.protocol !== 'https:' || page.username || page.password) throw new Error('Invalid public form');
  const points = [];
  const seen = new Set();
  for (const [key, value] of new URLSearchParams(page.hash.slice(1))) {
    const groups = key.split(',');
    const [town, street, ...extra] = value.split('|');
    if (!town || street === '' || extra.length) throw new Error('Invalid public selection');
    if (new Set(groups).size !== groups.length || groups.some(group => !mainGroups.includes(group)) ||
        groups.every(group => seen.has(group))) throw new Error('Invalid group selection');
    for (const group of groups) seen.add(group);
    points.push({ groups, town, street });
  }
  if (seen.size !== mainGroups.length) throw new Error('Missing group selection');
  page.hash = '';
  return { address: page.href, points };
}

function matches(groups, names) {
  return names.length === groups.length && groups.every(group => names.includes(group));
}

async function readResponse(page, predicate, locator) {
  const [response] = await Promise.all([
    page.waitForResponse(res => predicate(new URL(res.url()))),
    locator.click(),
  ]);
  if (!response.ok()) throw new Error('Schedule lookup failed');
  return response.json();
}

async function select(page, index, name) {
  await page.getByRole('combobox').nth(index).click();
  const result = await readResponse(page,
    url => url.pathname.endsWith('/building-groups') && url.searchParams.has('streetId') === (index === 1),
    page.getByRole('option', { name, exact: true }));
  return result.buildingGroups.map(item => item.chergGpv);
}

async function search(page, { groups, town, street }, previous) {
  let names;
  if (!street || !previous?.street || previous.town !== town) names = await select(page, 0, town);
  if (street) names = await select(page, 1, street);
  if (!matches(groups, names)) throw new Error('Unexpected public group assignment');

  const feed = await readResponse(page, url => url.searchParams.has('group[]'),
    page.getByRole('button', { name: 'Знайти', exact: true }));
  const rows = feed['hydra:member'];
  if (!Array.isArray(rows) || !rows.length || rows.length > 2 || feed['hydra:totalItems'] !== rows.length ||
      new Set(rows.map(row => row.dateGraph)).size !== rows.length) {
    throw new Error('Incomplete public schedule');
  }
  // Drop metadata and explicitly flag a changed group assignment for this day.
  return rows.map(({ id, dateGraph, dateCreate, dataJson }) => ({
    id, dateGraph, dateCreate,
    dataJson: matches(groups, Object.keys(dataJson ?? {}))
      ? Object.fromEntries(groups.map(group => [group, { times: dataJson[group]?.times }])) : null,
  }));
}

async function collect(page, { address, points }) {
  page.setDefaultTimeout(6000);
  await page.route('**/*', route => ['image', 'media', 'font'].includes(route.request().resourceType())
    ? route.abort() : route.continue());
  await page.goto(address, { waitUntil: 'domcontentloaded', timeout: 12_000 });
  const rows = [];
  for (const [index, point] of points.entries()) {
    rows.push(...await search(page, point, points[index - 1]));
  }
  return { ok: true, html: JSON.stringify(rows) };
}

export async function fetchSchedule({ url, context }) {
  const config = configuration(url);
  const page = await context.newPage();
  let timer;
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Schedule lookup expired')), 25_000);
    });
    return await Promise.race([collect(page, config), deadline]);
  } catch {
    // Browser exceptions can contain selected labels, group IDs or the full URL.
    throw new Error('Public schedule unavailable');
  } finally {
    clearTimeout(timer);
    await page.close();
  }
}
