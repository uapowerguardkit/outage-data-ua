import { dayInputs, groupRenderer } from '../shared.js';

export const bubbles = groupRenderer({
  id: 'bubbles',
  includeTomorrow: true,
  readySelectors: ['#bubbles'],
  inputs: dayInputs,
});
