import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonIfPresent, scheduleDates, scheduleDiffPath } from '../../../scripts/lib/schedule-diff.mjs';

export function diffImageName(file) {
  return file.replace(/\.png$/i, '-diff.png');
}

export async function prepareDiff({ jsonPath, data, gpvKey, dayArg }) {
  const file = scheduleDiffPath(path.dirname(jsonPath), path.basename(jsonPath, '.json'));
  const changes = await readJsonIfPresent(file);
  const [today, tomorrow] = scheduleDates(data.fact);
  const dates = gpvKey ? [today, tomorrow] : [dayArg === 'tomorrow' ? tomorrow : today];
  if (!dates.some(date => gpvKey ? changes?.[date]?.[gpvKey] : changes?.[date])) return null;
  return {
    globals: { __SCHEDULE_DIFF__: changes },
    script: fileURLToPath(new URL('./draw.js', import.meta.url)),
    style: fileURLToPath(new URL('./draw.css', import.meta.url)),
    query: { diff: '1' },
  };
}

export function diff({ targets }) {
  return {
    id: 'diff',
    targets,
    variant(job) {
      return { file: diffImageName(job.file), prepare: prepareDiff };
    },
  };
}
