// Імпорт готових JSON графіків з інших публічних репозиторіїв у data/<id>.json цього репозиторію.
// Усі джерела мають однакову схему fact.data[<доба>][GPVx.y][година] (yes/no/first/second/maybe/mfirst/msecond),
// тож сюди копіюється як є; додаються лише regionId, regionAffiliation, meta (джерело, хеш) і lastUpdateStatus.
// swapHalves=true: у джерелі first/second протилежні до ДТЕК, тут їх міняємо місцями, щоб усі регіони були однакові.
//
// Запуск:  node scripts/import_external.mjs [id ...]
// Для перевірки без мережі:  EXTERNAL_BASE_DIR=/шлях/до/клонів  (url береться як файл за ім'ям останнього сегмента)
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const cfg = JSON.parse(await fs.readFile(new URL('../external_sources.json', import.meta.url), 'utf8'));
const only = process.argv.slice(2);
const ids = Object.keys(cfg.sources).filter(id => !only.length || only.includes(id));
const SWAP = { first: 'second', second: 'first', mfirst: 'msecond', msecond: 'mfirst' };
const STATUS = new Set(['yes', 'no', 'first', 'second', 'maybe', 'mfirst', 'msecond']);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

async function load(url) {
  if (process.env.EXTERNAL_BASE_DIR) {
    const name = url.split('/').pop();
    const hit = (await fs.readdir(process.env.EXTERNAL_BASE_DIR, { recursive: true })).find(p => path.basename(p) === name);
    if (!hit) throw new Error('немає локального файлу ' + name);
    return JSON.parse(await fs.readFile(path.join(process.env.EXTERNAL_BASE_DIR, hit), 'utf8'));
  }
  const r = await fetch(url, { headers: { 'user-agent': 'outage-data-import' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return JSON.parse(await r.text());
}

// Перевірка структури: повертає текст помилки або null
function validate(d) {
  const data = d?.fact?.data;
  if (!data || typeof data !== 'object') return 'немає fact.data';
  const days = Object.keys(data);
  if (!days.length) return 'fact.data порожній';
  for (const day of days) {
    if (!/^\d{9,11}$/.test(day)) return 'некоректний ключ доби ' + day;
    const groups = Object.keys(data[day]).filter(k => /^GPV\d+\.\d+(\.\d+)?$/i.test(k));
    if (!groups.length) return 'у добі ' + day + ' немає груп GPV';
    for (const g of groups) {
      const hours = data[day][g];
      for (let h = 1; h <= 24; h++) if (!STATUS.has(hours[String(h)])) return `${g} година ${h}: "${hours[String(h)]}"`;
    }
  }
  return null;
}

function swapDays(fact) {
  const out = structuredClone(fact);
  for (const day of Object.values(out.data)) for (const g of Object.values(day)) {
    for (const h of Object.keys(g)) g[h] = SWAP[g[h]] ?? g[h];
  }
  return out;
}

await fs.mkdir('data', { recursive: true });
let failed = 0;
for (const id of ids) {
  const s = cfg.sources[id];
  const file = path.join('data', id + '.json');
  const now = new Date().toISOString();
  let prev = null;
  try { prev = JSON.parse(await fs.readFile(file, 'utf8')); } catch {}
  try {
    const src = await load(s.url);
    const err = validate(src);
    if (err) throw new Error('схема: ' + err);
    const fact = s.swapHalves ? swapDays(src.fact) : src.fact;
    const preset = src.preset ?? null;
    const hash = sha(JSON.stringify(fact) + '|' + JSON.stringify(preset));
    const out = {
      regionId: id,
      regionAffiliation: s.name,
      lastUpdated: prev?.meta?.contentHash === hash ? (prev.lastUpdated ?? now) : now,
      fact, preset,
      lastUpdateStatus: { status: 'imported', ok: true, code: 200, message: null, at: now },
      meta: { schemaVersion: '1.0.0', contentHash: hash, source: s.url, swapHalves: !!s.swapHalves },
    };
    if (src.emergency !== undefined) out.emergency = src.emergency;
    if (src.attention !== undefined) out.attention = src.attention;
    if (prev?.meta?.contentHash === hash) { console.log(`[=] ${id}: без змін`); }
    else { await fs.writeFile(file, JSON.stringify(out, null, 2) + '\n'); console.log(`[+] ${id}: оновлено (${Object.keys(fact.data).length} діб)`); }
  } catch (e) {
    failed++;
    console.warn(`[!] ${id}: ${e.message}`);
    // Не затираємо попередні дані: оновлюємо лише статус
    if (prev) { prev.lastUpdateStatus = { status: 'error', ok: false, code: 0, message: e.message, at: now }; await fs.writeFile(file, JSON.stringify(prev, null, 2) + '\n'); }
  }
}
console.log(failed ? `Помилок: ${failed} з ${ids.length}` : `Готово: ${ids.length}`);
