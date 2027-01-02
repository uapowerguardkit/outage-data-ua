import { parseDocument, DomUtils } from 'htmlparser2';

const matchesClass = name => element => element.attribs.class?.split(/\s+/).includes(name);

// Interpret the headline, never navigation, replies or a generic reminder in the footer.
export function classify(text, region) {
  const lead = text.toLowerCase().replace(/\s+/gu, ' ').replace(/^[^а-яіїєґ]+/u, '').slice(0, 350);
  const [heading, ...rest] = lead.split(':');
  const joint = /^київ (та|і) київська область$/.test(heading);
  const districts = /^київ, а також .+ райони області$/.test(heading);
  const scope = {
    kyiv: heading === 'київ' || joint || districts,
    'kyiv-region': /^(київщина|київська область)$/.test(heading) || joint || districts,
    dnipro: /^(дніпропетровщина|дніпропетровська область|дніпро та дніпровський район)$/.test(heading),
    odesa: /^(одещина|одеська область|одеса та область)$/.test(heading),
  };
  if (region === 'odesa' && /^під час .{1,70}в одесі та області сталися масові відключення/.test(lead)) return 'disruption';
  if (!scope[region]) return null;
  const body = rest.join(':').split(/нагадаємо|де подивитись|як дізнатися|у разі змін/)[0].trim();
  const partial = (districts && region !== 'kyiv') || (region === 'dnipro' && heading.includes('район')) ||
    /частин|район|громад|березі|крім|окрім|за винятком/.test(body);
  if (/завтра|плануємо|можливі|у разі|якщо|не застосов|не скас|очікуємо/.test(body)) return null;
  if (/екстрені відключення скасован[оі]|скасовано екстрені відключення|повертаємо(сь|ся) до (індивідуальних |стабілізаційних )?графіків/.test(body)) {
    return partial ? null : 'cleared';
  }
  if (/^(за командою [а-яіїєґ-]+ )?екстрені відключення|(?:тривають|діють|застосован[оі]|запроваджен[оі]|введен[оі]|продовжують діяти) екстрені відключення/.test(body)) {
    return partial && !/в області продовжують діяти екстрені відключення/.test(body) ? 'partial' : 'active';
  }
  if (/сталася аварія|масові відключення|область без світла/.test(body)) return 'disruption';
  return null;
}

export function latestBulletin(html, region, now) {
  let latest;
  for (const post of DomUtils.findAll(el => el.attribs['data-post'], parseDocument(html).children)) {
    const time = DomUtils.findOne(el => el.name === 'time' && el.attribs.datetime, post.children);
    const node = DomUtils.findOne(matchesClass('js-message_text'), post.children);
    const at = Date.parse(time?.attribs.datetime);
    if (!node || !(at <= now && now - at < 24 * 3600_000) || at <= latest?.at) continue;
    const status = classify(DomUtils.innerText(node), region);
    if (status) latest = { status, at };
  }
  return latest?.status ?? 'unknown';
}
