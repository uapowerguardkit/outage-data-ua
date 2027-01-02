import { groupRenderer, tableInputs, weeklyRows } from '../shared.js';

export const week = groupRenderer({
  id: 'week',
  inputs: (data, job) => [tableInputs(data, job), weeklyRows(data, job)],
});
