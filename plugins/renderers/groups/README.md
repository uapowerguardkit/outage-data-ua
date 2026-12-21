# Усі черги регіону

[Рендерер](render.js) будує по одній таблиці для кожної доби. [План](index.mjs) створює `gpv-all-today.png` і `gpv-all-tomorrow.png`, а [шар змін](../diff/) додає відповідні файли `-diff.png`.

За неповного розкладу таблиця `#matrix` включає також відомі з `preset.data` черги, для яких ще немає даних. Якщо на вибрану добу графіка немає взагалі, повідомлення містить саме цю дату.

```sh
node scripts/render_png.mjs --html plugins/renderers/groups/template.html \
  --json data/kyiv-region.json --day tomorrow --out outputs/groups-tomorrow.png
```

[Шаблон](template.html) · [Тести](../../../tests/render/schedules.test.mjs) · [Профіль супроводу](../../../.codex/agents/renderer_groups.toml)
