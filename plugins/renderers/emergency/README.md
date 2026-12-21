# Добовий графік

[Шаблон](template.html) показує розклад черги на дату `fact.today` та наступну київську добу, якщо її опублікували. Для `GPV2.1` створює `gpv-2-1-emergency.png` і [варіант зі змінами](../diff/) `gpv-2-1-emergency-diff.png`.

Рядок за сьогодні залишається видимим, навіть якщо джерело ще не опублікувало дані. Після півночі перевірте, що в таблиці `#today` немає вчорашнього графіка під сьогоднішньою датою.

```sh
node scripts/render_png.mjs --html plugins/renderers/emergency/template.html \
  --json tests/fixtures/kyiv-midnight.json --gpv GPV45.1 --out outputs/emergency.png
```

[План генерації](index.mjs) · [Тести](../../../tests/render/schedules.test.mjs) · [Профіль супроводу](../../../.codex/agents/renderer_emergency.toml)
