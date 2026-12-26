# Повний розклад

[Шаблон](template.html) поєднує добовий розклад із `fact` і тижневий із `preset` для однієї черги. Наприклад, `GPV2.1` дає `gpv-2-1.png` і `gpv-2-1-diff.png`. [Підсвічування](../diff/) стосується тільки датованих рядків.

[Спільні таблиці](../shared/tables.js) мають завершити відображення і `#today`, і `#matrix`. Перевірте відсутність даних на одну з дат і порожній тиждень окремо.

```sh
node scripts/render-png.js --html plugins/renderers/full/template.html \
  --json data/kyiv-region.json --gpv GPV2.1 --out outputs/full.png
```

[План генерації](index.js) · [Тести](../../../tests/render/schedules.test.js) · [Профіль супроводу](../../../.codex/agents/renderer_full.toml)
