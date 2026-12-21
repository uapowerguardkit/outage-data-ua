<h1 align="center">⚡ outage-data-ua</h1>

<p align="center">
  <strong>Розклади відключень електроенергії в Україні</strong><br>
  Дані за регіонами й чергами для застосунків, ботів і сайтів
</p>

<p align="center">
  <a href="data/"><strong>Відкрити JSON</strong></a> ·
  <a href="images/"><strong>Переглянути PNG</strong></a> ·
  <a href="#як-працює-система">Як працює система</a>
</p>

## Швидкий старт

Виберіть регіон за назвою файлу в [`data/`](data/). Наприклад, `kyiv` — місто Київ, а `kyiv-region` — Київська область. Для інтеграцій використовуйте прямі посилання на файли в гілці `main`.

**Київська область · Черга 2.1**

| Що потрібно | Пряме посилання |
| --- | --- |
| Розклад для всіх черг регіону | [`kyiv-region.json`](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/kyiv-region.json) |
| Розклад черги 2.1 | [`gpv-2-1.png`](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/images/kyiv-region/gpv-2-1.png) |
| Той самий розклад із підсвіченими змінами | [`gpv-2-1-diff.png`](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/images/kyiv-region/gpv-2-1-diff.png) |
| Усі черги на сьогодні | [`gpv-all-today.png`](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/images/kyiv-region/gpv-all-today.png) |

### Як прочитати розклад у JavaScript

```js
const base = 'https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main';
const response = await fetch(`${base}/data/kyiv-region.json`);
if (!response.ok) throw new Error(`HTTP ${response.status}`);

const { fact, preset, lastUpdated, lastUpdateStatus } = await response.json();
const hours = fact?.data?.[fact.today]?.['GPV2.1'];

console.log('Останнє успішне оновлення', lastUpdated);
if (!lastUpdateStatus?.ok) console.warn('Перевірте актуальність даних');

for (const [key, [, start, end]] of Object.entries(preset?.time_zone ?? {})) {
  console.log(start, end, hours?.[key] ?? 'немає даних');
}
```

## Як читати JSON

1. **Дата.** Ключі `fact.data` — початки опублікованих діб у секундах Unix. `fact.today` вказує на поточну добу розкладу. Звіряйте дату за `Europe/Kyiv`. Під час переходу на літній чи зимовий час між сусідніми півночами може бути 23 або 25 годин.
2. **Черга.** Для черги 2.1 виберіть ключ `GPV2.1` у розкладі потрібної доби.
3. **Година.** Кожному ключу відповідає проміжок у `preset.time_zone`. Наприклад, `"1"` зазвичай означає 00:00–01:00.

| Значення | Перші 30 хвилин | Другі 30 хвилин |
| --- | --- | --- |
| `yes` | 🟢 Світло є | 🟢 Світло є |
| `no` | 🔴 Відключення | 🔴 Відключення |
| `first` | 🔴 Відключення | 🟢 Світло є |
| `second` | 🟢 Світло є | 🔴 Відключення |
| `maybe` | 🟠 Можливе відключення | 🟠 Можливе відключення |
| `mfirst` | 🟠 Можливе відключення | 🟢 Світло є |
| `msecond` | 🟢 Світло є | 🟠 Можливе відключення |

> [!IMPORTANT]
> Відсутня дата, черга або година означає, що даних немає. Розклад не підтверджує фактичний стан електропостачання за адресою.

### Актуальність даних

| Поле | Значення |
| --- | --- |
| `fact.update` | Час оновлення в джерелі, якщо відомий |
| `lastUpdated` | Час успішної обробки опублікованої версії |
| `lastUpdateStatus.ok` | За значення `false` у файлі може залишатися попередній розклад |
| `attention.text` | Повідомлення про зміни чи екстрені відключення, якщо є |
| `preset.data` | Тижневий розклад, якщо він доступний |

## Як вибрати PNG

Зображення зберігаються в [`images/<регіон>/`](images/). Номер черги `GPV2.1` у назві файлу перетворюється на `gpv-2-1`. Варіанти із суфіксом `-diff` показують зміни розкладу. Якщо позначок немає, обидві версії однакові.

## Як працює система

**Джерело → регіональний плагін → JSON → рендерер → PNG**

[Регіональні плагіни](plugins/regions/) отримують і розбирають розклади. Спільний API формує JSON. [Рендерери](plugins/renderers/) читають його й створюють PNG за власними шаблонами. Додаткові шари, зокрема підсвічування змін, підключаються до вибраних шаблонів.

Зовнішній Cron запускає GitHub Actions. Система перевіряє зміни й повторно використовує готові зображення, якщо їхній вміст не змінився.

> [!TIP]
> **Один запуск — щонайбільше один коміт у `main`.** JSON, зображення й позначки змін для всіх готових регіонів публікуються разом. Якщо для регіону бракує потрібного PNG, весь його попередній набір залишається до наступної спроби. Без змін коміту немає.
>
> Щоб під час кількох запитів отримати той самий набір, підставте SHA отриманого коміту замість `main` у всіх прямих посиланнях.

[Запуск і тести](CONTRIBUTING.md) · [Розробка плагінів](docs/plugins.md) · [Посібник для агентів](docs/llm-contributors.md) · [Ліцензія MIT](LICENSE) · [Умови використання даних](DISCLAIMER.md)

## Подяки й дзеркала

Дякуємо [усім контриб’юторам](https://github.com/uapowerguardkit/outage-data-ua/graphs/contributors), зокрема [@vprokopovich](https://github.com/vprokopovich) за [парсер для Полтавщини](https://github.com/uapowerguardkit/outage-data-ua/pull/36).

[Дзеркало розкладів Полтавщини](https://github.com/yaroslav2901/OE_OUTAGE_DATA) підтримує [@yaroslav2901](https://github.com/yaroslav2901).
