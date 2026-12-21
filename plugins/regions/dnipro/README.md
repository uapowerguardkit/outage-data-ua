# Дніпропетровська область (`dnipro`)

[Модуль](index.js) використовує `DNIPRO_SOURCE` і [спільний завантажувач Playwright](../shared/embedded.js). Перевіряйте повний номер черги в `fact.data`, `preset.data` та [плані зображень](../../renderers/shared.mjs).

Наприклад, для `GPV1002.1` план містить `gpv-1002-1.png` і `gpv-1002-1-diff.png`. Збережіть усі цифри та номер підчерги, щоб не змішати цей графік із `GPV2.1` чи `GPV1002.2`.

## Локальна перевірка

Запускайте команди з кореня репозиторію. Профіль агента — [`region_dnipro`](../../../.codex/agents/region_dnipro.toml).

```sh
node --test --test-name-pattern='^region dnipro ' tests/regions.test.mjs
node --test tests/render-plan.test.mjs
```
