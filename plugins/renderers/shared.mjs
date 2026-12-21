import { fileURLToPath } from 'node:url';
import { groupLabel, updatedLabel } from './shared/header.mjs';
import { dayEpoch, groupPattern, regionName, sortedGroupKeys } from './shared/schedule.mjs';

export { dayInputs } from './shared/schedule.mjs';
export { dailyRows, groupRows } from './shared/tables.mjs';

export function templatePath(id) {
  return fileURLToPath(new URL(`./${id}/template.html`, import.meta.url));
}

export function groupKeys(data) {
  return sortedGroupKeys(data?.preset?.data);
}

export function tableInputs(data, { gpvKey, dayArg }) {
  return [
    regionName(data), gpvKey && groupLabel(data.preset, gpvKey), updatedLabel(data),
    dayEpoch(data.fact, dayArg), data.preset.time_zone,
  ];
}

export function weeklyRows({ preset }, { gpvKey }) {
  return [preset.days, preset.data[gpvKey]];
}

export function groupRenderer({ id, suffix = `-${id}`, includeTomorrow = false, readySelectors, inputs }) {
  const htmlPath = templatePath(id);
  return {
    id,
    inputs,
    plan(data) {
      return groupKeys(data).flatMap(gpvKey => {
        const stem = gpvKey.replace(groupPattern, 'gpv-$1-$2') + suffix;
        const job = { htmlPath, file: `${stem}.png`, gpvKey, readySelectors };
        if (!includeTomorrow) return [job];
        return [job, { ...job, file: `${stem}-tomorrow.png`, dayArg: 'tomorrow' }];
      });
    },
  };
}
