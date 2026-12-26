const receivedTime = new Intl.DateTimeFormat('uk-UA', {
  timeZone: 'Europe/Kyiv', day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function updatedLabel(data) {
  const labels = [];
  const source = data.fact?.update?.trim() || (data.preset?.updateFact || data.preset?.update || '').trim();
  if (source) labels.push('Оновлення розкладу в джерелі: ' + source);
  const received = new Date(data.lastUpdated);
  if (data.lastUpdated && Number.isFinite(received.getTime())) {
    labels.push('Дані отримано: ' + receivedTime.format(received));
  }
  return labels.join(' · ');
}

export function groupLabel(preset, key) {
  const name = preset.sch_names?.[key] || key.replace(/^GPV/, 'Група ');
  return name.replace(/^Черга(?=\s|:|$)/u, 'Група');
}

export function renderHeader({ data, region, gpvKey, theme }, { allGroups = false } = {}) {
  document.body.classList.toggle('theme-dark', theme === 'dark');
  const heading = document.querySelector('.container > h1');
  if (region) {
    const suffix = heading.textContent.endsWith(':') ? ':' : '';
    heading.textContent = heading.textContent.replace(/:$/, '') + ' (' + region + ')' + suffix;
  }
  if (!allGroups && gpvKey) {
    const badge = document.createElement('span');
    badge.className = 'group-badge';
    const name = groupLabel(data.preset, gpvKey);
    badge.textContent = name.replace(/^Група(?=\s|:|$)\s*:?\s*/u, 'Група: ');
    heading.append(badge);
  }

  document.getElementById('lastUpdated').textContent = updatedLabel(data);
}
