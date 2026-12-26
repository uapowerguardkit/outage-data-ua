import { loadDay } from '../shared/schedule.js';

const halves = new Map([
  ['yes', ['on', 'on']],
  ['no', ['off', 'off']],
  ['first', ['off', 'on']],
  ['second', ['on', 'off']],
  ['maybe', ['possible', 'possible']],
  ['mfirst', ['possible', 'on']],
  ['msecond', ['on', 'possible']],
]);

function durationText(slots) {
  if (slots.every(slot => slot === 'unknown')) return 'Дані розкладу відсутні';
  if (slots.includes('unknown')) return 'Неповні дані розкладу';

  const count = slots.filter(slot => slot === 'off').length;
  const hours = Math.floor(count / 2);
  const duration = count % 2 ? (hours ? hours + ' год 30 хв' : '30 хв') : hours + ' год';
  if (slots.includes('possible')) return count ? 'без світла від ' + duration : 'Можливі відключення';
  return 'без світла ' + duration;
}

async function render() {
  const { region, group, epoch, hours } = await loadDay();
  document.querySelector('#region').textContent = region;
  document.querySelector('h1').textContent = 'Черга ' + group;
  if (epoch !== null) {
    document.querySelector('#date').textContent = new Intl.DateTimeFormat('uk-UA', {
      weekday: 'short', day: 'numeric', month: 'long', timeZone: 'Europe/Kyiv',
    }).format(epoch * 1000);
  }

  const grid = document.querySelector('.hours');
  const template = document.querySelector('#hour');
  const slots = [];
  hours.forEach((state, hour) => {
    const [start, end] = halves.get(state) ?? ['unknown', 'unknown'];
    slots.push(start, end);
    const cell = template.content.firstElementChild.cloneNode(true);
    cell.classList.add(start);
    cell.style.setProperty('--start', 'var(--' + start + ')');
    cell.style.setProperty('--end', 'var(--' + end + ')');
    cell.querySelector('time').textContent = String(hour).padStart(2, '0') + ':00';
    grid.append(cell);
  });

  document.querySelector('#duration').textContent = durationText(slots);
  document.querySelector('footer .possible').hidden = !slots.includes('possible');
  document.querySelector('footer .unknown').hidden = !slots.includes('unknown');
  document.querySelector('#bubbles').dataset.scheduleReady = 'true';
}

render();
