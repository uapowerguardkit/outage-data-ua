# Короткий розклад черги

[Картка](template.html) містить дату, статус та інтервали відключень черги за `fact.today`. Для `GPV2.1` створюється `gpv-2-1-summary.png` без шару змін.

[Рендерер](render.js) показує заплановані відключення (`no`, `first`, `second`) і можливі відключення (`maybe`, `mfirst`, `msecond`) окремими списками. Усередині кожного списку сусідні проміжки об’єднуються з точністю до пів години. Якщо є лише можливі відключення, картка показує їх із жовтою позначкою `?`.

Статус `ON` вимагає повного розкладу з усіма 24 значеннями `yes`. Для неповного або відсутнього розкладу картка показує відповідне повідомлення та сіру позначку `?`.

```sh
node scripts/render-png.js --html plugins/renderers/summary/template.html \
  --json data/kyiv-region.json --gpv GPV2.1 --out outputs/summary.png
```

[План генерації](index.js) · [Стилі](style.css) · [Тести](../../../tests/render/schedules.test.js) · [Профіль супроводу](../../../.codex/agents/renderer_summary.toml)
