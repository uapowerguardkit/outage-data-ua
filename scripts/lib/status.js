import { execFileSync } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { kyivDates, pad2, partsAt } from './kyiv-time.js';
import { getRegion, plugins } from './regions.js';
import { expectedImages, missingImages } from './render-state.js';
import { readJsonIfPresent } from './schedule-diff.js';

const names = new Map([
  ['kyiv', 'Київ'], ['kyiv-region', 'Київська область'], ['dnipro', 'Дніпропетровська область'],
  ['odesa', 'Одеська область'], ['poltava', 'Полтавська область'],
]);
const failures = new Map([
  ['configuration', ['конфігурація', 'Регіон не налаштовано.']],
  ['setup', ['підготовка', 'Не вдалося підготувати завдання регіону.']],
  ['fetch', ['збір даних', 'Не отримано придатного знімка.']],
  ['response', ['перевірка відповіді', 'Отриманий знімок не пройшов перевірку.']],
  ['image', ['вхідне зображення', 'Не вдалося отримати або перевірити вхідне зображення.']],
  ['parse', ['парсинг', 'Не вдалося розібрати або перевірити розклад.']],
  ['render', ['рендер або перевірка PNG', 'Не отримано повного підтвердженого комплекту.']],
  ['missing', ['завантаження або парсинг', 'Немає перевіреного JSON.']],
]);

async function readOptional(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

function dateLabel(iso) {
  return iso.split('-').reverse().join('.');
}

function kyivTime(date) {
  const { year, month, day, hour, minute, second } = partsAt(date);
  return `${pad2(day)}.${pad2(month)}.${year} ${pad2(hour)}:${pad2(minute)}:${pad2(second)}`;
}

async function availableImages(id) {
  try {
    const files = await readdir(`images/${id}`, { withFileTypes: true });
    return files.filter(file => file.isFile() && file.name.endsWith('.png')).length;
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
}

function publicationChanges() {
  const git = (...args) => execFileSync('git', [...args, '-z', '--', 'data/', 'images/'], { encoding: 'utf8' });
  const files = git('diff', '--name-only', '--no-renames', '--diff-filter=AM', 'HEAD')
    + git('ls-files', '--others', '--exclude-standard');
  const counts = new Map();
  for (const file of files.split('\0')) {
    const id = /^images\/([^/]+)\//.exec(file)?.[1] ?? /^data\/(?:schedule-diffs\/)?([^/]+)\.json$/.exec(file)?.[1];
    if (id) counts.set(id, (counts.get(id) ?? 0) + Number(file.endsWith('.png')));
  }
  return counts;
}

function coverage(label, count, total) {
  const fraction = total ? count / total : 0;
  const blocks = Math.round(fraction * 20);
  const bar = '█'.repeat(blocks) + '░'.repeat(20 - blocks);
  const percent = (fraction * 100).toLocaleString('uk-UA', { maximumFractionDigits: 1 });
  return `| ${label} | \`${bar}\` | ${count}/${total} · ${percent} % |`;
}

function history(previous, time, runId, checked, failed) {
  // Rebuild links from numeric IDs only; never copy arbitrary Markdown into a new report.
  const entries = [];
  const pattern = /^\| \[(\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2})\]\(https:\/\/github\.com\/uapowerguardkit\/outage-data-ua\/actions\/runs\/(\d+)\) \| (\d+) \| (\d+) \| (\d+) \|$/gm;
  for (const [, stamp, id, total, ok, errors] of previous.matchAll(pattern)) {
    entries.push({ stamp, id, total, ok, errors });
  }
  if (runId && !/^\d+$/.test(runId)) throw new Error('Invalid workflow run ID');
  entries.push({ stamp: time, id: runId, total: checked, ok: checked - failed, errors: failed });
  return entries.slice(-6).map(({ stamp, id, total, ok, errors }) => {
    const link = id ? `[${stamp}](https://github.com/uapowerguardkit/outage-data-ua/actions/runs/${id})` : stamp;
    return `| ${link} | ${total} | ${ok} | ${errors} |`;
  });
}

function publishedDays(data) {
  const days = new Map();
  for (const [epoch, groups] of Object.entries(data?.fact?.data ?? {})) {
    const queues = Object.values(groups ?? {}).filter(hours => Object.keys(hours ?? {}).length).length;
    const ms = Number(epoch) * 1000;
    if (queues && Number.isFinite(new Date(ms).getTime())) days.set(kyivDates(ms)[0], queues);
  }
  return days;
}

export async function writeStatus({ parsed, skipped, now = Date.now(), runId = process.env.GITHUB_RUN_ID }) {
  const previous = await readOptional('STATUS.md');
  // The published JSON can be older than the last successful unchanged poll.
  const times = new Map();
  for (const [, id, time] of previous.matchAll(/\]\(images\/([a-z0-9-]+)\/\) \| (\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2}) \|/g)) {
    times.set(id, time);
  }
  const changed = publicationChanges();
  const [today, tomorrow] = kyivDates(now);
  const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  const rows = [];
  const published = [];
  const errors = new Map();
  let checked = 0, successful = 0, updated = 0, failed = 0;
  let current = 0, next = 0, complete = 0, available = 0, modified = 0;
  const ids = new Set([...plugins.map(plugin => plugin.id), ...Object.keys(parsed)]);
  const regions = Array.from(ids, id => {
    const { affiliation } = getRegion(id);
    return { id, name: names.get(id) ?? affiliation ?? id };
  });
  regions.sort((a, b) => a.name.localeCompare(b.name, 'uk'));
  for (const { id, name } of regions) {
    const data = await readJsonIfPresent(`data/${id}.json`);
    const days = publishedDays(data);
    const last = parsed[id] ? kyivTime(parsed[id]) : times.get(id) ?? (data?.lastUpdated ? kyivTime(data.lastUpdated) : '—');
    let result = 'Не перевірявся';
    if (Object.hasOwn(parsed, id)) {
      checked++;
      if (parsed[id]) successful++;
      if (!parsed[id] || skipped.includes(id)) {
        const code = parsed[id] ? 'render' : (await readOptional(`regional-status/${id}.txt`)).trim();
        const reason = failures.get(code) ?? failures.get('missing');
        if (!errors.has(reason)) errors.set(reason, []);
        errors.get(reason).push(name);
        result = `❌ Не оновлено: ${reason[0]}`;
        failed++;
      } else if (changed.has(id)) {
        updated++;
        result = '✅ Оновлено';
      } else result = '✅ Без змін';
      if (parsed[id] && !skipped.includes(id) && data?.fact && !days.has(today)) {
        result += ' · розкладу на сьогодні немає';
      }
      if (parsed[id] && !skipped.includes(id) && (id === 'cherkasy' || id === 'kirovohrad')) {
        const coverage = /^(short|merged):([1-9]|1[01])$/.exec((await readOptional(`regional-status/${id}.txt`)).trim());
        if (coverage) {
          const omitted = Number(coverage[2]);
          result += ` · підчерг у публікації: ${12 - omitted}/12, доповнено за правилом \`yes\`: ${omitted}`;
          if (coverage[1] === 'merged') result += ' · об’єднано 2 редакції';
        }
      }
    }
    const count = await availableImages(id);
    const delta = changed.get(id) ?? 0;
    available += count;
    modified += delta;
    rows.push(`| [${name}](images/${id}/) | ${last} | ${count} | ${delta} | ${result} |`);

    const files = data?.fact ? expectedImages(data) : [];
    const missing = await missingImages(`images/${id}`, files);
    if (files.length && !missing.size) complete++;
    if (days.has(today)) current++;
    if (days.has(tomorrow)) next++;
    const dates = [...days.keys()].sort();
    const datesLabel = dates.map(date => {
      const color = date === tomorrow ? '🔵' : date === today ? '🟢' : date === yesterday ? '🟠' : '🔴';
      return `${color} ${dateLabel(date)}`;
    }).join('<br>') || '—';
    const queues = dates.map(date => days.get(date)).join('<br>') || '—';
    const plan = files.length ? `${files.length - missing.size}/${files.length}` : '—';
    published.push(`| [${name}](data/${id}.json) | ${datesLabel} | ${queues} | ${plan} |`);
  }
  const time = kyivTime(now);
  const state = failed === checked ? '🔴 Повна відмова' : failed ? '🟠 Часткове оновлення' : '🟢 Успішно';
  const diagnostics = failed ? [
    '| Етап | Кількість | Регіони | Що відомо |',
    '| --- | ---: | --- | --- |',
    ...Array.from(errors, ([[stage, detail], labels]) => `| ${stage} | ${labels.length} | ${labels.join(', ')} | ${detail} |`),
  ] : ['У перевірених регіонах помилок не виявлено.'];
  await writeFile('STATUS.md', [
    '# ⚡ Стан розкладів за регіонами',
    '',
    `**${state}** · ${time} за Києвом · Перевірено ${checked} із ${regions.length} регіонів`,
    '',
    `> Розклад на ${dateLabel(today)} є для ${current} із ${regions.length} регіонів. За помилки зберігаються попередні файли.`,
    '',
    '| Успішно оброблено | Оновлено | Без змін | Помилки | PNG у наявності | Нові або змінені PNG |',
    '| :---: | :---: | :---: | :---: | :---: | :---: |',
    `| **${checked - failed} із ${checked}** | 🟢 **${updated}** | 🔵 **${checked - failed - updated}** | 🔴 **${failed}** | **${available}** | **${modified}** |`,
    '',
    '## Чи є розклад на потрібну дату?',
    '',
    '| Показник | Покриття | Частка |',
    '| --- | --- | ---: |',
    coverage('Успішний парсинг', successful, checked),
    coverage(`Розклад на ${dateLabel(today)}`, current, regions.length),
    coverage(`Розклад на ${dateLabel(tomorrow)}`, next, regions.length),
    coverage('Повний комплект PNG за планом', complete, regions.length),
    '',
    '**Наявність PNG не гарантує актуальності розкладу.** Відсутність даних на завтра не означає ані помилки, ані підтвердженого постачання весь день.',
    '',
    '## Результати за регіонами',
    '',
    'Назва регіону відкриває його зображення. Час парсингу за Києвом не є датою дії розкладу.',
    '',
    '| Регіон | Останній успішний парсинг | PNG у наявності | Оновлено PNG | Результат запуску |',
    '| --- | --- | ---: | ---: | --- |',
    ...rows,
    '',
    '## Діагностика відмов',
    '',
    ...diagnostics,
    '',
    '### Останні шість звітів',
    '',
    '| Час звіту · GitHub Actions | Перевірено | Успішно | Помилки |',
    '| --- | ---: | ---: | ---: |',
    ...history(previous, time, runId, checked, failed),
    '',
    '## Опубліковані дані',
    '',
    '🟢 Сьогодні · 🔵 Завтра · 🟠 Учора · 🔴 Старіші дані · — Немає даних',
    '',
    '| Регіон · JSON | Дата розкладу | Черг | PNG за планом |',
    '| --- | --- | ---: | ---: |',
    ...published,
    '',
    '<details>',
    '<summary>Як рахуються показники та що не публікується</summary>',
    '',
    '- **Парсинг.** Враховано й успішні перевірки без змін JSON. За помилки рендеру час парсингу оновлюється, але розклад не публікується.',
    '- **Покриття.** Дату враховано, якщо хоча б одна черга має записи. Кількість черг наведено окремо для кожної дати. Покриття і PNG стосуються всіх регіонів, результат запуску — лише вибраних.',
    '- **Зображення.** Рахуємо нові або змінені файли, а не повторні рендери. Повний комплект означає наявність усіх очікуваних непорожніх PNG.',
    '- **Конфіденційність.** Звіт містить лише фіксовані категорії відмов, без адрес джерел, відповідей, параметрів запитів і текстів винятків.',
    '',
    '</details>',
    '',
    '[Повернутися до README](README.md)',
    '',
  ].join('\n'));
}
