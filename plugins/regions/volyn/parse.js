import { kyivDates, pad2, partsAt } from '../../../scripts/lib/kyiv-time.js';
import { imageSize, readGrid } from './grid.js';

function timestamp(ms) {
  const { year, month, day, hour, minute } = partsAt(ms);
  return `${pad2(day)}.${pad2(month)}.${year} ${pad2(hour)}:${pad2(minute)}`;
}

export function makeParser(validateLabels) {
  return function parse(snapshot, schedule, now = Date.now()) {
    const dates = kyivDates(now);
    const [today, tomorrow] = dates;
    const images = JSON.parse(snapshot);
    if (Object.keys(images).some(date => !dates.includes(date))) throw new Error('Unexpected snapshot date');

    function readDay(date) {
      const { uploaded, png } = images[date] ?? {};
      if (!Number.isSafeInteger(uploaded) || uploaded > now || !kyivDates(uploaded).includes(date)) {
        throw new Error('Missing or invalid schedule revision');
      }
      const image = schedule.decodePng(png, imageSize.width, imageSize.height);
      validateLabels(image, date);
      return readGrid(image);
    }

    const days = { [today]: readDay(today) };
    let updated = images[today].uploaded;
    const failedDays = [];
    if (Object.hasOwn(images, tomorrow)) {
      try {
        days[tomorrow] = readDay(tomorrow);
        updated = Math.max(updated, images[tomorrow].uploaded);
      } catch {
        failedDays.push(tomorrow);
      }
    }
    return schedule.fromHalfHours({ today, days, update: timestamp(updated), failedDays });
  };
}
