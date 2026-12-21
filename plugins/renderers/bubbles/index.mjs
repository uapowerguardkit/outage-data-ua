import { dayInputs, groupRenderer } from '../shared.mjs';

export const bubbles = groupRenderer({
  id: 'bubbles',
  includeTomorrow: true,
  readySelectors: ['#bubbles'],
  inputs: dayInputs,
});
