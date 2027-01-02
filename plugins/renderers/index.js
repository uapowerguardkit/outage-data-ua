import { full } from './full/index.js';
import { emergency } from './emergency/index.js';
import { week } from './week/index.js';
import { summary } from './summary/index.js';
import { groups } from './groups/index.js';
import { bubbles } from './bubbles/index.js';
import { diff } from './diff/index.js';

// Both hooks receive the schedule so a region can opt into a different set.
export function renderersFor(data) {
  return [full, emergency, week, summary, groups, bubbles];
}

export function overlaysFor(data) {
  return [diff({ targets: ['full', 'emergency', 'groups'] })];
}
