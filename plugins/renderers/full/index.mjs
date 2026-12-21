import { dailyRows, groupRenderer, tableInputs, weeklyRows } from '../shared.mjs';

export const full = groupRenderer({
  id: 'full',
  suffix: '',
  inputs: (data, job) => [tableInputs(data, job), dailyRows(data, job), weeklyRows(data, job)],
});
