# Київська область (`kyiv-region`)

[Модуль області](index.js) використовує `KYIV_REGION_SOURCE` і [спільний завантажувач Playwright](../shared/embedded.js). Перевіряйте `data/kyiv-region.json` та `images/kyiv-region/` окремо від [Києва](../kyiv/).

Для повідомлення про екстрені відключення [парсер](../shared/embedded-parse.js) зберігає текст блока `.m-attention__text` у `attention.text` без HTML, з переносами між абзацами. Якщо змінився лише цей текст, змінюється `meta.attentionHash`, а `meta.contentHash` графіка зберігається. Без повідомлення очікуйте `attention: null`.

## Локальна перевірка

Запускайте команди з кореня репозиторію. Профіль агента — [`region_kyiv_region`](../../../.codex/agents/region_kyiv_region.toml).

```sh
node --test --test-name-pattern='^region kyiv-region ' tests/regions.test.mjs
node --test tests/parser.test.mjs
```
