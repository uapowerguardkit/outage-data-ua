# Короткий графік черги

[Картка](template.html) містить дату, статус та інтервали відключень черги за `fact.today`. Для `GPV2.1` створюється `gpv-2-1-summary.png` без шару змін.

[Рендерер](render.js) об’єднує сусідні проміжки й відображає їх з точністю до пів години. Як і в попередньому форматі картки, до списку входять також півгодинні вікна `mfirst` і `msecond`. Статус `ON` вимагає повного графіка з усіма значеннями `yes`. Неповний або відсутній графік позначений знаком питання.

```sh
node scripts/render_png.mjs --html plugins/renderers/summary/template.html \
  --json data/kyiv-region.json --gpv GPV2.1 --out outputs/summary.png
```

[План генерації](index.mjs) · [Стилі](style.css) · [Тести](../../../tests/render/schedules.test.mjs) · [Профіль супроводу](../../../.codex/agents/renderer_summary.toml)
