# Повний графік

[Шаблон](template.html) поєднує добовий графік із `fact` і тижневий із `preset` для однієї черги. Наприклад, `GPV2.1` дає `gpv-2-1.png` і `gpv-2-1-diff.png`. [Підсвічування](../diff/) стосується тільки датованих рядків.

[Спільні таблиці](../shared/tables.mjs) мають завершити відображення і `#today`, і `#matrix`. Перевірте відсутність даних на одну з дат і порожній тиждень окремо.

```sh
node scripts/render_png.mjs --html plugins/renderers/full/template.html \
  --json data/kyiv-region.json --gpv GPV2.1 --out outputs/full.png
```

[План генерації](index.mjs) · [Тести](../../../tests/render/schedules.test.mjs) · [Профіль супроводу](../../../.codex/agents/renderer_full.toml)
