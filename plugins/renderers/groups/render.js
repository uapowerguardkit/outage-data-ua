import { dayEpoch, formatUkDate, loadSchedule } from '../shared/schedule.js';
import { renderHeader } from '../shared/header.js';
import { groupRows, renderTable } from '../shared/tables.js';

const input = await loadSchedule();
const { fact, preset } = input.data;
const epoch = dayEpoch(fact, input.day);
const date = formatUkDate(epoch);
if (date) {
  document.title = document.title.replace('сьогодні', date);
  const heading = document.querySelector('h1');
  heading.textContent = heading.textContent.replace('сьогодні', date);
}
renderHeader(input, { allGroups: true });

renderTable(document.getElementById('matrix'), preset, groupRows(input.data, epoch), {
  splitCorner: true,
  missing: 'Дані розкладу відсутні' + (date ? ' на ' + date : ''),
});
