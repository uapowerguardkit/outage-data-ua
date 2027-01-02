<h1 align="center">⚡ outage-data-ua</h1>

<p align="center">
  <strong>Розклади відключень електроенергії в Україні</strong><br>
  Дані за регіонами й чергами для застосунків, ботів і сайтів
</p>

<p align="center">
  <a href="#регіони">Регіони</a> ·
  <a href="STATUS.md"><strong>Стан регіонів</strong></a> ·
  <a href="data/"><strong>Відкрити JSON</strong></a> ·
  <a href="images/"><strong>Переглянути PNG</strong></a> ·
  <a href="#як-працює-система">Як працює система</a>
</p>

## Швидкий старт

Знайдіть свій регіон у [таблиці](#регіони). Наприклад, `kyiv` — місто Київ, а `kyiv-region` — Київська область. Для інтеграцій використовуйте прямі посилання на файли в гілці `main`.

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

## Регіони

Відкрийте **JSON** для всіх черг або папку **PNG** із зображеннями. В останній колонці наведено [копії та інші набори для звірки](#дзеркала-та-інші-набори-даних).

| Регіон | ID | Файли | Для звірки |
| --- | --- | --- | --- |
| Волинська область | `volyn` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/volyn.json) · [PNG](images/volyn/) | [@oldevnet][regional] · [@vkardin][intervals] |
| Дніпропетровська область | `dnipro` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/dnipro.json) · [PNG](images/dnipro/) | [@osinniy][copy] · [@AlexSoft132][import] |
| Житомирська область | `zhytomyr` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/zhytomyr.json) · [PNG](images/zhytomyr/) | [@yaroslav2901][alternate] · [@vkardin][intervals] |
| Закарпатська область | `zakarpattia` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/zakarpattia.json) · [PNG](images/zakarpattia/) | [@yaroslav2901][alternate] · [@vkardin][intervals] |
| Запорізька область | `zaporizhzhia` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/zaporizhzhia.json) · [PNG](images/zaporizhzhia/) | [@yaroslav2901][alternate] · [@vkardin][intervals] |
| Івано-Франківська область | `ivano-frankivsk` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/ivano-frankivsk.json) · [PNG](images/ivano-frankivsk/) | [@yaroslav2901][alternate] · [@vkardin][intervals] |
| Київ | `kyiv` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/kyiv.json) · [PNG](images/kyiv/) | [@osinniy][copy] · [@AlexSoft132][import] |
| Київська область | `kyiv-region` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/kyiv-region.json) · [PNG](images/kyiv-region/) | [@osinniy][copy] · [@AlexSoft132][import] |
| Кіровоградська область | `kirovohrad` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/kirovohrad.json) · [PNG](images/kirovohrad/) | [@oldevnet][regional] · [@AlexSoft132][import] |
| Львівська область | `lviv` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/lviv.json) · [PNG](images/lviv/) | [@yaroslav2901][alternate] · [@vkardin][intervals] |
| Миколаївська область | `mykolaiv` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/mykolaiv.json) · [PNG](images/mykolaiv/) | [@AlexSoft132][import] · [@vkardin][intervals] |
| Одеська область | `odesa` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/odesa.json) · [PNG](images/odesa/) | [@osinniy][copy] · [@AlexSoft132][import] |
| Полтавська область | `poltava` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/poltava.json) · [PNG](images/poltava/) | [@yaroslav2901][alternate] · [@vkardin][intervals] |
| Рівненська область | `rivne` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/rivne.json) · [PNG](images/rivne/) | [@yaroslav2901][alternate] · [@vkardin][intervals] |
| Сумська область | `sumy` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/sumy.json) · [PNG](images/sumy/) | [@oldevnet][regional] · [@vkardin][intervals] |
| Тернопільська область | `ternopil` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/ternopil.json) · [PNG](images/ternopil/) | [@yaroslav2901][alternate] · [@vkardin][intervals] |
| Харківська область | `kharkiv` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/kharkiv.json) · [PNG](images/kharkiv/) | [@yaroslav2901][alternate] · [@vkardin][intervals] |
| Хмельницька область | `khmelnytskyi` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/khmelnytskyi.json) · [PNG](images/khmelnytskyi/) | [@yaroslav2901][alternate] · [@vkardin][intervals] |
| Черкаська область | `cherkasy` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/cherkasy.json) · [PNG](images/cherkasy/) | [@yaroslav2901][alternate] · [@vkardin][intervals] |
| Чернівецька область | `chernivtsi` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/chernivtsi.json) · [PNG](images/chernivtsi/) | [@oldevnet][regional] |
| Чернігівська область | `chernihiv` | [JSON](https://raw.githubusercontent.com/uapowerguardkit/outage-data-ua/main/data/chernihiv.json) · [PNG](images/chernihiv/) | [@yaroslav2901][alternate] · [@vkardin][intervals] |

## Як читати JSON

1. **Дата.** Ключі `fact.data` — початки опублікованих діб у секундах Unix. `fact.today` вказує на поточну добу розкладу. Звіряйте дату за `Europe/Kyiv`. Під час переходу на літній чи зимовий час між сусідніми півночами може бути 23 або 25 годин.
2. **Черга.** Для черги 2.1 виберіть ключ `GPV2.1`, для цілої черги 12 — `GPV12`. Доступні ключі є в `preset.sch_names`.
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
> Коли в одній годині поєднуються відключення й перемикання, `first` або `second` позначає півгодину планового відключення. Окремої позначки для перемикання в іншій половині цієї години немає.
>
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

Зображення зберігаються в [`images/<регіон>/`](images/). Номер черги `GPV2.1` у назві файлу перетворюється на `gpv-2-1`, а `GPV12` — на `gpv-12`. Варіанти із суфіксом `-diff` показують зміни розкладу. Якщо позначок немає, обидві версії однакові.

## Як працює система

**Джерело → регіональний плагін → JSON → рендерер → PNG**

[Регіональні плагіни](plugins/regions/) отримують і розбирають розклади. Спільний API формує JSON. [Рендерери](plugins/renderers/) читають його й створюють PNG за власними шаблонами. Додаткові шари, зокрема підсвічування змін, підключаються до вибраних шаблонів.

Зовнішній Cron запускає GitHub Actions. Система перевіряє зміни й повторно використовує готові зображення, якщо їхній вміст не змінився.

> [!TIP]
> **Один запуск — щонайбільше один коміт у `main`.** JSON, зображення й позначки змін для всіх готових регіонів публікуються разом. Якщо для регіону бракує потрібного PNG, весь його попередній набір залишається до наступної спроби. Навіть без змін розкладу оновлюється [стан регіонів](STATUS.md): час останнього успішного парсингу за Києвом, кількість наявних і оновлених PNG та помилки.
>
> Щоб під час кількох запитів отримати той самий набір, підставте SHA отриманого коміту замість `main` у всіх прямих посиланнях.

[Запуск і тести](CONTRIBUTING.md) · [Розробка плагінів](docs/plugins.md) · [Посібник для агентів](docs/llm-contributors.md) · [Ліцензія MIT](LICENSE) · [Умови використання даних](DISCLAIMER.md)

## Подяки

Дякуємо [всім контриб’юторам](https://github.com/uapowerguardkit/outage-data-ua/graphs/contributors) за допомогу в розвитку проєкту.

- [@ABovsh](https://github.com/ABovsh) — за [збереження повідомлень про екстрені відключення в JSON](https://github.com/uapowerguardkit/outage-data-ua/pull/16).
- [@kolyaraketa](https://github.com/kolyaraketa) — за [надійнішу публікацію JSON у разі збою перевірки PNG](https://github.com/uapowerguardkit/outage-data-ua/pull/35).
- [@vprokopovich](https://github.com/vprokopovich) — за [парсер розкладів Полтавщини](https://github.com/uapowerguardkit/outage-data-ua/pull/36).

## Дзеркала та інші набори даних

Для Києва, Київської, Дніпропетровської та Одеської областей доступні [резервна копія @osinniy][copy] і [дзеркало розкладів у проєкті @AlexSoft132][import]. У резервній копії відрізняється набір PNG, а в дзеркалі може відрізнятися вміст `preset`.

Для решти регіонів у таблиці є посилання на інші публічні набори. [@yaroslav2901][alternate], [@oldevnet][regional] і [@AlexSoft132][import] публікують погодинні дані, а [@vkardin][intervals] подає відключення у вигляді інтервалів.

Перед порівнянням звірте дату й час редакції, номер підчерги та позначення можливих відключень. Кілька проєктів можуть використовувати той самий розклад.

[copy]: https://github.com/osinniy/outage-data-ua-clean
[import]: https://github.com/AlexSoft132/outage-data
[alternate]: https://github.com/yaroslav2901/OE_OUTAGE_DATA
[regional]: https://github.com/oldevnet/eos_ua
[intervals]: https://github.com/vkardin/koly
