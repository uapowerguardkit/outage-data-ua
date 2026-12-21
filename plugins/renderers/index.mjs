import { full } from './full/index.mjs';
import { emergency } from './emergency/index.mjs';
import { week } from './week/index.mjs';
import { summary } from './summary/index.mjs';
import { groups } from './groups/index.mjs';
import { bubbles } from './bubbles/index.mjs';
import { diff } from './diff/index.mjs';

// Both hooks receive the schedule so a region can opt into a different set.
export function renderersFor(data) {
  return [full, emergency, week, summary, groups, bubbles];
}

export function overlaysFor(data) {
  return [diff({ targets: ['full', 'emergency', 'groups'] })];
}
