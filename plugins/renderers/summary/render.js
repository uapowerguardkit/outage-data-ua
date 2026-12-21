import { formatUkDate, loadDay } from '../shared/schedule.mjs';

function intervalsFor(hours) {
  const intervals = [];
  for (const [index, state] of hours.entries()) {
    const start = index * 60;
    const end = start + 60;
    if (state === 'yes' || state === 'maybe') continue;
    // This card retains the original convention for tentative half-hour windows.
    const from = state === 'second' || state === 'msecond' ? start + 30 : start;
    const to = state === 'first' || state === 'mfirst' ? start + 30 : end;
    const last = intervals.at(-1);
    if (last && last[1] >= from) last[1] = Math.max(last[1], to);
    else intervals.push([from, to]);
  }
  return intervals;
}

function time(minutes) {
  const pad = n => String(n).padStart(2, '0');
  return pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60);
}

function showStatus(text, badge, classes, lines = ['—']) {
  document.querySelector('.summary-status').textContent = text;
  const status = document.querySelector('.status-badge');
  status.textContent = badge;
  status.className = classes + ' status-badge';
  document.querySelector('.summary-intervals').replaceChildren(...lines.map(line => {
    const row = document.createElement('div');
    row.textContent = line;
    return row;
  }));
}

const { region, group, epoch, hours, status, theme } = await loadDay();
document.body.classList.toggle('theme-dark', theme === 'dark');
const card = document.querySelector('.summary-card');
card.dataset.scheduleStatus = status;
const badge = card.querySelector('.group-badge-left');
badge.textContent = group;
if (region) card.querySelector('.summary-title').replaceChildren(badge, ' ' + region);
const date = formatUkDate(epoch);
card.querySelector('.summary-date').textContent = date ? date + ',' : 'Дата графіка невідома';

if (status !== 'complete') {
  showStatus(status === 'missing' ? 'Дані графіка відсутні' : 'Дані графіка неповні', '?', 'badge-unknown');
} else if (hours.every(state => state === 'yes')) {
  showStatus('світло буде весь день', 'ON', 'badge-on', []);
} else {
  const intervals = intervalsFor(hours);
  const text = intervals.length ? 'світло буде відсутнє' : 'Відключень за даними графіка не очікується';
  const lines = intervals.map(([start, end]) => `з ${time(start)} до ${time(end)}`);
  showStatus(text, 'OFF', 'legend-box state-no badge-off', lines.length ? lines : ['—']);
}
card.dataset.scheduleReady = 'true';
