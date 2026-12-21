import { groupLabel } from './header.mjs';
import {
  dayEpoch, factSchedule, formatUkDate, scheduleStatus, sortedGroupKeys, startMinutes, stateAt, timeKeys,
} from './schedule.mjs';

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function appendIcon(cell, state, weekly) {
  let icon;
  if (state === 'no' || state === 'maybe') icon = state;
  if (state === 'first' || state === 'mfirst') icon = weekly ? 'mfirst' : 'nfirst';
  if (state === 'second' || state === 'msecond') icon = weekly ? 'msecond' : 'nsecond';
  if (!icon) return;
  const image = element('img', null, 'cell-icon');
  image.src = new URL(`./icons/${icon}.svg`, import.meta.url);
  image.width = image.height = 20;
  image.alt = '';
  image.setAttribute('aria-hidden', 'true');
  cell.append(image);
}

function appendUnknownLegend() {
  const legend = document.querySelector('.legend');
  if (!legend || legend.querySelector('.legend-unknown')) return;
  const item = element('div', null, 'legend-item legend-unknown');
  item.append(element('span', '?', 'legend-box state-unknown'), ' Дані відсутні');
  legend.append(item);
}

function appendCell(row, preset, key, state, label, fact) {
  const cell = element('td', null, 'state-' + state);
  const [time, start] = preset.time_zone[key];
  const text = state === 'unknown' ? 'Дані відсутні' : preset.time_type?.[state] || state;
  cell.title = label + ' ' + time + ' — ' + text;
  if (state === 'unknown') {
    cell.textContent = '?';
    cell.setAttribute('aria-label', cell.title);
  } else {
    appendIcon(cell, state, !fact);
    if (fact) window.ScheduleOverlay?.cell(cell, { ...fact, start: startMinutes(start ?? time) });
  }
  row.append(cell);
}

// The caller supplies the rows. Only dated rows carry coordinates for an overlay.
export function renderTable(table, preset, rows, { splitCorner = false, missing, dated = true } = {}) {
  const keys = timeKeys(preset);
  const header = element('tr');
  const corner = element('th');
  if (splitCorner) {
    corner.className = 'corner-split';
    corner.append(element('span', 'Час', 'corner-top'), element('span', 'Група', 'corner-bottom'));
  } else {
    corner.append('Часові', element('br'), 'проміжки');
  }
  header.append(corner);
  for (const key of keys) {
    const cell = element('th');
    cell.append(element('div', preset.time_zone[key][0], 'vlabel'));
    header.append(cell);
  }
  table.replaceChildren();
  table.createTHead().append(header);
  const body = table.createTBody();
  if (!rows.length) {
    const row = body.insertRow();
    row.dataset.scheduleStatus = 'missing';
    const cell = element('th', missing, 'schedule-missing');
    cell.colSpan = keys.length + 1;
    row.append(cell);
  }
  for (const { label, schedule, fact, today } of rows) {
    const row = body.insertRow();
    if (today) row.className = 'is-today';
    row.append(element('th', label));
    row.dataset.scheduleStatus = scheduleStatus(schedule, keys);
    if (row.dataset.scheduleStatus === 'missing') {
      const cell = element('th', 'Дані графіка відсутні', 'schedule-missing');
      cell.colSpan = keys.length;
      row.append(cell);
    } else {
      for (const key of keys) appendCell(row, preset, key, stateAt(schedule, key), label, fact);
    }
  }
  if (table.querySelector('td.state-unknown')) appendUnknownLegend();
  if (dated) window.ScheduleOverlay?.legend(table);
  table.dataset.scheduleReady = 'true';
}

export function dailyRows({ fact }, { gpvKey }) {
  const today = dayEpoch(fact);
  const tomorrow = dayEpoch(fact, 'tomorrow');
  const dates = [today];
  if (tomorrow !== null && Object.hasOwn(fact?.data ?? {}, tomorrow)) dates.push(tomorrow);
  return dates.map(epoch => ({
    label: formatUkDate(epoch) || 'Сьогодні',
    schedule: factSchedule(fact, epoch, gpvKey),
    fact: { epoch, group: gpvKey },
  }));
}

export function renderDaily({ data, gpvKey }) {
  renderTable(document.getElementById('today'), data.preset, dailyRows(data, { gpvKey }));
}

// A partially published day must still list the other known groups as missing.
export function groupRows({ fact, preset }, epoch) {
  const day = epoch !== null ? fact?.data?.[epoch] : null;
  if (!sortedGroupKeys(day).length) return [];
  return sortedGroupKeys({ ...preset.data, ...day }).map(group => ({
    label: groupLabel(preset, group),
    schedule: factSchedule(fact, epoch, group),
    fact: { epoch, group },
  }));
}

export function renderWeek({ data: { fact, preset }, gpvKey }) {
  const epoch = dayEpoch(fact);
  const weekday = epoch == null ? null : new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Kyiv', weekday: 'short',
  }).format(epoch * 1000);
  const today = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(weekday) + 1;
  const schedule = preset.data?.[gpvKey];
  const rows = schedule ? Object.entries(preset.days).map(([key, label]) => ({
    label, schedule: schedule[key], today: Number(key) === today,
  })) : [];
  renderTable(document.getElementById('matrix'), preset, rows, {
    dated: false, missing: 'Помилка: відсутні дані для ' + gpvKey,
  });
}
