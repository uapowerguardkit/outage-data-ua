# Тижневий графік

[Шаблон](template.html) читає `preset.data` вибраної черги та показує сім днів у таблиці `#matrix`. Поточний день визначається за датою `fact.today` у часовому поясі `Europe/Kyiv`.

Для `GPV2.1` створюється `gpv-2-1-week.png` без підсвічування змін. Якщо для дня немає годин, замість порожніх клітинок відображається повідомлення про відсутність даних. Це можна перевірити на тижні без розкладу.

```sh
node scripts/render_png.mjs --html plugins/renderers/week/template.html \
  --json data/poltava.json --gpv GPV2.1 --out outputs/week.png
```

[План генерації](index.mjs) · [Тести](../../../tests/render/schedules.test.mjs) · [Профіль супроводу](../../../.codex/agents/renderer_week.toml)
