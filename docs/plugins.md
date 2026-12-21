# Плагіни регіонів і зображень

Завантаження, парсинг і рендер можна перевіряти окремо. Знімок `outputs/<id>.html` зв’язує завантажувач із парсером. Готовий `data/<id>.json` зв’язує парсер із рендером. Плагін зображень працює з цим JSON незалежно від способу отримання даних.

[Посібник для LLM](llm-contributors.md) містить приклади завдань для агентів, заготовки модулів і перевірку в тимчасовому каталозі.

## Публікація регіонів

Зовнішній Cron запускає [`scheduled.yml`](../.github/workflows/scheduled.yml) через подію `workflow_dispatch`. Цей самий запуск доступний вручну. Параметр `region` обмежує обробку одним регіоном. Параметр `force_render` примусово оновлює зображення для вибраних регіонів.

Завантаження та парсинг відбуваються в одному завданні на регіон. Початковий HTML залишається на виконавці. Після успішної обробки з `--strict` між завданнями передається тільки підготовлений JSON. Планувальник читає кандидатів із `CANDIDATE_DATA_DIR` та порівнює їх зі знімком репозиторію на початку запуску.

Під час рендеру GitHub Actions встановлює системний `pngquant` із репозиторію Ubuntu. [Стиснення](../scripts/compress-images.sh) виконується лише для заново створених PNG. Якщо компресор не може зменшити розмір або втримати задану якість, лишається оригінал. За іншої помилки весь регіон пропускається до наступної спроби.

У гілці `main` за один запуск GitHub Actions створює **щонайбільше один коміт**. В інших гілках workflow показує статистику підготовлених змін без публікації. Весь комплект файлів регіону має відповідати одній версії розкладу.

| Файл | Що містить |
| --- | --- |
| `data/<id>.json` | Розклад, повідомлення та метадані |
| `data/schedule-diffs/<id>.json` | Збережені позначки змін, якщо вони є |
| `images/<id>/render-state.json` | Стан рендера для цього розкладу й підсвічування |
| `images/<id>/*.png` | Усі файли з плану, включно з придатними для повторного використання |

Якщо для п’яти з шести регіонів зміни готові, а шостий не вдалося завантажити, розібрати чи відрендерити, один коміт об’єднає зміни п’яти. Усі опубліковані файли шостого регіону, включно з JSON і позначками змін, залишаться без змін. Наступний запуск повторить спробу від останньої успішної публікації цього регіону.

[Порівняння знімків](../scripts/lib/snapshot.js) ігнорує зміни лише в `lastUpdated`, `lastUpdateStatus`, `meta.contentHash`, `meta.attentionHash` та порядку ключів об’єкта. Зміна тексту повідомлення, дати, часу оновлення в джерелі або стану черги істотна. Якщо зміст збігається й усі результати актуальні, повторний запит обходиться без рендеру й коміту. У цьому випадку зберігаються попередні байти JSON разом із часом отримання, який показують таблиці. Після примусового рендеру однакові файли також не створюють порожнього коміту.

[Планувальник](../scripts/plan-render.js) розділяє регіони для рендеру (`regions`) та для публікації (`updates`). Якщо змінено лише повідомлення, а всі видимі дані шаблонів, зокрема час у заголовках, збігаються, достатньо оновити JSON. На етапі `--apply` перед заміною файлів регіону перевіряються стан рендера та отримані зображення.

## Як додати регіон

1. Створіть `plugins/regions/<id>/index.js`. Кожен регіон має власний модуль. Почніть ID з малої латинської літери. Використовуйте малі латинські літери й цифри, відокремлюйте слова дефісами. Уникайте зарезервованих `github` і `github-` на початку ID. [Київ](../plugins/regions/kyiv/), Київщина, Дніпропетровщина й Одещина використовують спільні функції [завантаження та розбору вбудованих даних](../plugins/regions/shared/embedded.js).
2. Підключіть модуль статичним імпортом у [реєстрі регіонів](../scripts/lib/regions.js), наприклад `import kyiv from '../../plugins/regions/kyiv/index.js'`, і додайте його до масиву `plugins`. Для сумісності CLI обробляє незареєстровані ID спільним модулем вбудованих даних. Тому [в тесті](../tests/regions.test.js) звірте `getRegion(id)` з імпортованим об’єктом плагіна.
3. У файлі `README.md` поряд з `index.js` опишіть особливості джерела, назву секрету та локальну перевірку. Додайте знеособлений приклад відповіді, тести й [профіль агента](#агент-для-супроводу-регіону). Передайте супровіднику [назву секрету](#джерела-та-секрети).

У [`package.json`](../package.json) задано `"type": "module"`. Для скриптів, плагінів, браузерного коду й тестів діє одна конвенція. Використовуйте ES-модулі та назви файлів у `kebab-case` із розширенням `.js`. У локальних імпортах указуйте повну назву файлу, включно з `index.js`. CI будує матрицю регіонів до `npm ci`. У реєстрі та його статичних залежностях імпортуйте лише локальні модулі й вбудовані модулі Node.js. Пакет для окремого джерела завантажуйте в асинхронній функції, як у [завантажувачі Черкащини](../plugins/regions/cherkasy/source.js).

Коли формат збігається, достатньо такого `index.js`, як у Києва.

```js
import embedded from '../shared/embedded.js';

export default { id: 'kyiv', ...embedded };
```

Якщо відрізняється тільки парсинг, додайте `import parse from './parse.js'` і поле `parse` після `...embedded`. Для окремого формату експортуйте обидві функції за замовчуванням із сусідніх файлів і зберіть їх в `index.js`.

```js
import fetch from './fetch.js';
import parse from './parse.js';

export default { id: 'lviv', affiliation: 'Львівська область', fetch, parse };
```

### Джерела та секрети

[Workflow](../.github/workflows/scheduled.yml) автоматично визначає **назви** секретів за ID регіону. Літери стають великими, дефіси замінюються підкресленнями, до префікса додається `_SOURCE`. Значення супровідник задає вручну в GitHub Actions Secrets. Щоб додати регіон, достатньо зареєструвати плагін і налаштувати його секрет без змін у YAML.

| ID та інструкції плагіна | Секрет GitHub і локальна змінна |
| --- | --- |
| [`kyiv`](../plugins/regions/kyiv/README.md) | `KYIV_SOURCE` |
| [`kyiv-region`](../plugins/regions/kyiv-region/README.md) | `KYIV_REGION_SOURCE` |
| [`odesa`](../plugins/regions/odesa/README.md) | `ODESA_SOURCE` |
| [`dnipro`](../plugins/regions/dnipro/README.md) | `DNIPRO_SOURCE` |
| [`poltava`](../plugins/regions/poltava/README.md) | `POLTAVA_SOURCE` |
| [`cherkasy`](../plugins/regions/cherkasy/README.md) | `CHERKASY_SOURCE` |
| [`rivne`](../plugins/regions/rivne/README.md) | `RIVNE_SOURCE` |
| [`zhytomyr`](../plugins/regions/zhytomyr/README.md) | `ZHYTOMYR_SOURCE` |
| [`khmelnytskyi`](../plugins/regions/khmelnytskyi/README.md) | `KHMELNYTSKYI_SOURCE` |
| [`lviv`](../plugins/regions/lviv/README.md) | `LVIV_SOURCE` |
| [`zaporizhzhia`](../plugins/regions/zaporizhzhia/README.md) | `ZAPORIZHZHIA_SOURCE` |
| [`ivano-frankivsk`](../plugins/regions/ivano-frankivsk/README.md) | `IVANO_FRANKIVSK_SOURCE` |
| [`kharkiv`](../plugins/regions/kharkiv/README.md) | `KHARKIV_SOURCE` |
| [`kirovohrad`](../plugins/regions/kirovohrad/README.md) | `KIROVOHRAD_SOURCE` |
| [`mykolaiv`](../plugins/regions/mykolaiv/README.md) | `MYKOLAIV_SOURCE` |
| [`volyn`](../plugins/regions/volyn/README.md) | `VOLYN_SOURCE` |
| [`zakarpattia`](../plugins/regions/zakarpattia/README.md) | `ZAKARPATTIA_SOURCE` |
| [`sumy`](../plugins/regions/sumy/README.md) | `SUMY_SOURCE` |

За наявності окремого секрету він має пріоритет. Інакше використовується значення за початковим ID з `REGION_SOURCES_JSON`. Якщо обидва значення відсутні, завантаження для регіону пропускається. Для плагінів із підтримкою проксі можна додати `<PREFIX>_PROXY_URL`, зокрема `POLTAVA_PROXY_URL` для Полтавщини.

Команда `node scripts/list-regions.js --matrix` показує імена ключів і параметри регіонів без значень секретів. Під час виклику [регіонального workflow](../.github/workflows/fetch-region.yml) GitHub обирає адресу за `matrix.sourceKey` або один запис зі старої мапи. Виконавець отримує тільки вибране джерело, дозволене проксі та, за наявності, фільтр публікації. Крок завантаження використовує `REGION_SOURCE` і `REGION_PROXY_URL`. Завантажувач очищує змінні перед запуском браузера. Усі завдання перевіряють ревізію гілки проти SHA, записаного під час створення матриці. Якщо гілка змінилася, запуск не може опублікувати змішаний знімок.

Локально використовуйте ті самі назви з таблиці. Команда `node scripts/list-regions.js` без прапорця показує ID налаштованих регіонів. Наприклад, якщо `CHERKASY_SOURCE` уже задано в середовищі, команда `npm run fetch -- cherkasy` виконає мережевий запит і збереже знімок у `outputs/cherkasy.html`. Для тестів використовуйте локальні знімки.

### HTTP-запити та дозвіл на проксі

Плагін отримує [`request`](../scripts/lib/regional-http.js) від ядра. Перший аргумент — шлях відносно налаштованої адреси регіону або повна адреса з тим самим протоколом, хостом і портом. Результат містить `status` і рядок `body`. Для зображення задайте `encoding: 'base64'`.

```js
const index = await request('/index');
const day = await request('/schedule', {
  route: 'proxy', method: 'POST', form: { day: 'today' }, timeoutMs: 12_000,
});
```

| Маршрут | Налаштування | Що відбудеться |
| --- | --- | --- |
| `direct` або не вказано | Будь-які | Прямий запит |
| `proxy` | Немає `usesProxy: true` або дозволу супровідника | Прямий запит без доступу до проксі |
| `proxy` | Є підтримка, дозвіл і секрет | Запит через окремий клієнт регіону |
| `proxy` | Дозволено, але секрет відсутній чи проксі не працює | Помилка без переходу на прямий маршрут |

Супровідник надає дозвіл через змінну репозиторію `<PREFIX>_PROXY_ENABLED=true` у GitHub Actions Variables. Адресу з обліковими даними зберігайте окремо у секреті `<PREFIX>_PROXY_URL`. Щоб відкликати дозвіл, видаліть змінну або задайте `false`. Локально ядро читає однойменні змінні оточення. За замовчуванням дозвіл вимкнений.

Житомирщина та Запорізька область використовують наявний секрет `POLTAVA_PROXY_URL` з окремими дозволами `ZHYTOMYR_PROXY_ENABLED` і `ZAPORIZHZHIA_PROXY_ENABLED`. Прапорець Полтавщини діє лише для Полтавщини. Для кожної зі спільних сторінок [політика ядра](../scripts/lib/region-config.js) дозволяє один GET за запуск на точну адресу з регіонального секрету. Зміни шляху чи параметрів, додаткові заголовки та повторні спроби через цей маршрут заборонено.

Клієнт підтримує GET і POST, обмежує таймаут 60 секундами та відхиляє перевизначення хоста й авторизації проксі. Переадресації вимкнено. За один запуск регіону доступно до 16 запитів через проксі разом із повторними спробами. Код плагіна отримує функцію запиту без облікових даних. Це обмеження штатного API. Зміни виконуваного коду та workflow потребують рев’ю перед запуском із секретами.

У режимі `--strict` парсер перевіряє публічні поля й відхиляє зовнішні адреси. За потреби супровідник може задати додаткові фрази в секреті `RESTRICTED_SOURCE_TERMS` через кому чи з нового рядка. Не перераховуйте значення в репозиторії або звітах.

### Агент для супроводу регіону

Оберіть регіональних агентів із [переліку ролей](../AGENTS.md). Викликайте їх на запит у Codex, наприклад «Залучи `region_kyiv` і `region_kyiv_region`, щоб незалежно перевірити місто й область». Спільні правки доручіть одному виконавцю. Для окремої перевірки Києва пробіл після ID відсікає тести області.

```sh
node --test --test-name-pattern='^region kyiv ' tests/regions.test.js
```

Для нового регіону додайте тест із назвою `region <id> …` та профіль у [`.codex/agents/`](../.codex/agents/) за [правилами Codex](https://learn.chatgpt.com/docs/agent-configuration/subagents#custom-agents). У назві `region_<id>.toml` замініть дефіси ID на підкреслення. Поле `name` має збігатися з іменем файла без розширення. У `description` вкажіть спеціалізацію, у `developer_instructions` — межі роботи, особливості джерела й команду перевірки. Модель і дозволи успадковуються від сесії.

### Завантаження

Плагін надає асинхронну функцію `fetch({ url, region, context, request, minBytes })`. За одну спробу вона повертає `{ html, ok, reason? }`. Поле `html` містить рядок зі знімком, який можна повторно розібрати без мережі. Для кількох запитів збережіть відповіді разом із датами й HTTP-статусами, як у [плагіні Полтавщини](../plugins/regions/poltava/). За невалідної відповіді поверніть `ok: false` і коротку причину без адрес чи секретів. Ядро організовує повторні спроби й запис знімка.

Для одного документа використовуйте [pageRegion](../plugins/regions/shared/page.js). Для тексту параметр `encoding` запиту приймає `utf-8` (типово) або `windows-1251`. Плагін із кількома запитами на спробу може обмежити їх повторення через `maxFetchAttempts`. Це значення лише зменшує загальну кількість спроб. Для HTML доступні `schedule.parseDocument`, `schedule.DomUtils`, `schedule.tableRows(table)` і `schedule.textFromHtml`.

За потреби вкажіть у `index.js` додаткові параметри.

- `browser: true` надає контекст Playwright. Закривайте створену сторінку в `finally`. Спільний браузер закриває ядро.
- `usesProxy: true` декларує підтримку проксі. Доступ вмикає окремо супровідник.
- `singleAttemptInBatch: true` обмежує завантаження однією спробою в загальному запуску.
- `skipInitialError: true` дозволяє пропустити створення JSON, якщо перша спроба розбору завершилася помилкою.

### Розклади в PNG

Отримуйте зображення тим самим клієнтом, що й перелік публікацій. У локальному знімку збережіть рядок `body` та потрібні для звірки дату й час редакції. Усі перевірки мають працювати повторно без мережі.

```js
const { status, body } = await request(path, { encoding: 'base64' });
if (status !== 200 || !body) throw new Error('Missing schedule image');
// У parse(snapshot, schedule) після вибору відомого макета
const { data, width, height } = schedule.decodePng(body, expectedWidth, expectedHeight);
```

[Декодер](../scripts/lib/png.js) приймає до 5 МіБ на зображення та до 8 млн пікселів. Підтримано непрозорі 8-бітні RGB і RGBA без черезрядкового сканування чи додаткових блоків. Результат містить буфер RGBA. Розміри передавайте з перевіреного переліку макетів конкретного плагіна.

Перевірте збіг фактичної дати з написом у файлі, номери й порядок підчерг, межі годин і всі значення. За неоднозначності відхиліть відповідну дату. Лише підтверджені стани передавайте через `schedule.fromHalfHours`. Вхідні зображення, їхні адреси, метадані та оригінальні тексти не повинні потрапляти в логи, опублікований JSON чи артефакти Actions. Зображення для споживачів створюють звичайні рендерери з цього JSON.

### Черкащина в тестовій гілці

Реєстрація модуля сама по собі не вмикає публікацію. У тестовій гілці зберігайте JSON і PNG в тимчасовому каталозі. Вимоги до списку новин, порядку редакцій та меж дії оновлень наведено в [інструкції плагіна](../plugins/regions/cherkasy/README.md).

### Парсинг і API даних

`parse.js` експортує синхронну функцію `parse(html, schedule)`. Вона розбирає знімок, перевіряє специфічні для регіону умови й повертає результат [API даних](../scripts/lib/schedule.js). Нижче приклад для знімка, що містить JSON із датою та словником черг.

```js
export default function parse(html, schedule) {
  const { date, queues, update, message } = JSON.parse(html);
  return schedule.fromHalfHours({
    today: date,
    days: { [date]: queues },
    update,
    attention: message,
  });
}
```

- `today` і ключі `days` — дати `YYYY-MM-DD` за часом `Europe/Kyiv`. У кожному дні передайте словник черг, наприклад `{ '1.1': Array(48).fill('on') }` для підтвердженого постачання весь день. Від півночі кожні 30 хвилин записуйте один стан із `on`, `off`, `maybe`. Ядро додає префікс `GPV`, формує години й залишає тижневий розклад порожнім.
- Для переліку відключень використовуйте `schedule.outageSlots([['08:00', '10:30']])`. Метод повертає 48 півгодинних станів. У прикладі п’ять інтервалів із 08:00 до 10:30 матимуть стан `off`, решта — `on`. Межі мають припадати на цілу годину чи півгодину. Кінець доби позначайте `24:00`. Передавайте `[]` лише для підтвердженого дня без відключень. Якщо розклад відсутній, не підставляйте порожній список.
- `update` — час оновлення джерела, `attention` — звичайний текст повідомлення. Коли цих значень немає, залиште їх `null` або пропустіть.
- Якщо завтра ще немає публікації, пропустіть дату. Якщо завтрашній розклад не вдалося прочитати, додайте дату до `failedDays` для відновлення з попереднього JSON. Не додавайте ту саму дату до `days`.
- За помилки читання обов’язкового розкладу киньте `Error`. Окремий запуск парсера збереже попередній розклад і відзначить помилку в `lastUpdateStatus` вихідного файлу. Під час [публікації](#публікація-регіонів) цей діагностичний запис залишиться поза комітом. Якщо попереднього JSON ще немає, [`emptySchedule(regionId)`](../scripts/parse-fact.js) створює початковий об’єкт. Прапорець `skipInitialError` дозволяє пропустити цей запис за помилки парсингу.
- Джерела з готовими об’єктами використовують `schedule.fromEmbedded({ fact, preset, rawFact, rawPreset, attention })`. Передавайте оригінальні рядки об’єктів для сумісності `contentHash`, включно з пробілами. Для читання літералів JSON і JSON5 без виконання коду зі сторінки використовуйте `schedule.parseLiteral(text)`.

## Як додати шаблон зображення

Створіть каталог `plugins/renderers/<id>/`. Зберігайте в ньому план `index.js`, розмітку `template.html`, локальні стилі, скрипти й `README.md`. Опишіть у ньому назви файлів, поведінку без даних та перевірки. Імпортуйте плагін у [реєстр рендерів](../plugins/renderers/index.js) і додайте до списку `renderersFor(data)`. [Спільний план](../scripts/lib/render-plan.js) визначає перелік PNG для генерації, перевірки кешу й публікації.

| Плагін | Результат для `GPV2.1` або всіх черг | Парні `-diff.png` |
| --- | --- | --- |
| [`full`](../plugins/renderers/full/) | `gpv-2-1.png` | Так |
| [`emergency`](../plugins/renderers/emergency/) | `gpv-2-1-emergency.png` | Так |
| [`week`](../plugins/renderers/week/) | `gpv-2-1-week.png` | Ні |
| [`summary`](../plugins/renderers/summary/) | `gpv-2-1-summary.png` | Ні |
| [`groups`](../plugins/renderers/groups/) | `gpv-all-today.png`, `gpv-all-tomorrow.png` | Так |
| [`bubbles`](../plugins/renderers/bubbles/) | `gpv-2-1-bubbles.png`, `gpv-2-1-bubbles-tomorrow.png` | Ні |

### План і шаблон

Для зображень окремих черг використовуйте [`groupRenderer`](../plugins/renderers/shared.js). Він перебирає ключі `GPV` у `preset.data` і бере `template.html` із каталогу за ID. Для прикладу створіть `plugins/renderers/compact/index.js`.

```js
import { dayInputs, groupRenderer } from '../shared.js';

export const compact = groupRenderer({ id: 'compact', inputs: dayInputs });
```

Для `GPV2.1` план міститиме `gpv-2-1-compact.png`. Параметр `suffix` змінює стандартне закінчення `-compact`, а `includeTomorrow: true` додає файл `gpv-2-1-compact-tomorrow.png` із `dayArg: 'tomorrow'`, як у [`bubbles`](../plugins/renderers/bubbles/index.js).

Для власного плану експортуйте об’єкт із `id` та методом `plan(data)`, як у [`groups`](../plugins/renderers/groups/index.js). Метод повертає масив завдань. У кожному задайте `htmlPath: templatePath(id)` для абсолютного шляху до HTML у проєкті й унікальну назву `file` без каталогу. Використовуйте малі латинські літери, цифри, дефіси й розширення `.png`. За потреби передайте `gpvKey`, `dayArg`, `containerSelector` і `readySelectors`.

### Дані в браузері та готовність

Завантажуйте скрипти через `<script type="module">` або `<script type="module" src="./render.js"></script>`. Ось мінімальний `compact/template.html`, що показує номер черги й повноту даних.

```html
<!doctype html>
<html lang="uk">
<meta charset="utf-8">
<title>Дані черги</title>
<main class="container" data-schedule-root></main>
<script type="module">
  import { loadDay } from '../shared/schedule.js';

  const { group, hours, status } = await loadDay();
  const known = hours.filter(state => state !== 'unknown').length;
  const card = document.querySelector('[data-schedule-root]');
  const label = status === 'missing' ? 'Дані розкладу відсутні' : `Відомо годин: ${known}/24`;
  card.textContent = `Черга ${group} · ${label}`;
  card.dataset.scheduleReady = 'true';
</script>
</html>
```

[Спільний модуль даних](../plugins/renderers/shared/schedule.js) надає дві асинхронні функції.

- `loadSchedule()` повертає `{ data, gpvKey, day, region, theme }`. Ядро передає JSON через `window.__SCHEDULE__`, а вибрану чергу через `window.__GPV_KEY__`. Параметри URL задають `theme` і `day`. Для попереднього перегляду через локальний HTTP-сервер без цих глобальних змінних можна задати `?region=kyiv&gpv=GPV45.1&day=tomorrow`.
- `loadDay()` повертає `{ region, group, epoch, hours, theme, status }` для однієї черги. `theme` береться з параметра URL. Завтра визначається за наступною календарною датою в `Europe/Kyiv`. Масив `hours` містить 24 стани від 00:00 до 23:00. Пропущена, повторена чи некоректна година має стан `unknown`.

Коли для вибраної дати й черги розклад відсутній або порожній, `status` дорівнює `missing`. Якщо записи є, але хоча б одна година невідома, це `partial`. Усі 24 відомі стани дають `complete`. Такий розклад може містити можливі відключення. Відсутність самого `preset` спричиняє помилку завантаження.

У [спільному каталозі](../plugins/renderers/shared/) зберігаються [таблиці](../plugins/renderers/shared/tables.js), [заголовки](../plugins/renderers/shared/header.js), [стилі](../plugins/renderers/shared/schedule-shared.css) та [піктограми](../plugins/renderers/shared/icons/). Специфічну для `groups`, `summary` й `bubbles` логіку містить `render.js` у відповідному каталозі.

За замовчуванням [рендер](../scripts/lib/renderer.js) знімає `.container` і чекає на `data-schedule-ready="true"` для кожного знайденого селектора з `#matrix`, `#today`, `.summary-card`, `[data-schedule-root]`. Потрібен принаймні один збіг. Виставляйте атрибут після побудови вмісту, зокрема й повідомлення про відсутність розкладу. Для `bubbles` явний селектор `#bubbles` у плані й стандартний `[data-schedule-root]` в одиночному CLI позначають той самий елемент.

### Коли оновлювати PNG

Кожне завдання у [плані](../scripts/lib/render-plan.js) отримує функцію `renderer.inputs(data, job, diff)`, а його варіант — `overlay.inputs(data, job, diff)`. Ці чисті функції повертають значення, від яких залежить вигляд конкретного PNG. [`changedJobs`](../scripts/lib/render-changes.js) порівнює їх із відповідними значеннями з останньої публікації, включно з вкладеними полями. Якщо планувальник відбирає файли для оновлення, то за відсутності `inputs` він завжди включає відповідний PNG.

Якщо немає попереднього розкладу або не вдалося підтвердити відповідність опублікованих PNG його хешам, потрібне повне оновлення. За узгодженого [стану рендера](../scripts/lib/render-state.js) відновіть відсутні та порожні файли й оновіть лише ті, на які вплинули зміни.

- Для `bubbles` і наведеного вище `compact` використовуйте `dayInputs` зі спільного модуля. Він вибирає дані конкретної черги й дати. Зміна лише на завтра не потребує нової картки на сьогодні.
- Якщо шаблон показує час оновлення чи отримання даних у заголовку, врахуйте його в `inputs`. Той самий час може бути видимим у багатьох таблицях регіону.
- Зміна базового зображення оновлює його варіанти. Коли змінився лише шар, достатньо оновити відповідний варіант. Якщо всі залежності збігаються, залиште наявний PNG без змін.
- Для змін HTML, стилів чи скриптів без зміни даних і назв файлів використовуйте `force_render: true` під час запуску workflow. Перевірка повноти комплекту для кожного регіону діє й у цьому режимі.

### Підсвічування змін

Окремий [плагін `diff`](../plugins/renderers/diff/index.js) додає варіанти з підсвічуванням до вибраних шаблонів. Задайте їхні ID у `overlaysFor(data)` у реєстрі. Базові завдання описують лише звичайні PNG. За наявності змін плагін передає їх у `window.__SCHEDULE_DIFF__` і додає `diff=1` до URL варіанта.

```js
export function overlaysFor(data) {
  return [diff({ targets: ['full', 'emergency', 'groups'] })];
}
```

Плагін повертає об’єкт із `id`, `targets`, функцією `inputs` для відбору залежностей та методом `variant(job)`, який задає назву парного файла й параметри відображення. Коли для вибраної черги й дати немає змін, `-diff.png` збігається зі звичайним PNG.

Функція [`renderTable`](../plugins/renderers/shared/tables.js) підключає підсвічування для рядків із датами. Якщо будуєте таблицю самостійно, викликайте `window.ScheduleOverlay?.cell(td, { epoch, group, start })` для кожної відомої комірки й `window.ScheduleOverlay?.legend(table)` після побудови таблиці. Тут `epoch` — початок доби в секундах Unix, `group` — ключ черги, а `start` — хвилини від півночі. Позначки й стилі належать плагіну `diff` у файлах `draw.js` та `draw.css`.

Перевірте конфігурацію без запису файлів. Наприклад, `renderPlan(data, renderersFor(data), [])` планує лише базові PNG, а `renderPlan(data, renderersFor(data), [diff({ targets: ['groups'] })])` додає парні файли лише до матриць. Для перевірки плану запустіть `node --test tests/render-plan.test.js tests/render-state.test.js`.

### Агент для супроводу шаблону

Для кожного нового шаблону чи додаткового шару додайте окремий профіль `.codex/agents/renderer_<id>.toml` і запис у [переліку агентів](../AGENTS.md). Замініть дефіси ідентифікатора на підкреслення. Для наведеного вище прикладу це був би `renderer_compact.toml` із `name = "renderer_compact"`.

За зразком [`renderer_week`](../.codex/agents/renderer_week.toml) вкажіть у `description` призначення шаблону, а в `developer_instructions` — його каталог, назви PNG, варіанти підсвічування, селектори готовності й поведінку без даних. Додайте команди перевірки плану та шаблонів і поясніть, за яких змін знадобиться `force_render`. Для додаткового шару опишіть вибір цільових шаблонів і поведінку парних файлів, як у [`renderer_diff`](../.codex/agents/renderer_diff.toml). Профіль викликають за потреби, наприклад «Залучи `renderer_week`, щоб перевірити тижневий шаблон без даних».

## Локальна перевірка без публікації

Ці тести перевіряють порівняння знімків, вибір PNG та публікацію частини регіонів. [Тест публікації](../tests/atomic-publication.test.js) створює тимчасовий локальний Git-репозиторій та пошкоджує один PNG після рендеру.

```sh
node --test tests/snapshot.test.js tests/render-changes.test.js tests/atomic-publication.test.js
```

Після [встановлення залежностей](../CONTRIBUTING.md) виконайте з кореня репозиторію. У прикладі парсер читає тестовий знімок з відсутнім розкладом після півночі, рендер створює один PNG.

```sh
work="$(mktemp -d)"
node --input-type=module -e 'import { readFile } from "node:fs/promises";
  const { fact, preset } = JSON.parse(await readFile("tests/fixtures/kyiv-midnight.json", "utf8"));
  console.log("DisconSchedule.fact = " + JSON.stringify(fact) +
    "; DisconSchedule.preset = " + JSON.stringify(preset) + ";")' > "$work/source.html"
node scripts/parse-fact.js --region kyiv --in "$work/source.html" --out "$work/kyiv.json" --pretty
node scripts/render-png.js --json "$work/kyiv.json" --gpv GPV45.1 --out "$work/check.png"
```

Для цього прикладу очікується попередження `No fact groups for today`. Перевірте `lastUpdateStatus` і вміст файлів, оскільки помилки розбору теж можуть завершуватися з кодом процесу 0. Для всього набору PNG з наявного `data/kyiv.json` використовуйте `npm run render -- --region kyiv --output-dir "$work/images"`.

[Результати локальної перевірки MVP](mvp-benchmarks.md)
