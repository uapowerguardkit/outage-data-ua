import { dailyRows, groupRenderer, tableInputs } from '../shared.mjs';

export const emergency = groupRenderer({
  id: 'emergency',
  inputs: (data, job) => [tableInputs(data, job), dailyRows(data, job)],
});
