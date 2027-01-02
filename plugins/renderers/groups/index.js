import { groupKeys, groupRows, tableInputs, templatePath } from '../shared.js';
import { dayEpoch } from '../shared/schedule.js';

const id = 'groups';
const htmlPath = templatePath(id);

export const groups = {
  id,
  inputs(data, job) {
    return [tableInputs(data, job), groupRows(data, dayEpoch(data.fact, job.dayArg))];
  },
  plan(data) {
    if (!groupKeys(data).length) return [];
    return [
      { htmlPath, file: 'gpv-all-today.png' },
      { htmlPath, file: 'gpv-all-tomorrow.png', dayArg: 'tomorrow' },
    ];
  },
};
