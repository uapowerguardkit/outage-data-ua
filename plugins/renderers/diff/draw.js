(() => {
  const diffDate = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const diffLabels = {
    added: { symbol: '+', text: 'Додано відключення' },
    removed: { symbol: '−', text: 'Відключення скасовано' },
  };

  // Cache the Kyiv date once per day, even when the matrix has many rows.
  const dates = new Map();

  function cell(td, { epoch, group, start }) {
    if (epoch == null || !window.__SCHEDULE_DIFF__) return;
    if (!dates.has(epoch)) dates.set(epoch, diffDate.format(new Date(epoch * 1000)));
    const changes = window.__SCHEDULE_DIFF__[dates.get(epoch)]?.[group];
    if (!changes) return;
    const first = changes[start];
    const second = changes[start + 30];
    const halves = first && first === second ? [['whole', first]] : [['first', first], ['second', second]];
    for (const [half, change] of halves) {
      if (!change) continue;
      const mark = document.createElement('span');
      mark.className = `schedule-change change-${change}`;
      mark.dataset.half = half;
      mark.textContent = diffLabels[change].symbol;
      mark.setAttribute('aria-hidden', 'true');
      td.appendChild(mark);
      const time = half === 'first' ? ' (перші 30 хв)' : half === 'second' ? ' (другі 30 хв)' : '';
      td.title += ` · ${diffLabels[change].text}${time}`;
      td.setAttribute('aria-label', td.title);
    }
  }

  function legend(table) {
    const container = document.querySelector('.legend');
    if (!container) return;
    container.querySelectorAll('.legend-schedule-change').forEach(item => item.remove());
    if (!table.querySelector('.schedule-change')) return;

    for (const [change, { symbol, text }] of Object.entries(diffLabels)) {
      const item = document.createElement('div');
      item.className = 'legend-item legend-schedule-change';
      const box = document.createElement('span');
      box.className = `legend-box change-${change}`;
      box.textContent = symbol;
      box.setAttribute('aria-hidden', 'true');
      item.append(box, text);
      container.appendChild(item);
    }
  }

  window.ScheduleOverlay = { cell, legend };
})();
