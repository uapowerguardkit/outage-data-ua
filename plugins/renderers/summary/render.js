import { formatUkDate, loadDay } from '../shared/schedule.js';

function intervalsFor(hours) {
  const confirmed = [];
  const possible = [];
  for (const [index, state] of hours.entries()) {
    const start = index * 60;
    const end = start + 60;
    if (state === 'yes') continue;
    const intervals = state === 'maybe' || state === 'mfirst' || state === 'msecond' ? possible : confirmed;
    const from = state === 'second' || state === 'msecond' ? start + 30 : start;
    const to = state === 'first' || state === 'mfirst' ? start + 30 : end;
    const last = intervals.at(-1);
    if (last?.[1] === from) last[1] = to;
    else intervals.push([from, to]);
  }
  return { confirmed, possible };
}

function time(minutes) {
  const pad = n => String(n).padStart(2, '0');
  return pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60);
}

function showStatus(text, badge, classes, lines = ['—']) {
  const section = document.querySelector('#summary-section').content.cloneNode(true);
  section.querySelector('.summary-status').textContent = text;
  const status = section.querySelector('.status-badge');
  status.textContent = badge;
  status.className = classes + ' status-badge';
  section.querySelector('.summary-intervals').append(...lines.map(line => {
    const row = document.createElement('div');
    row.textContent = line;
    return row;
  }));
  card.append(section);
}

const { region, group, epoch, hours, status, theme } = await loadDay();
document.body.classList.toggle('theme-dark', theme === 'dark');
const card = document.querySelector('.summary-card');
card.dataset.scheduleStatus = status;
const badge = card.querySelector('.group-badge-left');
badge.textContent = group;
if (region) card.querySelector('.summary-title').replaceChildren(badge, ' ' + region);
const date = formatUkDate(epoch);
card.querySelector('.summary-date').textContent = date ? date + ',' : 'Дата розкладу невідома';

if (status !== 'complete') {
  showStatus(status === 'missing' ? 'Дані розкладу відсутні' : 'Дані розкладу неповні', '?', 'badge-unknown');
} else if (hours.every(state => state === 'yes')) {
  showStatus('світло буде весь день', 'ON', 'badge-on', []);
} else {
  const { confirmed, possible } = intervalsFor(hours);
  const lines = intervals => intervals.map(([start, end]) => `з ${time(start)} до ${time(end)}`);
  if (confirmed.length) showStatus('світло буде відсутнє', 'OFF', 'legend-box state-no badge-off', lines(confirmed));
  if (possible.length) showStatus('можливі відключення', '?', 'badge-possible', lines(possible));
}
card.dataset.scheduleReady = 'true';
