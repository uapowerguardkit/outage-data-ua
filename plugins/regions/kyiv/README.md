# Київ (`kyiv`)

Для міста використовуйте `KYIV_SOURCE`. [Модуль](index.js) отримує сторінку через Playwright і передає знімок [спільному парсеру](../shared/embedded-parse.js). Для області є [окремий плагін](../kyiv-region/).

Перевірте [знімок після півночі](../../../tests/fixtures/kyiv-midnight.json). Для `GPV45.1` ключ у `preset.data` зберігається, хоча на дату `fact.today` графіка ще немає. У такому разі очікуйте попередження `No fact groups for today` та явну позначку про відсутність даних. Час `fact.update` може стосуватися попередньої доби.

## Локальна перевірка

Запускайте команди з кореня репозиторію. Профіль агента — [`region_kyiv`](../../../.codex/agents/region_kyiv.toml).

```sh
node --test --test-name-pattern='^region kyiv ' tests/regions.test.mjs
node --test tests/parser.test.mjs
```
